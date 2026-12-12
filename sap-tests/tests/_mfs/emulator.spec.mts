// KI-generiert, geprüft von: <Name>
// The MFS PLC emulator (mfs/) on SAP's example warehouse, driven by the fake EWM. No SAP system involved: these
// tests check the emulator itself. Time is virtual and the channels are in memory (mfs/clock.mts, network.mts):
// a test moves time on itself, so it takes no real time and no timeout fires because the computer was busy.
// The protocol over real TCP is checked in channel.spec.mts, the whole Mock PLC over TCP and HTTP in
// fixture.spec.mts.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { connect, type Socket } from 'node:net';
import { resolve as resolvePath } from 'node:path';
import { test as base, expect } from '../../sap-plugin';
import { VirtualClock } from '../../mfs/clock.mts';
import { allowedPeersFrom, Emulator } from '../../mfs/emulator.mts';
import { FakeEwm } from '../../mfs/fake-ewm.mts';
import { MemoryNetwork, type Connection } from '../../mfs/network.mts';
import { loadSetup, type LoadedSetup } from '../../mfs/setup.mts';
import { foreignLayout } from './foreign-layout.mts';

const timing = { ackTimeoutMs: 150, maxResends: 3, lifeIntervalMs: 200 };
/** The control API takes changes as JSON only (mfs/http.mts). */
const json = { 'content-type': 'application/json' };

/** The clock and the network each test's emulator runs on. */
const worlds = new WeakMap<Emulator, { clock: VirtualClock; network: MemoryNetwork }>();
function worldOf(emulator: Emulator) {
	const world = worlds.get(emulator);
	if (!world) throw new Error('this emulator was not made by the fixture');
	return world;
}

/**
 * Lets the emulator's time pass until the assertion holds. If it never does, the assertion itself fails the
 * test, with its usual message. An error thrown by a timer's action fails the test as that error, not as the
 * assertion that could no longer come true because of it.
 */
async function eventually(emulator: Emulator, assertion: () => void, limitMs = 600_000) {
	const holds = () => {
		try {
			assertion();
			return true;
		} catch {
			return false;
		}
	};
	try {
		await worldOf(emulator).clock.until(holds, limitMs);
	} catch (error) {
		// Only the clock's own two errors mean "not reached"; anything else was thrown by a timer's action.
		const notReached = error instanceof Error && error.message.startsWith('virtual clock:');
		if (notReached) assertion();
		throw error;
	}
}

const test = base.extend<{ setup: LoadedSetup; emulator: Emulator; ewm: FakeEwm }>({
	setup: [loadSetup('sap-example'), { option: true }],
	emulator: async ({ setup }, use) => {
		const world = { clock: new VirtualClock(), network: new MemoryNetwork() };
		const emulator = new Emulator({ setup, speed: 50, timing, ...world });
		worlds.set(emulator, world);
		await emulator.start();
		await use(emulator);
		await emulator.stop();
	},
	// Automatic: every test runs with EWM connected to all PLCs, also those that only watch the channels.
	ewm: [
		async ({ emulator }, use) => {
			const ewm = new FakeEwm({ setup: emulator.setup, timing, ...worldOf(emulator) });
			await ewm.connect(Object.fromEntries(emulator.state().plcs.map((plc) => [plc.id, plc.port])));
			await use(ewm);
			ewm.close();
		},
		{ auto: true }
	]
});

const telegramTypes = (emulator: Emulator) =>
	emulator
		.log()
		.filter((entry) => !entry.technical)
		.map((entry) => `${entry.from}>${entry.to} ${entry.type}`);

test('eventually: an error thrown by a timer fails the test as that error, not as the assertion', async ({
	emulator
}) => {
	emulator.clock.setTimeout(() => {
		throw new Error('the timer failed');
	}, 10);

	await expect(eventually(emulator, () => expect(1).toBe(2))).rejects.toThrow('the timer failed');
	await expect(eventually(emulator, () => expect(1).toBe(2), 1000)).rejects.toThrow('toBe');
});

test('putaway: an HU from goods receipt is identified and stored via transfer car and crane', async ({
	emulator,
	ewm
}) => {
	emulator.enter('100001');

	await eventually(emulator, () => expect(ewm.hu('100001')?.status).toBe('stored'));
	expect(ewm.hu('100001')?.path).toEqual(['IP', 'A1-IN', 'A1-01-01']);
	expect(emulator.hu('100001')?.at).toBe('A1-01-01');
	expect(telegramTypes(emulator)).toEqual([
		'CONS>EWM1 SCAN',
		'EWM1>CONS WT',
		'CONS>EWM1 WTCO',
		'EWM1>SRM1 WT',
		'SRM1>EWM1 WTCO'
	]);
	expect([...ewm.tasks.values()].map((task) => task.status)).toEqual(['confirmed', 'confirmed']);
	// What happened to the HU, as events with fields: what scenarios and tests match on. Task numbers as they
	// travel in the telegram (the demo layout pads them to 12 digits).
	const tasks = ['000000000001', '000000000002'];
	expect(
		emulator
			.events()
			.filter((event) => event.hu === '100001')
			.map(({ n: _n, at: _at, text: _text, ...facts }) => facts)
	).toEqual([
		{ kind: 'hu-entered', hu: '100001', point: 'GR-IN' },
		{ kind: 'delivered', plc: 'CONS', device: 'CV-GR', hu: '100001', from: 'GR-IN', to: 'IP' },
		{ kind: 'scanned', plc: 'CONS', device: 'IP', hu: '100001', point: 'IP', result: 'OK' },
		...[
			['CONS', 'TCAR', 'IP', 'A1-IN', tasks[0]],
			['SRM1', 'SRM1', 'A1-IN', 'A1-01-01', tasks[1]]
		].flatMap(([plc, device, from, to, task]) => [
			{ kind: 'task-taken', plc, device, hu: '100001', from, to, task },
			{ kind: 'delivered', plc, device, hu: '100001', from, to, task }
		])
	]);
});

test('contour error at the identification point: the HU goes to clearing', async ({
	emulator,
	ewm
}) => {
	emulator.enter('100002', undefined, { idPoint: 'CONT' });

	await eventually(emulator, () => expect(ewm.hu('100002')?.status).toBe('in-clearing'));
	expect(ewm.hu('100002')).toMatchObject({ scan: 'CONT', path: ['IP', 'CLEAR'] });
	expect(emulator.hu('100002')?.at).toBe('CLEAR');
});

test('no read: the HU goes to clearing and its ident appears in no telegram', async ({
	emulator,
	ewm
}) => {
	emulator.enter('100003', undefined, { idPoint: 'NORD' });

	await eventually(emulator, () => expect(ewm.hu('NOREAD-1')?.status).toBe('in-clearing'));
	expect(emulator.hu('100003')?.at).toBe('CLEAR');
	const huFields = emulator
		.log()
		.flatMap((entry) => (entry.fields.hu === undefined ? [] : [entry.fields.hu]));
	expect(huFields.length).toBeGreaterThan(0);
	expect(huFields).not.toContain('100003');
});

test('bin occupied: the crane refuses the putaway and EWM sends the HU to another bin', async ({
	emulator,
	ewm
}) => {
	emulator.enter('100004', undefined, { binOccupied: true });

	await eventually(emulator, () => expect(ewm.hu('100004')?.status).toBe('stored'));
	const tasks = [...ewm.tasks.values()];
	expect(tasks.map((task) => `${task.dst}:${task.result}`)).toEqual([
		'A1-IN:OK',
		'A1-01-01:OCCU',
		'A1-01-02:OK'
	]);
	expect(emulator.hu('100004')?.at).toBe('A1-01-02');
});

test('removal to the pick point and back into storage, then to goods issue', async ({
	emulator,
	ewm
}) => {
	emulator.enter('100005');
	await eventually(emulator, () => expect(ewm.hu('100005')?.status).toBe('stored'));

	ewm.retrieve('100005', 'PP');
	await eventually(emulator, () => expect(ewm.hu('100005')?.status).toBe('at-pick-point'));
	expect(emulator.hu('100005')?.at).toBe('PP');

	ewm.picked('100005');
	await eventually(emulator, () => expect(ewm.hu('100005')?.status).toBe('stored'));
	const bin = ewm.hu('100005')?.bin;
	expect(bin).toMatch(/^A2-/);

	ewm.retrieve('100005', 'GI');
	await eventually(emulator, () => expect(ewm.hu('100005')?.status).toBe('shipped'));
	expect(ewm.hu('100005')?.path).toEqual([
		'IP',
		'A1-IN',
		'A1-01-01',
		'A1-OUT',
		'PP',
		'A2-IN',
		bin,
		'A2-OUT',
		'GI'
	]);
	expect(emulator.hu('100005')?.left).toBe(true);
});

test('missing acknowledgement: EWM sends the task again and the PLC runs it once', async ({
	emulator,
	ewm
}) => {
	emulator.setFaults('CONS', { dropAcks: 1 });
	emulator.enter('100006');

	await eventually(emulator, () => expect(ewm.hu('100006')?.status).toBe('stored'));
	// The first telegram CONS receives is EWM's task for the transfer car. Its acknowledgement is withheld, so EWM
	// sends it again with the same sequence number; the PLC acknowledges the repeat but doesn't run it twice.
	const tasksToCons = emulator
		.log()
		.filter((entry) => entry.from === 'EWM1' && entry.to === 'CONS' && entry.type === 'WT');
	expect(tasksToCons.map((entry) => entry.seq)).toEqual([tasksToCons[0]?.seq, tasksToCons[0]?.seq]);
	expect(tasksToCons.map((entry) => entry.note)).toEqual([
		undefined,
		'repeated sequence number: acknowledged again, not processed'
	]);
	expect(
		emulator.log().filter((entry) => entry.note === 'acknowledgement withheld (fault)')
	).toHaveLength(1);
	expect(
		emulator.events().filter((event) => event.kind === 'task-taken' && event.device === 'TCAR')
	).toHaveLength(1);
});

const eventsOf = (emulator: Emulator, kind: string, plc?: string) =>
	emulator.events().filter((event) => event.kind === kind && (!plc || event.plc === plc));

test('EWM restart: every connection ends, and the task EWM sends again afterwards is run once', async ({
	emulator,
	ewm
}) => {
	// Crane 1 takes its task but EWM never gets the acknowledgement: after the restart EWM sends it again.
	emulator.setFaults('SRM1', { dropAcks: 1 });
	emulator.enter('100030');
	await eventually(emulator, () =>
		expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1)
	);

	ewm.restart(2000);
	expect(() => ewm.restart(2000)).toThrow('EWM is restarting already');
	// Arrives while EWM is away: the PLC keeps what it has to report until EWM is back.
	emulator.enter('100031');

	await eventually(emulator, () => expect(ewm.hu('100030')?.status).toBe('stored'));
	await eventually(emulator, () => expect(ewm.hu('100031')?.status).toBe('stored'));
	expect(eventsOf(emulator, 'task-repeated').map((event) => [event.plc, event.hu])).toEqual([
		['SRM1', '100030']
	]);
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
	expect(
		emulator.setup.plcs.map((plc) => eventsOf(emulator, 'ewm-disconnected', plc.id).length)
	).toEqual(emulator.setup.plcs.map(() => 1));
	// One task for the crane in EWM, confirmed once.
	const craneTasks = [...ewm.tasks.values()].filter(
		(task) => task.hu === '100030' && task.plc === 'SRM1'
	);
	expect(craneTasks.map((task) => [task.status, task.lateConfirmations])).toEqual([
		['confirmed', undefined]
	]);
});

test('EWM restart: a task finished while EWM was away is still known when EWM sends it again', async ({
	emulator,
	ewm
}) => {
	emulator.setFaults('SRM1', { dropAcks: 1 });
	emulator.enter('100032');
	await eventually(emulator, () =>
		expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1)
	);

	ewm.restart(600_000);
	// The crane stores the HU while EWM is away; its confirmation waits in the PLC.
	await eventually(emulator, () => expect(emulator.hu('100032')?.at).toMatch(/^A1-\d/));
	expect(connected(emulator, 'SRM1')).toBe(false);
	expect(ewm.hu('100032')?.status).not.toBe('stored');

	await eventually(emulator, () => expect(ewm.hu('100032')?.status).toBe('stored'));
	await eventually(emulator, () => expect(eventsOf(emulator, 'task-repeated')).toHaveLength(1));
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
	expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1);
});

test('EWM restart: a reset ends it at once and nothing of the old warehouse is sent afterwards', async ({
	emulator,
	ewm
}) => {
	emulator.setFaults('SRM1', { dropAcks: 1 });
	emulator.enter('100033');
	await eventually(emulator, () =>
		expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1)
	);
	ewm.restart(600_000_000);
	await eventually(emulator, () => expect(connected(emulator, 'SRM1')).toBe(false));

	// As at the start of a demo scenario: both sides forget the warehouse.
	emulator.reset();
	ewm.reset();
	await eventually(emulator, () => expect(connected(emulator, 'SRM1')).toBe(true));
	emulator.enter('100034');
	await eventually(emulator, () => expect(ewm.hu('100034')?.status).toBe('stored'));
	// The unacknowledged task for 100033 would have come again and been refused: its HU is gone.
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
	expect(eventsOf(emulator, 'task-repeated')).toEqual([]);
	// A restart is possible again.
	ewm.restart(100);
	await eventually(emulator, () =>
		expect(eventsOf(emulator, 'ewm-connected', 'SRM1')).toHaveLength(3)
	);
});

test('no acknowledgement after every resend: EWM ends the connection, connects again and the task is run once', async ({
	emulator,
	ewm
}) => {
	emulator.setFaults('SRM1', { dropAcks: 1 + timing.maxResends });
	emulator.enter('100036');

	// The crane runs the task at once; EWM, without an acknowledgement, sends it three more times, ends the
	// connection, connects again and sends it once more: the PLC knows it by then.
	await eventually(emulator, () => expect(eventsOf(emulator, 'task-repeated')).toHaveLength(1));
	await eventually(emulator, () => expect(ewm.hu('100036')?.status).toBe('stored'));
	expect(eventsOf(emulator, 'ewm-disconnected', 'SRM1')).toHaveLength(1);
	expect(eventsOf(emulator, 'ewm-connected', 'SRM1')).toHaveLength(2);
	expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1);
	expect(eventsOf(emulator, 'task-repeated').map((event) => [event.plc, event.hu])).toEqual([
		['SRM1', '100036']
	]);
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
	const craneTasks = [...ewm.tasks.values()].filter((task) => task.plc === 'SRM1');
	expect(craneTasks.map((task) => [task.status, task.lateConfirmations])).toEqual([
		['confirmed', undefined]
	]);
});

test('a task never acknowledged on the new connection either is given up: no second connection ends', async ({
	emulator,
	ewm
}) => {
	// Every sending on the first connection and every sending on the second stay without acknowledgement.
	emulator.setFaults('SRM1', { dropAcks: 2 * (1 + timing.maxResends) });
	emulator.enter('100037');

	await eventually(emulator, () =>
		expect(
			emulator
				.log()
				.filter((entry) => entry.from === 'EWM1' && entry.to === 'SRM1' && entry.type === 'WT')
		).toHaveLength(2 * (1 + timing.maxResends))
	);
	// The crane ran the task the first time and confirmed it: EWM has the HU stored all the same.
	await eventually(emulator, () => expect(ewm.hu('100037')?.status).toBe('stored'));
	// Long enough for the last resend's acknowledgement to be overdue.
	await worldOf(emulator).clock.advance(10 * timing.ackTimeoutMs);
	expect(eventsOf(emulator, 'ewm-disconnected', 'SRM1')).toHaveLength(1);
	expect(connected(emulator, 'SRM1')).toBe(true);
	expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1);
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
});

/** How many telegrams the PLC has sent again for want of an acknowledgement. */
const resentBy = (emulator: Emulator, plc: string) =>
	emulator.log().filter((entry) => entry.from === plc && entry.note?.startsWith('resent')).length;

test('a confirmation EWM acknowledges on neither connection is given up and reported; the connection stays', async ({
	emulator,
	ewm
}) => {
	// EWM withholds its acknowledgement of crane 1's confirmation, of every resend and, on the new
	// connection, of the confirmation sent again and its resends.
	ewm.withholdAcks('SRM1', 2 * (1 + timing.maxResends));
	emulator.enter('100040');

	await eventually(emulator, () =>
		expect(eventsOf(emulator, 'telegram-given-up')).toMatchObject([
			{ plc: 'SRM1', telegram: 'WTCO' }
		])
	);
	await worldOf(emulator).clock.advance(10 * timing.ackTimeoutMs);
	expect(eventsOf(emulator, 'ewm-disconnected', 'SRM1')).toHaveLength(1);
	expect(connected(emulator, 'SRM1')).toBe(true);
	expect(ewm.hu('100040')?.status).toBe('stored');
	// EWM took the confirmation the first time; sent again on the new connection, it is a late one.
	const craneTasks = [...ewm.tasks.values()].filter((task) => task.plc === 'SRM1');
	expect(craneTasks.map((task) => [task.status, task.lateConfirmations])).toEqual([
		['confirmed', 1]
	]);
	// A reset forgets a withholding still pending, here enough to end the connection again: the next HU's
	// confirmation is acknowledged the first time.
	ewm.withholdAcks('SRM1', 1 + timing.maxResends);
	const resentBefore = resentBy(emulator, 'SRM1');
	emulator.reset();
	ewm.reset();
	emulator.enter('100041');
	await eventually(emulator, () => expect(ewm.hu('100041')?.status).toBe('stored'));
	await worldOf(emulator).clock.advance(10 * timing.ackTimeoutMs);
	expect(resentBy(emulator, 'SRM1')).toBe(resentBefore);
	expect(eventsOf(emulator, 'ewm-disconnected', 'SRM1')).toHaveLength(1);
	expect(eventsOf(emulator, 'telegram-given-up')).toHaveLength(1);
});

test('a reset drops what the simulated EWM still waits to have acknowledged: the next run is not disturbed', async ({
	emulator,
	ewm
}) => {
	emulator.setFaults('SRM1', { dropAcks: 1 + timing.maxResends });
	emulator.enter('100038');
	// The last try has gone out: its give-up is due, and with it the end of the connection.
	await eventually(emulator, () =>
		expect(
			emulator
				.log()
				.filter((entry) => entry.from === 'EWM1' && entry.to === 'SRM1' && entry.type === 'WT')
		).toHaveLength(1 + timing.maxResends)
	);

	// As at the start of a demo scenario.
	emulator.reset();
	ewm.reset();
	emulator.enter('100039');
	await eventually(emulator, () => expect(ewm.hu('100039')?.status).toBe('stored'));
	await worldOf(emulator).clock.advance(10 * timing.ackTimeoutMs);
	expect(eventsOf(emulator, 'ewm-disconnected')).toEqual([]);
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
});

test('a task that ended with "bin occupied" can be given again under its number', async ({
	emulator,
	ewm
}) => {
	const from = 'A1-IN';
	emulator.enter('100035', from, { binOccupied: true });

	const task = ewm.sendTask('SRM1', '100035', from, 'A1-01-05');
	await eventually(emulator, () => expect(ewm.tasks.get(task)?.result).toBe('OCCU'));
	expect(emulator.hu('100035')?.at).toBe(from);

	// Not delivered, so not "the PLC has it already": the crane runs it this time.
	ewm.sendTask('SRM1', '100035', from, 'A1-01-05', task);
	await eventually(emulator, () => expect(emulator.hu('100035')?.at).toBe('A1-01-05'));
	expect(eventsOf(emulator, 'task-repeated')).toEqual([]);
	// Delivered now: a third sending is a repeat.
	ewm.sendTask('SRM1', '100035', from, 'A1-01-05', task);
	await eventually(emulator, () => expect(eventsOf(emulator, 'task-repeated')).toHaveLength(1));
	expect(eventsOf(emulator, 'task-refused')).toEqual([]);
});

test('a task the layout cannot run is refused: no connection, or sent to the wrong PLC', async ({
	emulator,
	ewm
}) => {
	emulator.enter('100007');
	await eventually(emulator, () => expect(ewm.hu('100007')?.status).toBe('stored'));

	const noRoute = ewm.sendTask('SRM1', '100007', 'GR-IN', 'A1-01-01');
	const wrongPlc = ewm.sendTask('CONS', '100007', 'A1-01-01', 'A1-OUT');
	const notThere = ewm.sendTask('SRM1', '100007', 'A1-01-05', 'A1-OUT');

	await eventually(emulator, () => expect(ewm.tasks.get(noRoute)?.result).toBe('NORT'));
	await eventually(emulator, () => expect(ewm.tasks.get(wrongPlc)?.result).toBe('WPLC'));
	await eventually(emulator, () => expect(ewm.tasks.get(notThere)?.result).toBe('NOHU'));
	expect(emulator.hu('100007')?.at).toBe('A1-01-01');
	expect(ewm.hu('100007')?.status).toBe('stored');
});

test('stacker crane down: EWM is told and puts away into another aisle', async ({
	emulator,
	ewm
}) => {
	emulator.setDeviceStatus('SRM1', 'DOWN');
	await eventually(emulator, () => expect(telegramTypes(emulator)).toContain('SRM1>EWM1 STAT'));

	emulator.enter('100008');
	await eventually(emulator, () => expect(ewm.hu('100008')?.status).toBe('stored'));
	expect(ewm.hu('100008')?.bin).toMatch(/^A2-/);
});

test('life telegrams: a PLC with the fault stops sending them, the others keep going', async ({
	emulator
}) => {
	emulator.setFaults('CONS', { stopLife: true });
	const from = emulator.log().at(-1)?.n ?? 0;
	const lifeFrom = (plc: string) =>
		emulator.log(from).filter((entry) => entry.type === 'LIFE' && entry.from === plc).length;

	await eventually(emulator, () => expect(lifeFrom('SRM1')).toBeGreaterThanOrEqual(2));
	expect(lifeFrom('CONS')).toBe(0);
});

test('control API: testers and tests put HUs in and read the state over HTTP', async ({
	emulator,
	ewm
}) => {
	const api = `http://127.0.0.1:${await emulator.listenControl()}`;

	expect(await (await fetch(`${api}/health`)).json()).toEqual({ ok: true });
	const entered = await fetch(`${api}/hus`, {
		method: 'POST',
		headers: json,
		body: JSON.stringify({ hu: '100009', script: { idPoint: 'WGHT' } })
	});
	expect(entered.status).toBe(201);
	await eventually(emulator, () => expect(ewm.hu('100009')?.status).toBe('in-clearing'));

	const state: unknown = await (await fetch(`${api}/state`)).json();
	expect(state).toMatchObject({
		plcs: ['CONS', 'SRM1', 'SRM2', 'SRM3'].map((id) => ({ id, connected: true }))
	});

	const unknownPoint = await fetch(`${api}/hus`, {
		method: 'POST',
		headers: json,
		body: JSON.stringify({ hu: 'X', at: 'NOWHERE' })
	});
	expect(unknownPoint.status).toBe(400);
	expect(
		(
			await fetch(`${api}/devices/NOPE/status`, {
				method: 'POST',
				headers: json,
				body: '{"status":"DOWN"}'
			})
		).status
	).toBe(404);
});

test('a PLC that confirms twice: EWM ignores the second confirmation and sends the crane one task', async ({
	emulator,
	ewm
}) => {
	emulator.setFaults('CONS', {
		rules: [{ type: 'WTCO', fields: { hu: '100010', src: 'IP' }, action: 'duplicate' }]
	});
	emulator.enter('100010');

	await eventually(emulator, () => expect(ewm.hu('100010')?.status).toBe('stored'));
	expect(emulator.state().plcs.find((plc) => plc.id === 'CONS')?.faults.rules).toEqual([]);
	const tasks = [...ewm.tasks.values()];
	expect(tasks.map((task) => [task.dst, task.lateConfirmations])).toEqual([
		['A1-IN', 1],
		['A1-01-01', undefined]
	]);
});

test('control API: fault rules and telegrams sent on request, checked against the layout', async ({
	emulator,
	ewm
}) => {
	const api = `http://127.0.0.1:${await emulator.listenControl()}`;
	const post = (path: string, body: unknown) =>
		fetch(`${api}${path}`, { method: 'POST', headers: json, body: JSON.stringify(body) });

	const refused = await post('/plcs/CONS/faults', {
		rules: [{ type: 'WTCO', action: 'change', set: { colour: 'red' } }]
	});
	expect(refused.status).toBe(400);
	expect(await refused.json()).toMatchObject({
		error: 'fault rules refused:\n- rule 1: telegram WTCO has no field "colour"'
	});
	expect((await post('/plcs/CONS/faults', { rules: [{ type: 'WTCO' }] })).status).toBe(400);

	const rule = { type: 'SCAN', action: 'delay', delayMs: 100, times: 3 };
	expect((await post('/plcs/CONS/faults', { rules: [rule] })).status).toBe(200);
	expect(emulator.state().plcs.find((plc) => plc.id === 'CONS')?.faults.rules).toEqual([
		{ ...rule, id: expect.any(Number) }
	]);
	// Starting from an empty warehouse clears the rules with the other faults.
	emulator.reset();
	expect(emulator.state().plcs.find((plc) => plc.id === 'CONS')?.faults.rules).toBeUndefined();
	// A telegram a delay rule still holds does not go out in the next run either.
	await post('/plcs/CONS/faults', { rules: [{ type: 'WTCO', action: 'delay', delayMs: 60_000 }] });
	expect((await post('/plcs/CONS/send', { type: 'WTCO', fields: { tanum: '9' } })).status).toBe(
		200
	);
	emulator.reset();
	expect(
		emulator
			.log()
			.filter((entry) => entry.note === 'dropped while delayed: the warehouse was reset')
	).toMatchObject([{ type: 'WTCO', notSent: true, fields: { tanum: '9' } }]);

	expect((await post('/plcs/CONS/send', { raw: '\u0002garbage\u0003' })).status).toBe(200);
	expect((await post('/plcs/CONS/send', { type: 'WTCO', fields: { tanum: 'abc' } })).status).toBe(
		400
	);
	expect((await post('/plcs/NOPE/send', { raw: 'x' })).status).toBe(404);
	expect(emulator.log().filter((entry) => entry.note === 'raw, sent as written')).toHaveLength(1);
	ewm.close();
	await eventually(emulator, () =>
		expect(emulator.state().plcs.every((plc) => !plc.connected)).toBe(true)
	);
	expect((await post('/plcs/CONS/send', { raw: 'x' })).status).toBe(409);
});

test('control API: a request the emulator cannot read is refused and the emulator keeps running', async ({
	emulator
}) => {
	const api = `http://127.0.0.1:${await emulator.listenControl()}`;
	const post = (body: unknown) =>
		fetch(`${api}/hus`, { method: 'POST', headers: json, body: JSON.stringify(body) });

	// Broken percent-encoding in the path.
	expect((await fetch(`${api}/%`)).status).toBe(400);
	expect(
		(await fetch(`${api}/hus/%zz/script`, { method: 'POST', headers: json, body: '{}' })).status
	).toBe(400);
	// HU numbers that do not fit a telegram: too long, or not printable ASCII.
	const tooLong = await post({ hu: '1'.repeat(40) });
	expect(tooLong.status).toBe(400);
	expect(await tooLong.json()).toMatchObject({ error: expect.stringContaining('HU number') });
	expect((await post({ hu: 'HÜ-1' })).status).toBe(400);
	expect(
		(await fetch(`${api}/hus`, { method: 'POST', headers: json, body: '{not json' })).status
	).toBe(400);

	expect(emulator.state().hus).toEqual([]);
	expect(await (await fetch(`${api}/health`)).json()).toEqual({ ok: true });
});

/** A connection to a PLC that says nothing: an EWM that is there but gone quiet. */
async function silentPeer(
	emulator: Emulator,
	plc: string
): Promise<{ socket: Connection; data: () => string }> {
	const socket = await worldOf(emulator).network.connect(portOf(emulator, plc));
	let received = '';
	socket.setEncoding('latin1').on('data', (chunk: string) => {
		received += chunk;
	});
	socket.on('error', () => undefined);
	return { socket, data: () => received };
}

/** The same over real TCP, for the tests that start an emulator of their own on the real clock and network. */
async function tcpPeer(port: number): Promise<{ socket: Socket; data: () => string }> {
	const socket = connect(port, '127.0.0.1');
	let received = '';
	socket.setEncoding('latin1').on('data', (chunk: string) => {
		received += chunk;
	});
	socket.on('error', () => undefined);
	await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
	return { socket, data: () => received };
}

const connected = (emulator: Emulator, plc: string) =>
	emulator.state().plcs.find((p) => p.id === plc)?.connected;

/**
 * Ends the fake EWM's connections and waits until the emulator has seen CONS go. The emulator
 * may not have taken up the connection yet when a test starts, so that is waited for first:
 * "not connected" would otherwise be true before EWM was ever there.
 */
async function ewmGone(emulator: Emulator, ewm: FakeEwm) {
	await eventually(emulator, () => expect(connected(emulator, 'CONS')).toBe(true));
	ewm.close();
	await eventually(emulator, () => expect(connected(emulator, 'CONS')).toBe(false));
}

const eventKinds = (emulator: Emulator) => emulator.events().map((event) => event.kind);
const portOf = (emulator: Emulator, plc: string) =>
	emulator.state().plcs.find((p) => p.id === plc)?.port ?? 0;

test('a second connection is refused while EWM is alive, and replaces one that went silent', async ({
	emulator,
	ewm
}) => {
	// The fake EWM is connected and sends life telegrams: nobody else gets in.
	await eventually(emulator, () => expect(connected(emulator, 'CONS')).toBe(true));
	const intruder = await silentPeer(emulator, 'CONS');
	await eventually(emulator, () => expect(intruder.socket.destroyed).toBe(true));
	expect(emulator.events()).toContainEqual(
		expect.objectContaining({ kind: 'connection-refused', plc: 'CONS' })
	);

	// EWM goes away properly; then one connects and falls silent without closing (a dead pod).
	await ewmGone(emulator, ewm);
	const dead = await silentPeer(emulator, 'CONS');
	await eventually(emulator, () => expect(connected(emulator, 'CONS')).toBe(true));

	// A new EWM keeps trying. Once the old connection has been silent long enough, it gets in.
	const retries: Connection[] = [];
	const { clock } = worldOf(emulator);
	while (!eventKinds(emulator).includes('connection-replaced')) {
		expect(retries.length, 'the silent connection never made way').toBeLessThan(20);
		retries.push((await silentPeer(emulator, 'CONS')).socket);
		await clock.advance(timing.lifeIntervalMs);
	}
	await eventually(emulator, () => expect(dead.socket.destroyed).toBe(true));
	expect(connected(emulator, 'CONS')).toBe(true);
	for (const socket of retries) socket.destroy();
});

test('a telegram EWM never acknowledged goes out again when EWM connects again', async ({
	emulator,
	ewm
}) => {
	await ewmGone(emulator, ewm);
	const device = emulator.setup.devices.find((d) => d.plc === 'CONS')?.id ?? '';

	// EWM receives the status report but is gone before it acknowledges it.
	const first = await silentPeer(emulator, 'CONS');
	await eventually(emulator, () => expect(connected(emulator, 'CONS')).toBe(true));
	emulator.setDeviceStatus(device, 'DOWN');
	await eventually(emulator, () => expect(first.data()).toContain('STAT'));
	first.socket.destroy();
	await eventually(emulator, () =>
		expect(emulator.events()).toContainEqual(
			expect.objectContaining({ kind: 'telegrams-kept', plc: 'CONS', count: 1 })
		)
	);
	// It went through the fault rules when it was first sent; a rule set since does not apply to it.
	const drop = { type: 'STAT', action: 'drop', times: 1 } as const;
	emulator.setFaults('CONS', { rules: [drop] });

	const second = await silentPeer(emulator, 'CONS');
	await eventually(emulator, () => expect(second.data()).toContain('STAT'));
	expect(second.data()).toContain(device);
	expect(emulator.state().plcs.find((plc) => plc.id === 'CONS')?.faults.rules).toEqual([
		{ ...drop, id: expect.any(Number) }
	]);
	second.socket.destroy();
});

test('every fault rule has an id of its own, and a rule set again with its id stays that rule', ({
	emulator
}) => {
	const rulesOf = (plc: string) =>
		emulator.state().plcs.find((candidate) => candidate.id === plc)?.faults.rules ?? [];
	const drop = { type: 'WTCO', action: 'drop' } as const;

	// Two rules that say the same can be told apart, also across PLCs.
	emulator.setFaults('CONS', { rules: [drop, drop] });
	emulator.setFaults('SRM1', { rules: [drop] });
	const [first, second] = rulesOf('CONS');
	const ids = [first?.id, second?.id, rulesOf('SRM1')[0]?.id];
	expect(new Set(ids).size).toBe(3);
	expect(ids.every((id) => typeof id === 'number')).toBe(true);

	// The list set again without the first, with a new rule: the second keeps its id, the new one gets its own.
	emulator.setFaults('CONS', { rules: [{ ...drop, id: second?.id }, drop] });
	const [kept, added] = rulesOf('CONS');
	expect(kept?.id).toBe(second?.id);
	expect(ids).not.toContain(added?.id);

	// A rule set on one PLC with the id of another PLC's rule does not take that id over.
	const srm1 = rulesOf('SRM1')[0]?.id;
	emulator.setFaults('SRM2', { rules: [{ ...drop, id: srm1 }] });
	expect(rulesOf('SRM2')[0]?.id).not.toBe(srm1);
	expect(rulesOf('SRM1')[0]?.id).toBe(srm1);

	// An id sent twice, or one the Mock PLC never gave out, does not make two rules share an id, and the
	// largest number there is does not become the next id.
	// The newest id so far is the one SRM2's rule just got.
	const before = Number(rulesOf('SRM2')[0]?.id);
	emulator.setFaults('CONS', {
		rules: [
			{ ...drop, id: kept?.id },
			{ ...drop, id: kept?.id },
			{ ...drop, id: Number.MAX_SAFE_INTEGER },
			drop
		]
	});
	const now = rulesOf('CONS').map((rule) => Number(rule.id));
	expect(now[0]).toBe(kept?.id);
	expect(now.slice(1)).toEqual([before + 1, before + 2, before + 3]);
});

test('control API: one fault rule is added to those there and removed by its id, the others untouched', async ({
	emulator
}) => {
	const api = `http://127.0.0.1:${await emulator.listenControl()}`;
	const send = (method: string, path: string, body?: unknown) =>
		fetch(`${api}${path}`, {
			method,
			headers: json,
			body: body ? JSON.stringify(body) : undefined
		});
	const rulesOf = (plc: string) =>
		emulator.state().plcs.find((candidate) => candidate.id === plc)?.faults.rules ?? [];
	const drop = { type: 'WTCO', action: 'drop' } as const;

	const first = await send('POST', '/plcs/SRM1/faults/rules', { ...drop, times: 3 });
	expect(first.status).toBe(200);
	const firstId = rulesOf('SRM1')[0]?.id;
	expect(await first.json()).toEqual({ id: firstId });
	const second = await send('POST', '/plcs/SRM1/faults/rules', drop);
	const secondId = rulesOf('SRM1')[1]?.id;
	expect(await second.json()).toEqual({ id: secondId });
	expect(secondId).not.toBe(firstId);
	expect(rulesOf('SRM1')).toEqual([
		{ ...drop, times: 3, id: firstId },
		{ ...drop, times: 1, id: secondId }
	]);

	// Of two rules that say the same, the one named goes. A second time, nothing else goes in its place.
	const removed = await send('DELETE', `/plcs/SRM1/faults/rules/${secondId}`);
	expect(await removed.json()).toEqual({ removed: true });
	const again = await send('DELETE', `/plcs/SRM1/faults/rules/${secondId}`);
	expect(await again.json()).toEqual({ removed: false });
	expect(rulesOf('SRM1')).toEqual([{ ...drop, times: 3, id: firstId }]);

	// Refused like in a whole list: what does not fit the layout, an unknown PLC, more than a PLC takes.
	const unfit = await send('POST', '/plcs/SRM1/faults/rules', {
		type: 'WTCO',
		action: 'change',
		set: { colour: 'red' }
	});
	expect(unfit.status).toBe(400);
	expect(await unfit.json()).toMatchObject({
		error: 'fault rule refused:\n- telegram WTCO has no field "colour"'
	});
	expect((await send('POST', '/plcs/NOPE/faults/rules', drop)).status).toBe(404);
	expect((await send('DELETE', '/plcs/NOPE/faults/rules/1')).status).toBe(404);
	expect((await send('DELETE', '/plcs/SRM1/faults/rules/first')).status).toBe(404);
	emulator.setFaults('SRM2', { rules: Array.from({ length: 100 }, () => drop) });
	const full = await send('POST', '/plcs/SRM2/faults/rules', drop);
	expect(full.status).toBe(400);
	expect(await full.json()).toMatchObject({ error: 'a PLC takes at most 100 fault rules' });
	expect(rulesOf('SRM2')).toHaveLength(100);
});

test('a reset stops the resends of telegrams EWM has not acknowledged yet', async ({
	emulator,
	ewm
}) => {
	await ewmGone(emulator, ewm);
	const device = emulator.setup.devices.find((d) => d.plc === 'CONS')?.id ?? '';
	// This EWM receives telegrams and acknowledges none of them.
	const peer = await silentPeer(emulator, 'CONS');
	await eventually(emulator, () => expect(connected(emulator, 'CONS')).toBe(true));
	emulator.setDeviceStatus(device, 'DOWN');
	await eventually(emulator, () => expect(peer.data()).toContain('DOWN'));

	// The reset brings the device up again and reports that; what was reported before belongs to the past.
	// Counted from here: on a busy machine the report may have been sent again before the reset.
	const before = emulator.log().at(-1)?.n ?? 0;
	emulator.reset();
	const resent = () =>
		emulator
			.log(before)
			.filter((entry) => entry.note?.startsWith('resent'))
			.map((entry) => entry.fields.status);
	await eventually(emulator, () => expect(resent()).toContain('UP'));
	expect(resent()).not.toContain('DOWN');
	peer.socket.destroy();
});

test.describe('with a device whose name does not fit the status telegram', () => {
	const setup = loadSetup('sap-example');
	const narrow = {
		...setup.layout,
		telegrams: {
			...setup.layout.telegrams,
			STAT: [
				{ name: 'device', length: 2 },
				{ name: 'status', length: 4 }
			]
		}
	};
	test.use({ setup: { ...setup, layout: narrow } });

	test('a queued telegram that cannot be built is reported when EWM connects, and the PLC keeps running', async ({
		emulator,
		ewm
	}) => {
		await ewmGone(emulator, ewm);
		const device = emulator.setup.devices.find((d) => d.plc === 'CONS')?.id ?? '';
		emulator.setDeviceStatus(device, 'DOWN');
		expect(eventKinds(emulator)).toContain('telegram-queued');

		const peer = await silentPeer(emulator, 'CONS');
		await eventually(emulator, () => expect(eventKinds(emulator)).toContain('telegram-not-sent'));
		expect(connected(emulator, 'CONS')).toBe(true);
		// The PLC is still there: its life telegrams keep coming.
		await eventually(emulator, () => expect(peer.data()).toContain('LIFE'));
		peer.socket.destroy();
	});
});

test.describe('with a telegram layout that shares nothing with the DEMO layout', () => {
	// Other telegram and field names, numeric codes, no start and end characters, telegrams sent back as
	// acknowledgement, tasks without a task number, no status telegram.
	test.use({ setup: { ...loadSetup('sap-example'), layout: foreignLayout } });

	test('putaway runs through, and an unreadable HU goes to clearing', async ({ emulator, ewm }) => {
		emulator.enter('100001');
		emulator.enter('100002', undefined, { idPoint: 'NORD' });

		await eventually(emulator, () => expect(emulator.hu('100001')?.at).toBe('A1-01-01'));
		await eventually(emulator, () => expect(emulator.hu('100002')?.at).toBe('CLEAR'));
		const sent = emulator
			.log()
			.filter((entry) => !entry.technical && entry.fields.HUIDENT === '100001')
			.map((entry) => `${entry.from}>${entry.to} ${entry.type} ${entry.fields.ERROR ?? ''}`.trim());
		expect(sent).toEqual([
			'CONS>EWM1 SCANNR 00',
			'EWM1>CONS TORDER',
			'CONS>EWM1 TCONF 00',
			'EWM1>SRM1 TORDER',
			'SRM1>EWM1 TCONF 00'
		]);
		// The no-read went out with the layout's code for it, and without an HU number.
		expect(
			emulator
				.log()
				.filter(
					(entry) => !entry.technical && entry.type === 'SCANNR' && entry.fields.ERROR === '11'
				)
		).toMatchObject([{ fields: { HUIDENT: '' } }]);
		expect(ewm.hu('NOREAD-1')?.scan).toBe('11');
	});

	test('two unreadable HUs in a row both go to clearing: tasks without number and HU are never repeats', async ({
		emulator
	}) => {
		emulator.enter('100001', undefined, { idPoint: 'NORD' });
		emulator.enter('100002', undefined, { idPoint: 'NORD' });

		await eventually(emulator, () => expect(emulator.hu('100001')?.at).toBe('CLEAR'));
		await eventually(emulator, () => expect(emulator.hu('100002')?.at).toBe('CLEAR'));
		expect(eventsOf(emulator, 'task-repeated')).toEqual([]);
	});

	test('EWM restart: without task numbers a task is known by HU and move while it is under way', async ({
		emulator,
		ewm
	}) => {
		emulator.setFaults('SRM1', { dropAcks: 1 });
		emulator.enter('100003');
		await eventually(emulator, () =>
			expect(eventsOf(emulator, 'task-taken', 'SRM1')).toHaveLength(1)
		);
		ewm.restart(100);

		await eventually(emulator, () => expect(ewm.hu('100003')?.status).toBe('stored'));
		expect(eventsOf(emulator, 'task-repeated').map((event) => [event.plc, event.hu])).toEqual([
			['SRM1', '100003']
		]);
		expect(eventsOf(emulator, 'task-refused')).toEqual([]);
		// Done, the same move is a new task: here refused, as the HU is no longer at the source.
		const [taken] = eventsOf(emulator, 'task-taken', 'SRM1');
		ewm.sendTask('SRM1', '100003', taken?.from ?? '', taken?.to ?? '');
		await eventually(emulator, () => expect(eventsOf(emulator, 'task-refused')).toHaveLength(1));
		expect(eventsOf(emulator, 'task-repeated')).toHaveLength(1);
	});

	test('a refusal without a code of its own is sent as the general error', async ({
		emulator,
		ewm
	}) => {
		emulator.enter('100001', 'GI');
		ewm.sendTask('CONS', '100001', 'GI', 'GR-IN');

		await eventually(emulator, () =>
			expect(emulator.log().find((entry) => entry.type === 'TCONF')?.fields.ERROR).toBe('99')
		);
		// A device going down has nothing to report in this layout, and the emulator keeps running.
		emulator.setDeviceStatus('SRM1', 'DOWN');
		expect(emulator.events().at(-1)).toMatchObject({
			kind: 'no-telegram',
			plc: 'SRM1',
			message: 'status'
		});
	});
});

test('with a list of allowed peers, a connection from any other address is refused', async ({
	setup
}) => {
	const emulator = new Emulator({ setup, timing, allowedPeers: ['10.255.255.1'] });
	try {
		await emulator.start();
		const stranger = await tcpPeer(portOf(emulator, 'CONS'));
		await expect.poll(() => stranger.socket.destroyed).toBe(true);
		expect(connected(emulator, 'CONS')).toBe(false);
		expect(emulator.events()).toContainEqual(
			expect.objectContaining({ kind: 'connection-refused', plc: 'CONS' })
		);
	} finally {
		await emulator.stop();
	}
	// This computer's own address on the list: taken, as without a list.
	const local = new Emulator({ setup, timing, allowedPeers: ['127.0.0.1'] });
	try {
		await local.start();
		const peer = await tcpPeer(portOf(local, 'CONS'));
		await expect.poll(() => connected(local, 'CONS')).toBe(true);
		peer.socket.destroy();
	} finally {
		await local.stop();
	}
});

test('control API started by the emulator: not for a web page of another site, and with a token only with it', async ({
	emulator
}) => {
	const api = `http://127.0.0.1:${await emulator.listenControl()}`;
	expect((await fetch(`${api}/state`)).status).toBe(200);
	expect(
		(await fetch(`${api}/state`, { headers: { origin: 'https://evil.example' } })).status
	).toBe(403);
	expect((await fetch(`${api}/hus`, { method: 'POST', body: '{"hu":"1"}' })).status).toBe(415);
});

test('control API started by the emulator with a token: only requests that carry it', async ({
	setup
}) => {
	const token = 't'.repeat(48);
	const emulator = new Emulator({ setup, timing });
	try {
		await emulator.start();
		const api = `http://127.0.0.1:${await emulator.listenControl(0, token)}`;
		expect((await fetch(`${api}/state`)).status).toBe(401);
		expect(
			(await fetch(`${api}/state`, { headers: { authorization: 'Bearer wrong' } })).status
		).toBe(401);
		expect(
			(await fetch(`${api}/state`, { headers: { authorization: `Bearer ${token}` } })).status
		).toBe(200);
	} finally {
		await emulator.stop();
	}
});

test('control API without a token listens on 127.0.0.1, whatever host the PLC ports have', async ({
	setup
}) => {
	// The PLC ports on another address of this computer; with a network address the rule is the same.
	const emulator = new Emulator({ setup, timing, host: '::1' });
	try {
		await emulator.start();
		const port = await emulator.listenControl();
		expect((await fetch(`http://127.0.0.1:${port}/state`)).status).toBe(200);
		const onPlcHost = await fetch(`http://[::1]:${port}/state`).then(
			() => true,
			() => false
		);
		expect(onPlcHost).toBe(false);
	} finally {
		await emulator.stop();
	}
});

test('MFS_ALLOWED_PEERS is read as a list; with the simulated EWM this computer joins it', () => {
	expect(allowedPeersFrom({ MFS_ALLOWED_PEERS: '10.0.0.5, 10.0.0.6,' })).toEqual([
		'10.0.0.5',
		'10.0.0.6'
	]);
	// Not set, or set to nothing: no restriction.
	expect(allowedPeersFrom({})).toBeUndefined();
	expect(allowedPeersFrom({ MFS_ALLOWED_PEERS: '' })).toBeUndefined();
	// Set, but naming no address: an empty list, which the server refuses to start with.
	expect(allowedPeersFrom({ MFS_ALLOWED_PEERS: ',' })).toEqual([]);
	expect(allowedPeersFrom({ MFS_ALLOWED_PEERS: ' ' })).toEqual([]);
	expect(allowedPeersFrom({ MFS_ALLOWED_PEERS: ' , ', MFS_FAKE_EWM: '1' })).toEqual([]);
	// The simulated EWM connects from this computer: the list is kept and this computer added.
	expect(allowedPeersFrom({ MFS_ALLOWED_PEERS: '10.0.0.5', MFS_FAKE_EWM: '1' })).toEqual([
		'10.0.0.5',
		'127.0.0.1',
		'::1'
	]);
});

test('the server does not start with an MFS_ALLOWED_PEERS that names no address', () => {
	const run = spawnSync(
		process.execPath,
		[resolvePath(import.meta.dirname, '../../mfs/server.mts')],
		{
			env: { ...process.env, MFS_ALLOWED_PEERS: ' , ', MFS_BASE_PORT: '0', MFS_CONTROL_PORT: '0' },
			encoding: 'utf8',
			timeout: 20_000
		}
	);
	expect(run.status).toBe(1);
	expect(run.stderr).toContain('MFS_ALLOWED_PEERS=" , " names no address');
});

test('an empty list of allowed peers refuses every address', async ({ setup }) => {
	const emulator = new Emulator({ setup, timing, allowedPeers: [] });
	try {
		await emulator.start();
		const peer = await tcpPeer(portOf(emulator, 'CONS'));
		await expect.poll(() => peer.socket.destroyed).toBe(true);
		expect(connected(emulator, 'CONS')).toBe(false);
	} finally {
		await emulator.stop();
	}
});

test('the simulated EWM connects through a list meant for a real EWM', async ({ setup }) => {
	const allowedPeers = allowedPeersFrom({ MFS_ALLOWED_PEERS: '10.255.255.1', MFS_FAKE_EWM: '1' });
	const emulator = new Emulator({ setup, timing, allowedPeers });
	const ewm = new FakeEwm({ setup, timing });
	try {
		await ewm.connect(await emulator.start());
		await expect.poll(() => connected(emulator, 'CONS')).toBe(true);
	} finally {
		ewm.close();
		await emulator.stop();
	}
});

const BUN = process.env.BUN_BINARY || 'bun';

/** Starts mfs/server.mts with an input kept open, as the app does, and waits for its ready line. */
async function startedServer(
	settings: Record<string, string>
): Promise<ChildProcessWithoutNullStreams> {
	// Nothing of a developer's own Mock PLC settings (playwright.config.ts loads .env into this process).
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([setting]) => !setting.startsWith('MFS_'))
	);
	// Under Bun, as the app runs it: what a closed input does to process.stdin differs from Node's.
	const proc = spawn(
		BUN,
		['--no-env-file', resolvePath(import.meta.dirname, '../../mfs/server.mts')],
		{
			env: { ...env, MFS_BASE_PORT: '0', MFS_CONTROL_PORT: '0', ...settings },
			stdio: ['pipe', 'pipe', 'pipe']
		}
	);
	let output = '';
	await new Promise<void>((started, failed) => {
		const onData = (chunk: string) => {
			output += chunk;
			if (output.includes('MFS_READY ')) started();
		};
		proc.stdout.setEncoding('utf8').on('data', onData);
		proc.stderr.setEncoding('utf8').on('data', onData);
		proc.once('exit', (code) => {
			failed(new Error(`the Mock PLC stopped while starting (exit code ${code}):\n${output}`));
		});
	});
	return proc;
}

test('with MFS_STOP_WITH_PARENT=1 the server stops when its input closes, as when the app that started it is gone', async () => {
	test.skip(
		Boolean(spawnSync(BUN, ['--version']).error),
		'needs Bun, which the app runs the server with'
	);
	const proc = await startedServer({ MFS_STOP_WITH_PARENT: '1' });
	try {
		const exited = new Promise<number | null>((done) => proc.once('exit', done));
		proc.stdin.end();
		expect(await exited).toBe(0);
	} finally {
		proc.kill('SIGKILL');
	}
});
