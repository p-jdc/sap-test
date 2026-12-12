// KI-generiert, geprüft von: <Name>
// Mock scenarios (mfs/scenarios): every file is valid and passes in demo mode against the fake EWM; the runner
// reports failures, and can be paused and stopped. No SAP system involved. Time is virtual and connections are in
// memory: a run takes no real time and is the same every time.
import { test as base, expect } from '../../sap-plugin';
import { VirtualClock } from '../../mfs/clock.mts';
import { Emulator } from '../../mfs/emulator.mts';
import { FakeEwm } from '../../mfs/fake-ewm.mts';
import {
	globMatches,
	listScenarios,
	ScenarioRunner,
	ScenarioSchema,
	validateScenario,
	type Scenario,
	type ScenarioInput
} from '../../mfs/scenario.mts';
import { MemoryNetwork } from '../../mfs/network.mts';
import { loadSetup } from '../../mfs/setup.mts';

const timing = { ackTimeoutMs: 150, maxResends: 3, lifeIntervalMs: 200 };
const speed = 50;
const setup = loadSetup('sap-example');

const test = base.extend<{
	clock: VirtualClock;
	runner: ScenarioRunner;
	outside: { emulator: Emulator; ewm: FakeEwm };
	realEwm: ScenarioRunner;
}>({
	// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
	clock: async ({}, use) => {
		await use(new VirtualClock());
	},
	// The Mock PLC as it runs against a real EWM: it has no simulated EWM of its own. An EWM is connected all
	// the same (the same stand-in, from outside), so that tasks arrive.
	outside: async ({ clock }, use) => {
		const network = new MemoryNetwork();
		const emulator = new Emulator({ setup, speed, timing, clock, network });
		const ewm = new FakeEwm({ setup, timing, reconnectMs: 100, clock, network });
		await ewm.connect(await emulator.start());
		await use({ emulator, ewm });
		ewm.close();
		await emulator.stop();
	},
	realEwm: async ({ outside }, use) => {
		await use(new ScenarioRunner({ emulator: outside.emulator, speed, waitTimeoutMs: 20_000 }));
	},
	runner: async ({ clock }, use) => {
		const network = new MemoryNetwork();
		const emulator = new Emulator({ setup, speed, timing, clock, network });
		const ewm = new FakeEwm({ setup, timing, reconnectMs: 100, clock, network });
		await ewm.connect(await emulator.start());
		await use(new ScenarioRunner({ emulator, ewm, speed, waitTimeoutMs: 20_000 }));
		ewm.close();
		await emulator.stop();
	}
});

/** Lets time pass until the run has ended, and returns its final state. */
async function finished(clock: VirtualClock, runner: ScenarioRunner) {
	await clock.until(() => !/^(running|paused)$/.test(runner.state()?.status ?? ''));
	return runner.state();
}

/** A scenario written in the test, read like a file: defaults filled in. */
const scenario = (
	steps: ScenarioInput['steps'],
	expectations: ScenarioInput['expect'] = []
): Scenario => ({
	name: 'inline',
	...ScenarioSchema.parse({
		title: 'Inline',
		description: '',
		setup: 'sap-example',
		modes: ['demo'],
		steps,
		expect: expectations
	})
});

test('every scenario file is valid and fits its setup', () => {
	const scenarios = listScenarios();
	expect(scenarios.map((s) => s.name)).toEqual(
		expect.arrayContaining([
			'putaway',
			'rejected-at-id-point',
			'bin-occupied',
			'crane-down',
			'connection-lost',
			'putaway-ewm',
			'confirmation-lost',
			'confirmation-twice',
			'retrieval-goods-issue',
			'retrieval-pick-point',
			'transfer-car-queue',
			'all-connections-lost',
			'retrieval-ewm',
			'ewm-restart',
			'acknowledgement-never-comes',
			'confirmation-never-acknowledged'
		])
	);
	for (const s of scenarios) expect(validateScenario(s, setup), s.name).toEqual([]);
});

for (const { name, title } of listScenarios().filter((s) => s.modes.includes('demo'))) {
	test(`scenario passes in demo mode: ${title}`, async ({ clock, runner }) => {
		runner.start(name);
		const run = await finished(clock, runner);
		// The whole run state on failure: which step failed and why, and every check.
		expect(run?.status, JSON.stringify(run, null, 2)).toBe('passed');
	});
}

test('against a real EWM a scenario runs with the HU numbers it is given', async ({
	clock,
	realEwm
}) => {
	expect(realEwm.available()).toMatchObject([
		{ name: 'putaway-ewm', hus: ['A'], needsHuNumbers: true, problems: [] },
		{ name: 'retrieval-ewm', hus: ['A'], needsHuNumbers: true, problems: [] }
	]);
	realEwm.start('putaway-ewm', { A: '112345678000004711' });

	const run = await finished(clock, realEwm);
	expect(run?.status, JSON.stringify(run, null, 2)).toBe('passed');
	expect(run?.hus).toEqual({ A: '112345678000004711' });
});

test('against a real EWM the retrieval scenario waits for EWM to call the HU off, then follows it out', async ({
	clock,
	outside,
	realEwm
}) => {
	const hu = '112345678000004712';
	realEwm.start('retrieval-ewm', { A: hu });

	// The scenario does not call the HU off itself: it stands at its waiting step until someone does in EWM.
	await clock.until(() => outside.ewm.hu(hu)?.status === 'stored');
	await clock.advance(60_000);
	expect(realEwm.state()?.status).toBe('running');
	expect(realEwm.state()?.steps.map((step) => step.status)).toEqual([
		'done',
		'done',
		'running',
		'pending'
	]);
	expect(outside.emulator.hu(hu)?.left).toBe(false);

	outside.ewm.retrieve(hu, 'GI');
	const run = await finished(clock, realEwm);
	expect(run?.status, JSON.stringify(run, null, 2)).toBe('passed');
	expect(outside.emulator.hu(hu)?.left).toBe(true);
});

test('against a real EWM the retrieval scenario fails when nobody calls the HU off in time', async ({
	clock,
	realEwm
}) => {
	realEwm.start('retrieval-ewm', { A: '112345678000004713' });

	const run = await finished(clock, realEwm);
	expect(run?.status).toBe('failed');
	expect(run?.steps.map((step) => step.status)).toEqual(['done', 'done', 'failed', 'skipped']);
});

test('against a real EWM a scenario without HU numbers, or with wrong ones, does not start', async ({
	clock,
	realEwm
}) => {
	expect(() => realEwm.start('putaway-ewm')).toThrow(
		'against a real EWM every HU needs a number that EWM knows: none given for A'
	);
	expect(() => realEwm.start('putaway-ewm', { A: '1', B: '1' })).toThrow(
		/HU number 1 is given to more than one HU\n- HU number for B: no HU B enters/
	);
	// A number the telegram's HU field cannot hold is refused before anything moves.
	expect(() => realEwm.start('putaway-ewm', { A: '1'.repeat(21) })).toThrow(
		/HU number 1{21} \(A\) cannot travel in a telegram: hu: .* is longer than 20 characters/
	);
	expect(() => realEwm.start('putaway')).toThrow('needs the demo (simulated EWM)');
	// An HU still standing in the warehouse cannot arrive again: a real EWM is not reset.
	realEwm.start('putaway-ewm', { A: '4711' });
	await finished(clock, realEwm);
	expect(() => realEwm.start('putaway-ewm', { A: '4711' })).toThrow(
		/HU 4711 \(A\) is already in the layout, at A1-01-01/
	);
});

test('a scenario whose expectation is not met fails and says which check', async ({
	clock,
	runner
}) => {
	runner.start(
		scenario(
			[{ enter: 'A', idPoint: 'CONT' }, { wait: { hu: 'A', at: 'CLEAR' } }],
			[{ hu: 'A', at: 'bin' }]
		)
	);

	const run = await finished(clock, runner);
	expect(run?.status).toBe('failed');
	expect(run?.checks).toEqual([
		{ title: 'A is in a bin', ok: false, detail: `A (${run?.hus.A}) is at CLEAR` }
	]);
});

test('event conditions match the kind and fields of an event, and can count', async ({
	clock,
	runner
}) => {
	runner.start(
		scenario(
			[
				{ enter: 'A', idPoint: 'CONT' },
				{ enter: 'B' },
				{ wait: { event: { kind: 'delivered', hu: 'B', device: 'SRM1', to: 'bin' } } }
			],
			[
				{ event: { kind: 'scanned', hu: 'A', point: 'IP', result: 'CONT' } },
				{ event: { kind: 'task-taken', hu: 'B', plc: 'CONS', from: 'IP', to: 'A*-IN' } },
				// To A1-IN on the transfer car, then into an aisle 1 bin.
				{ event: { kind: 'delivered', hu: 'B', to: 'A1-*' }, count: 2 },
				{ event: { kind: 'delivered', hu: 'A', to: 'bin' }, count: 0 },
				// Deliberately wrong: B never fails a scan.
				{ event: { kind: 'scanned', hu: 'B', result: 'NORD' } }
			]
		)
	);

	const run = await finished(clock, runner);
	expect(run?.steps[2]).toMatchObject({
		title: 'Wait until event delivered with hu=B device=SRM1 to=bin',
		status: 'done'
	});
	expect(run?.checks).toEqual([
		{
			title: `event scanned with hu=A (${run?.hus.A}) point=IP result=CONT`,
			ok: true,
			detail: `IP reads HU ${run?.hus.A}: CONT`
		},
		expect.objectContaining({ ok: true }),
		expect.objectContaining({ ok: true, detail: '2 found' }),
		expect.objectContaining({
			title: `event delivered with hu=A (${run?.hus.A}) to=bin exactly 0 time(s)`,
			ok: true
		}),
		expect.objectContaining({ ok: false, detail: '0 found' })
	]);
	expect(run?.status).toBe('failed');
});

const waitForTakenAfterPause = (since?: 'last-step'): ScenarioInput['steps'] => [
	{ enter: 'A' },
	{ wait: { hu: 'A', at: 'bin' } },
	{ pause: '100ms' },
	// The transfer car took A long before the pause began.
	{ wait: { event: { kind: 'task-taken', hu: 'A', device: 'TCAR' } }, since, timeout: '1s' }
];

test('a wait can count only what happened since the step before it began', async ({
	clock,
	runner
}) => {
	runner.start(scenario(waitForTakenAfterPause()));
	expect((await finished(clock, runner))?.status).toBe('passed');

	runner.start(scenario(waitForTakenAfterPause('last-step')));
	const run = await finished(clock, runner);
	expect(run?.status).toBe('failed');
	expect(run?.steps[3]).toMatchObject({
		status: 'failed',
		detail: 'not reached within 1 s: 0 found'
	});
});

test('a PLC can send a telegram no device reported, built or raw', async ({ clock, runner }) => {
	runner.start(
		scenario(
			[
				{ enter: 'A' },
				{ wait: { hu: 'A', at: 'bin' } },
				// A confirmation for a task EWM never sent, and bytes that are no telegram.
				{
					send: 'CONS',
					type: 'WTCO',
					fields: { hu: '{A}', src: 'IP', dst: 'A1-IN', tanum: '999', result: 'OK' }
				},
				{ send: 'CONS', raw: '\u0002not a telegram\u0003' }
			],
			[
				{ telegram: { type: 'WTCO', from: 'CONS', fields: { tanum: '999' } }, count: 1 },
				{ telegram: { type: '?', from: 'CONS' }, count: 1 },
				// The confirmation of an unknown task changed nothing in EWM.
				{ hu: 'A', at: 'bin', ewm: 'stored' }
			]
		)
	);

	const run = await finished(clock, runner);
	expect(run?.status, JSON.stringify(run, null, 2)).toBe('passed');
	expect(run?.steps.slice(2).map((step) => step.title)).toEqual([
		'CONS sends WTCO with hu={A} src=IP dst=A1-IN tanum=999 result=OK',
		'CONS sends a raw telegram'
	]);
});

test('fault steps say what their rules do', async ({ clock, runner }) => {
	runner.start(
		scenario([
			{
				faults: 'CONS',
				rules: [
					{ type: 'WTCO', fields: { hu: '{A}' }, action: 'drop' },
					{ type: 'SCAN', action: 'delay', delayMs: 3000, times: 2 },
					{ type: 'WTCO', action: 'duplicate', sameSeq: true },
					{ type: 'WTCO', action: 'change', set: { result: 'ERR' } }
				]
			},
			{ faults: 'CONS', rules: [] }
		])
	);

	const run = await finished(clock, runner);
	expect(run?.steps.map((step) => step.title)).toEqual([
		'CONS drops the next WTCO with hu={A}, delays the next 2 SCAN by 3000 ms, sends the next WTCO twice (same sequence number), sends the next WTCO with result=ERR',
		'CONS clears its fault rules'
	]);
	expect(run?.status).toBe('passed');
});

test('a failing check step stops the run and skips the rest', async ({ clock, runner }) => {
	runner.start(scenario([{ enter: 'A' }, { check: { hu: 'A', at: 'CLEAR' } }, { pause: '1s' }]));

	const run = await finished(clock, runner);
	expect(run?.status).toBe('failed');
	expect(run?.steps.map((step) => step.status)).toEqual(['done', 'failed', 'skipped']);
	// A starts on the goods receipt conveyor, so it is not at the clearing point.
	expect(run?.error).toMatch(/^check failed: A \(\d+\) is on CV-GR/);
});

test('a run can be paused, resumed and stopped', async ({ clock, runner }) => {
	runner.start(scenario([{ enter: 'A' }, { pause: '1000s' }, { enter: 'B' }]));
	await clock.until(() => runner.state()?.steps[1]?.status === 'running');

	runner.pause();
	expect(runner.state()?.status).toBe('paused');
	expect(() => runner.start('putaway')).toThrow(/still running/);
	runner.resume();
	runner.stop();

	const run = await finished(clock, runner);
	expect(run?.status).toBe('stopped');
	expect(run?.steps.map((step) => step.status)).toEqual(['done', 'skipped', 'skipped']);
});

test('scenario files are checked: wrong keys, HU names and references are reported', () => {
	const wrongKey = ScenarioSchema.safeParse({
		...scenario([{ enter: 'A' }]),
		steps: [{ enter: 'A', colour: 'red' }]
	});
	expect(wrongKey.success).toBe(false);
	const lowerCase = ScenarioSchema.safeParse({
		...scenario([{ enter: 'A' }]),
		steps: [{ enter: 'a' }]
	});
	expect(lowerCase.success).toBe(false);
	// Events are matched by kind and fields; the text form of earlier scenarios and unknown kinds are refused.
	for (const event of ['HU {A} IP → A1-IN', { kind: 'arrived' }, { kind: 'reset', text: 'x' }])
		expect(
			ScenarioSchema.safeParse({ ...scenario([{ enter: 'A' }]), expect: [{ event }] }).success,
			JSON.stringify(event)
		).toBe(false);

	expect(
		validateScenario(
			scenario([
				{ wait: { hu: 'B', at: 'bin' } },
				{ device: 'SRM9', status: 'DOWN' },
				{ enter: 'A', at: 'NOWHERE' },
				{ wait: { event: { kind: 'delivered', hu: 'C', device: 'SRM9', plc: 'PLC9' } } },
				// Fields and results an event never has: such a condition could never match.
				{ check: { event: { kind: 'delivered', hu: 'A', result: 'occupied' } } },
				{ check: { event: { kind: 'task-refused', result: 'NoRoute' }, count: 0 } },
				{ check: { event: { kind: 'bin-occupied', point: 'A1-01-01' }, count: 0 } },
				// Fields the kind does carry are fine.
				{ check: { event: { kind: 'telegram-queued', plc: 'CONS', telegram: 'WTCO' }, count: 0 } },
				// Rules and sent telegrams must fit the telegram layout; `{A}` is filled in at run time.
				{
					faults: 'CONS',
					rules: [
						{ type: 'WTCX', action: 'drop' },
						{ type: 'WTCO', action: 'change', fields: { hu: '{A}' }, set: { result: 'TOOLONG' } },
						{ type: 'WTCO', action: 'change', set: { hu: '{A}', colour: 'red' } },
						{ type: 'WTCO', action: 'change', set: { hux: '{A}', result: 'ERR' } }
					]
				},
				{ send: 'PLC9', type: 'WTCO', fields: { tanum: 'abc' } },
				{ send: 'CONS', type: 'WTCO', fields: { hu: '{A}' } },
				{ ewm: 'dropAcks', plc: 'PLC9', count: 1 },
				{ ewm: 'dropAcks', plc: 'SRM1', count: 1 }
			]),
			setup
		)
	).toEqual([
		'step 1: HU B is used before it enters',
		'step 2: unknown device "SRM9"',
		'step 3: unknown point "NOWHERE"',
		'step 4: HU C is used before it enters',
		'step 4: unknown device "SRM9"',
		'step 4: unknown PLC "PLC9"',
		'step 5: a delivered event has no "result" (it has plc, device, hu, from, to, task)',
		'step 6: a task-refused event has no result "NoRoute" (it reports noRoute, wrongPlc, noHu)',
		'step 7: a bin-occupied event has no "point" (it has plc, device, hu, from, to, task)',
		'step 9, rule 1: the telegram layout has no telegram "WTCX"',
		'step 9, rule 2: result: "TOOLONG" is longer than 4 characters',
		'step 9, rule 3: telegram WTCO has no field "colour"',
		'step 9, rule 4: telegram WTCO has no field "hux"',
		'step 10: unknown PLC "PLC9"',
		'step 10: tanum: "abc" is not numeric',
		'step 12: unknown PLC "PLC9"'
	]);
});

/** Whether a scenario that waits for an HU at this location is read. */
const withAt = (at: string) =>
	ScenarioSchema.safeParse({
		title: 't',
		description: 'd',
		setup: 'sap-example',
		modes: ['demo'],
		steps: [{ wait: { hu: 'A', at } }]
	});

test('a location pattern with many * is matched in no time, and long patterns are refused', () => {
	expect(globMatches('A1-01-01', 'A1-*')).toBe(true);
	expect(globMatches('A1-01-01', '*-01')).toBe(true);
	expect(globMatches('A1-01-01', 'A*-*-01')).toBe(true);
	expect(globMatches('A1-01-01', '*')).toBe(true);
	expect(globMatches('A1-01-01', 'A1-01-01')).toBe(true);
	expect(globMatches('A1-01-01', 'A2-*')).toBe(false);
	expect(globMatches('A1-01-01', 'A1-01')).toBe(false);
	expect(globMatches('', '*')).toBe(true);
	// Characters that mean something in a regular expression are plain text.
	expect(globMatches('A.1', 'A.*')).toBe(true);
	expect(globMatches('AB1', 'A.*')).toBe(false);
	// As a regular expression this took minutes.
	const started = Date.now();
	expect(globMatches('a'.repeat(100), `${'*a'.repeat(49)}x`)).toBe(false);
	expect(Date.now() - started).toBeLessThan(1000);

	expect(withAt('A1-*').success).toBe(true);
	expect(withAt('*'.repeat(101)).success).toBe(false);
});
