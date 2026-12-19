import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ReviewGate } from './healer-review.js';
import { forgetProcessState } from './process-state.js';
import type { RunWait, StartRunInput } from './runner.js';

// The runner is a stand-in that keeps the runs going in a map and follows the runner's rules: up
// to `max` runs, never two on one system. A run's systems are the first folder of each file
// (fiori and webgui are SAP's), every system without files. The queue's own table is real, in a
// database of its own per test.
const fake = vi.hoisted(() => ({
	going: new Map<string, string[]>(),
	max: 1,
	started: [] as StartRunInput[],
	ended: [] as ((id: string) => void)[],
	/** The healer's test, while it works. */
	healing: undefined as string | undefined,
	planning: false,
	/** Why every run is refused (code nobody has read, say). */
	block: undefined as string | undefined,
	/** With sign-in on: the person asking, the admins and the people who can still sign in. */
	me: undefined as { id: string; name: string } | undefined,
	admins: new Set<string>(),
	people: new Set<string>(),
	noted: [] as { who: string | null; what: unknown }[],
	/** Runs while a start reads the settings, before it is checked. */
	onStart: undefined as (() => void) | undefined,
	/** What working out a run's systems throws, as a broken systems.json might. */
	systemsThrow: undefined as string | undefined,
	/** Since when a workflow start has waited in the workflows' queue. */
	workflowSince: undefined as string | undefined
}));

const SYSTEMS: Record<string, string> = { fiori: 'sap', webgui: 'sap', ariba: 'ariba' };
const systemsOf = (files: readonly string[] = []) =>
	files.length === 0
		? ['sap', 'ariba']
		: [
				...new Set(
					files.flatMap((f) => {
						const system = SYSTEMS[f.split('/')[0] ?? ''];
						return system === undefined ? [] : [system];
					})
				)
			];

function waitOf(systems: readonly string[]): RunWait | undefined {
	for (const [run, its] of fake.going) {
		const shared = its.find((system) => systems.includes(system));
		if (shared !== undefined) return { kind: 'system', run, system: shared };
	}
	if (fake.going.size >= fake.max) return { kind: 'full', runs: [...fake.going.keys()] };
	return undefined;
}

vi.mock('./runner.js', () => ({
	runSystems: (files?: readonly string[]) => {
		if (fake.systemsThrow) throw new Error(fake.systemsThrow);
		return systemsOf(files);
	},
	runWait: waitOf,
	showsBrowser: (asked: boolean | undefined, signIn: boolean) => asked === true && !signIn,
	// Every test of the run tagged @destructive, on a protected landscape.
	onlyDestructive: (input: StartRunInput) =>
		input.target === 'pre' && input.files?.includes('fiori/close.spec.ts')
			? 'Every test of this run is tagged @destructive.'
			: undefined,
	onRunEnded: (listener: (id: string) => void) => {
		fake.ended.push(listener);
		return () => {
			fake.ended.splice(fake.ended.indexOf(listener), 1);
		};
	},
	startRun: async (input: StartRunInput, gate: () => ReviewGate) => {
		// As the runner does: the settings are read first, everything else is checked after.
		await Promise.resolve();
		fake.onStart?.();
		const systems = systemsOf(input.files);
		const wait = waitOf(systems);
		if (wait) return { ok: false, error: `waits: ${wait.kind}`, wait };
		const open = gate();
		if (open.block !== undefined) return { ok: false, error: open.block };
		fake.started.push(input);
		const id = `run-${fake.started.length}`;
		fake.going.set(id, systems);
		return { ok: true, id };
	}
}));
vi.mock('./healer.js', () => ({
	activeHealing: () =>
		fake.healing === undefined ? null : { runId: 'r', testId: 't', title: fake.healing },
	// As healer.ts does: nothing runs while the healer works.
	runGate: (): ReviewGate =>
		fake.healing === undefined
			? fake.block
				? { block: fake.block }
				: { skip: [], skipped: [] }
			: { block: `The healer is working on "${fake.healing}". Wait or stop it first.` }
}));
vi.mock('./workflow.js', () => ({
	workflowWaitingSince: () => fake.workflowSince
}));
vi.mock('./healing-run.js', () => ({
	planningBlock: () => (fake.planning ? 'The planner is working.' : undefined)
}));
vi.mock('./systems.js', () => ({
	systemTitle: (id: string) => (id === 'sap' ? 'SAP test system' : id),
	landscapes: () => [
		{ id: 'qa', title: 'Quality', protected: false, systems: ['sap'] },
		{ id: 'preprod', title: 'Pre-production', protected: true, systems: ['sap'] }
	]
}));
vi.mock('./auth/access.js', () => ({
	currentUser: () => fake.me,
	isAdmin: () => fake.me !== undefined && fake.admins.has(fake.me.id)
}));
vi.mock('./auth/later.js', () => ({
	adminStill: (userId: string | undefined) =>
		Promise.resolve(process.env.TEST_APP_AUTH !== 'passkey' || fake.admins.has(userId ?? '')),
	personStill: (userId: string | undefined) =>
		Promise.resolve(process.env.TEST_APP_AUTH !== 'passkey' || fake.people.has(userId ?? '')),
	recordFor: (who: { id: string; name: string } | null, what: unknown) => {
		fake.noted.push({ who: who?.name ?? null, what });
		return Promise.resolve();
	}
}));

type Queue = typeof import('./run-queue.js');

/** Nothing unread: every test may run. */
const free = (): ReviewGate => ({ skip: [], skipped: [] });

/** The id of a start that waits in the queue; it fails the test when the start did not wait. */
function queuedId(result: Awaited<ReturnType<Queue['requestRun']>>): string {
	if (!result.ok || !('queued' in result)) throw new Error(`Not queued: ${JSON.stringify(result)}`);
	return result.queued;
}
let queue: Queue;

beforeEach(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'run-queue-')));
	vi.resetModules();
	fake.going.clear();
	fake.max = 1;
	fake.started.length = 0;
	fake.ended.length = 0;
	fake.healing = undefined;
	fake.planning = false;
	fake.block = undefined;
	fake.me = undefined;
	fake.admins.clear();
	fake.people.clear();
	fake.noted.length = 0;
	fake.onStart = undefined;
	fake.systemsThrow = undefined;
	fake.workflowSince = undefined;
	queue = await import('./run-queue.js');
});

afterEach(() => {
	vi.unstubAllEnvs();
});

/** A run ends: the runner tells its listeners, and the queue takes its turn. */
async function end(id: string) {
	fake.going.delete(id);
	for (const listener of fake.ended) listener(id);
	await queue.advanceQueue();
}

const places = () =>
	queue.queuedRuns().map((q) => ({ place: q.place, files: q.files, waits: q.waits }));

describe('a start', () => {
	test('starts now when nothing stands in its way', async () => {
		expect(await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {})).toEqual({
			ok: true,
			id: 'run-1'
		});
		expect(queue.queuedRuns()).toEqual([]);
	});

	test('a second start waits, then runs when the first has ended; both are runs', async () => {
		const first = await queue.requestRun({ files: ['fiori/a.spec.ts'] }, { by: 'Ada' });
		const second = await queue.requestRun({ files: ['fiori/b.spec.ts'] }, { by: 'Grace' });
		expect(first).toEqual({ ok: true, id: 'run-1' });
		expect(second).toMatchObject({ ok: true, place: 1 });
		expect(queue.queuedRuns()).toMatchObject([
			{
				place: 1,
				by: 'Grace',
				files: ['fiori/b.spec.ts'],
				waits: { kind: 'system', system: 'SAP test system', run: 'run-1' }
			}
		]);

		await end('run-1');
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['fiori/b.spec.ts']
		]);
		expect([...fake.going.keys()]).toEqual(['run-2']);
		expect(queue.queuedRuns()).toEqual([]);
	});

	test('waits while the healer or the planner works, and says which', async () => {
		fake.healing = 'creates an order';
		expect(await queue.requestRun({ files: ['_demo'] }, {})).toMatchObject({ place: 1 });
		expect(places()).toEqual([
			{ place: 1, files: ['_demo'], waits: { kind: 'healer', title: 'creates an order' } }
		]);
		fake.healing = undefined;
		fake.planning = true;
		await queue.advanceQueue();
		expect(places()[0]?.waits).toEqual({ kind: 'assistant' });
		expect(fake.started).toEqual([]);

		fake.planning = false;
		await queue.advanceQueue();
		expect(fake.started).toEqual([{ files: ['_demo'], headed: false }]);
	});

	test('what refuses a start whenever it runs is said at once when it could start', async () => {
		fake.block = 'Code nobody has read holds up every run.';
		expect(await queue.requestRun({}, {})).toEqual({
			ok: false,
			error: 'Code nobody has read holds up every run.'
		});
		expect(queue.queuedRuns()).toEqual([]);
	});

	test('a run of only destructive tests on a protected landscape is refused at once, not queued', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		expect(await queue.requestRun({ files: ['fiori/close.spec.ts'], target: 'pre' }, {})).toEqual({
			ok: false,
			error: 'Every test of this run is tagged @destructive.'
		});
		expect(queue.queuedRuns()).toEqual([]);
	});

	test('a start that is refused at its turn waits no more, and says why', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		fake.block = 'Code nobody has read holds up every run.';
		await end('run-1');
		expect(queue.queuedRuns()).toMatchObject([
			{ files: ['fiori/b.spec.ts'], problem: 'Code nobody has read holds up every run.' }
		]);
		expect(queue.queuedRuns()[0]?.place).toBeUndefined();
		// It is not tried again.
		fake.block = undefined;
		await queue.advanceQueue();
		expect(fake.started).toHaveLength(1);
	});

	test('more than QUEUE_MAX waiting starts are refused', async () => {
		fake.healing = 'a test';
		for (let i = 0; i < queue.QUEUE_MAX; i += 1)
			// oxlint-disable-next-line no-await-in-loop -- one after another, as people press "Run"
			expect(await queue.requestRun({ files: [`_demo/${i}`] }, {})).toMatchObject({ ok: true });
		expect(await queue.requestRun({ files: ['_demo/more'] }, {})).toEqual({
			ok: false,
			error: `${queue.QUEUE_MAX} runs wait in the queue already. Start this one when fewer wait.`
		});
	});
});

describe('the healer or the planner starts while a start reads the settings', () => {
	test('a queued run waits for it instead of being refused', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		fake.onStart = () => {
			fake.healing = 'creates an order';
		};
		await end('run-1');
		fake.onStart = undefined;
		expect(places()).toEqual([
			{
				place: 1,
				files: ['fiori/b.spec.ts'],
				waits: { kind: 'healer', title: 'creates an order' }
			}
		]);
		fake.healing = undefined;
		await queue.advanceQueue();
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['fiori/b.spec.ts']
		]);
	});

	test('a start a person makes waits in the queue', async () => {
		fake.onStart = () => {
			fake.healing = 'creates an order';
		};
		expect(await queue.requestRun({ files: ['_demo'] }, {})).toMatchObject({
			ok: true,
			place: 1
		});
		expect(fake.started).toEqual([]);
	});
});

describe('the order', () => {
	test('a workflow start that waited longer goes first; runs queued before it do not wait', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		fake.workflowSince = new Date(Date.now() + 1).toISOString();
		await new Promise((done) => {
			setTimeout(done, 5);
		});
		// A start made now waits for the workflow, though no system of its is in use.
		fake.max = 3;
		expect(await queue.requestRun({ files: ['ariba/c.spec.ts'] }, {})).toMatchObject({
			place: 2
		});
		expect(places().map((q) => q.waits)).toEqual([
			{ kind: 'system', system: 'SAP test system', run: 'run-1' },
			{ kind: 'workflow' }
		]);
		await end('run-1');
		// The SAP run waited longer than the workflow, so it starts; the Ariba run holds back.
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['fiori/b.spec.ts']
		]);
		// The workflow's session has started: the run goes on.
		fake.workflowSince = undefined;
		await queue.advanceQueue();
		expect(fake.started.map((input) => input.files).at(-1)).toEqual(['ariba/c.spec.ts']);
	});

	test('first come, first started; a run on another system does not wait for one on SAP', async () => {
		fake.max = 2;
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['webgui/b.spec.ts'] }, {});
		// It clashes with no start that waits and finds a free place: it passes the SAP run.
		expect(await queue.requestRun({ files: ['ariba/c.spec.ts'] }, {})).toEqual({
			ok: true,
			id: 'run-2'
		});
		expect(places()).toEqual([
			{
				place: 1,
				files: ['webgui/b.spec.ts'],
				waits: { kind: 'system', system: 'SAP test system', run: 'run-1' }
			}
		]);
	});

	test('a run of every test is not passed over by later runs on its systems', async () => {
		fake.max = 3;
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		const all = await queue.requestRun({}, {});
		expect(all).toMatchObject({ place: 1 });
		// Ariba is free, but the run of every test waits for it as well and came first.
		expect(await queue.requestRun({ files: ['ariba/b.spec.ts'] }, {})).toMatchObject({
			place: 2
		});
		expect(places().map((q) => q.waits)).toEqual([
			{ kind: 'system', system: 'SAP test system', run: 'run-1' },
			{ kind: 'turn' }
		]);
		await end('run-1');
		expect(fake.started.map((input) => input.files)).toEqual([['fiori/a.spec.ts'], []]);
		expect(places()).toMatchObject([{ place: 1, files: ['ariba/b.spec.ts'] }]);
	});

	test('a free place: every start that waits for nothing starts', async () => {
		fake.max = 1;
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['ariba/b.spec.ts'] }, {});
		await queue.requestRun({ files: ['_demo'] }, {});
		expect(places().map((q) => q.waits)).toEqual([
			{ kind: 'full', runs: 1 },
			{ kind: 'full', runs: 1 }
		]);
		fake.max = 3;
		await end('run-1');
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['ariba/b.spec.ts'],
			['_demo']
		]);
	});

	test('a run that must start now does not pass starts that wait on its system', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		expect(await queue.startNow({ files: ['webgui/c.spec.ts'] }, free)).toEqual({
			ok: false,
			error:
				'Runs on the same system wait in the queue. Start this one when they have run, or take them out of the queue on the Results page.'
		});
		fake.max = 2;
		expect(await queue.startNow({ files: ['ariba/c.spec.ts'] }, free)).toEqual({
			ok: true,
			id: 'run-2'
		});
	});
});

describe('taking a run out', () => {
	test('a queued run can be taken out before it starts, and then never starts', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		const waiting = await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		expect(queue.cancelQueued(queuedId(waiting))).toEqual({ ok: true });
		expect(queue.cancelQueued(queuedId(waiting))).toEqual({
			ok: false,
			error: 'This run is no longer in the queue.'
		});
		await end('run-1');
		expect(fake.started).toHaveLength(1);
	});

	test('taken out while its turn reads the settings: it does not start', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		const waiting = await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		fake.onStart = () => {
			queue.cancelQueued(queuedId(waiting));
		};
		await end('run-1');
		expect(fake.started).toHaveLength(1);
		expect(queue.queuedRuns()).toEqual([]);
	});

	test('with sign-in on, only the person who started it or an admin', async () => {
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		fake.people.add('ada');
		fake.me = { id: 'ada', name: 'Ada' };
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, { by: 'Ada', userId: 'ada' });
		const waiting = await queue.requestRun(
			{ files: ['fiori/b.spec.ts'] },
			{ by: 'Ada', userId: 'ada' }
		);

		fake.me = { id: 'grace', name: 'Grace' };
		expect(queue.queuedRuns()[0]?.mayCancel).toBe(false);
		expect(queue.cancelQueued(queuedId(waiting))).toEqual({
			ok: false,
			error: 'Only the person who started this run, or an admin, can take it out of the queue.'
		});
		fake.admins.add('grace');
		expect(queue.queuedRuns()[0]?.mayCancel).toBe(true);
		fake.me = { id: 'ada', name: 'Ada' };
		expect(queue.cancelQueued(queuedId(waiting))).toEqual({ ok: true });
	});
});

describe('with sign-in on, one person', () => {
	test('has at most PERSON_MAX runs waiting; others still have room', async () => {
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		fake.healing = 'a test';
		const ada = { by: 'Ada', userId: 'ada' };
		for (let i = 0; i < queue.PERSON_MAX; i += 1) {
			// oxlint-disable-next-line no-await-in-loop -- one after another, as a person presses "Run"
			const result = await queue.requestRun({ files: [`_demo/${i}`] }, ada);
			expect(result).toMatchObject({ ok: true });
		}
		expect(await queue.requestRun({ files: ['_demo/more'] }, { by: 'Ada', userId: 'ada' })).toEqual(
			{
				ok: false,
				error: `You have ${queue.PERSON_MAX} runs waiting in the queue already. Start this one when one of them has run, or take one out.`
			}
		);
		expect(
			await queue.requestRun({ files: ['_demo/grace'] }, { by: 'Grace', userId: 'grace' })
		).toMatchObject({ ok: true, place: queue.PERSON_MAX + 1 });
	});
});

describe('at its turn, with sign-in on', () => {
	beforeEach(() => {
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
	});

	test('it starts for a person who can still sign in, and the activity log says so', async () => {
		fake.people.add('ada');
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, { by: 'Ada', userId: 'ada' });
		await queue.requestRun(
			{ files: ['fiori/b.spec.ts'], headed: true },
			{ by: 'Ada', userId: 'ada' }
		);
		await end('run-1');
		// A browser window opens on the server nobody sees: not with sign-in on.
		expect(fake.started[1]).toEqual({ files: ['fiori/b.spec.ts'], headed: false });
		expect(fake.noted).toEqual([{ who: 'Ada', what: { key: 'runQueueStarted', id: 'run-2' } }]);
	});

	test('not for a person who can no longer sign in', async () => {
		fake.people.add('ada');
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, { by: 'Ada', userId: 'ada' });
		const waiting = await queue.requestRun(
			{ files: ['fiori/b.spec.ts'] },
			{ by: 'Ada', userId: 'ada' }
		);
		fake.people.delete('ada');
		await end('run-1');
		expect(fake.started).toHaveLength(1);
		expect(queue.queuedRuns()).toMatchObject([
			{
				problem: 'The person who started this run can no longer sign in, so it did not start.'
			}
		]);
		expect(fake.noted).toMatchObject([
			{
				who: 'Ada',
				what: {
					key: 'runQueueRefused',
					id: queuedId(waiting)
				}
			}
		]);
	});

	test('on its landscape; on a protected one only for a person who is still an admin', async () => {
		fake.people.add('ada');
		fake.admins.add('ada');
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, { by: 'Ada', userId: 'ada' });
		await queue.requestRun(
			{ files: ['fiori/b.spec.ts'], target: 'qa' },
			{ by: 'Ada', userId: 'ada' }
		);
		await queue.requestRun(
			{ files: ['fiori/c.spec.ts'], target: 'preprod' },
			{ by: 'Ada', userId: 'ada' }
		);
		expect(queue.queuedRuns().map((q) => q.target)).toEqual(['qa', 'preprod']);
		await end('run-1');
		expect(fake.started[1]).toEqual({ files: ['fiori/b.spec.ts'], target: 'qa', headed: false });
		fake.admins.delete('ada');
		await end('run-2');
		expect(fake.started).toHaveLength(2);
		expect(queue.queuedRuns()).toMatchObject([
			{ target: 'preprod', problem: 'Only an admin can start a run on a protected target.' }
		]);
	});

	test('a start that runs failed tests again keeps the run it repeats while it waits', async () => {
		fake.people.add('ada');
		const ada = { by: 'Ada', userId: 'ada' };
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, ada);
		await queue.requestRun({ files: ['fiori/b.spec.ts:4'], repeats: '20260101-000001-abcd' }, ada);
		expect(queue.queuedRuns()).toMatchObject([{ repeats: '20260101-000001-abcd' }]);
		await end('run-1');
		expect(fake.started[1]).toEqual({
			files: ['fiori/b.spec.ts:4'],
			repeats: '20260101-000001-abcd',
			headed: false
		});
	});

	test('a start of a test set keeps the set while it waits', async () => {
		fake.people.add('ada');
		const ada = { by: 'Ada', userId: 'ada' };
		const testSet = { id: 'smoke', name: 'Smoke' };
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, ada);
		await queue.requestRun({ files: ['fiori/b.spec.ts'], testSet }, ada);
		expect(queue.queuedRuns()).toMatchObject([{ testSet }]);
		await end('run-1');
		expect(fake.started[1]).toEqual({ files: ['fiori/b.spec.ts'], testSet, headed: false });
	});

	test('not for a start that was queued while sign-in was off', async () => {
		vi.stubEnv('TEST_APP_AUTH', 'off');
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		await end('run-1');
		expect(queue.queuedRuns()).toMatchObject([
			{
				problem: 'This run was queued while sign-in was off, and now sign-in is on. Start it again.'
			}
		]);
	});
});

describe('a turn that fails', () => {
	test('does not stop the turns after it', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		fake.going.delete('run-1');
		fake.onStart = () => {
			throw new Error('the database is locked');
		};
		await queue.advanceQueue();
		fake.onStart = undefined;
		expect(logged).not.toHaveBeenCalled();
		// The start that threw does not wait on: the reason is kept for the person.
		expect(queue.queuedRuns()).toMatchObject([{ problem: 'the database is locked' }]);
		await queue.requestRun({ files: ['fiori/c.spec.ts'] }, {});
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['fiori/c.spec.ts']
		]);
		logged.mockRestore();
	});

	test('a turn that throws as a whole is logged, and the next turn still comes', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		fake.going.delete('run-1');
		fake.systemsThrow = 'systems.json cannot be read';
		await queue.advanceQueue();
		expect(logged).toHaveBeenCalledWith(
			'The run queue could not take its turn:',
			expect.objectContaining({ message: 'systems.json cannot be read' })
		);
		fake.systemsThrow = undefined;
		await queue.advanceQueue();
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['fiori/b.spec.ts']
		]);
		logged.mockRestore();
	});
});

describe('after a restart', () => {
	test('the queue is kept in the database and goes on', async () => {
		await queue.requestRun({ files: ['fiori/a.spec.ts'] }, {});
		await queue.requestRun({ files: ['fiori/b.spec.ts'] }, {});
		// The app starts again: no run is going, nothing of the earlier process is kept, and the
		// module is loaded anew.
		fake.going.clear();
		fake.ended.length = 0;
		forgetProcessState();
		vi.resetModules();
		queue = await import('./run-queue.js');
		expect(places()).toEqual([{ place: 1, files: ['fiori/b.spec.ts'], waits: { kind: 'next' } }]);
		await queue.advanceQueue();
		expect(fake.started.map((input) => input.files)).toEqual([
			['fiori/a.spec.ts'],
			['fiori/b.spec.ts']
		]);
	});
});

describe('when the dev server evaluates the module again', () => {
	test('it listens for ended runs once, in place of the earlier evaluation', async () => {
		expect(fake.ended).toHaveLength(1);
		vi.resetModules();
		queue = await import('./run-queue.js');
		expect(fake.ended).toHaveLength(1);
	});
});
