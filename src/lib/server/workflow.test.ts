import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { must } from '../../test/must.js';
import type { PlannerState } from '#lib/shared/types.js';
import type { GeneratingInput, PlanningInput } from './planner.js';

// The planner is a stand-in: its sessions and the plans of sap-tests/specs are what the tests put
// here. The workflow's own record is real, in a database of its own per test.
const planner = vi.hoisted(() => ({
	sessions: new Map<string, Partial<PlannerState>>(),
	plans: new Map<string, string>(),
	started: [] as PlanningInput[],
	/** What the generator was started on. */
	generating: [] as GeneratingInput[],
	/** The runs by id, with their status. */
	runs: new Map<string, string>(),
	/** The ids of the tests that failed in a run. */
	failing: new Map<string, string[]>(),
	/** The ids of the admins, with sign-in on. */
	admins: new Set<string>(),
	/** The values files the systems name as their own. */
	ownData: new Map<string, string>(),
	/** What the queue noted in the activity log. */
	noted: [] as { who: string | null; what: unknown }[],
	/** The runs that passed with their test skipped. */
	skipped: new Set<string>(),
	stopped: [] as string[],
	refuse: undefined as string | undefined,
	/** What starting the planner throws. */
	throws: undefined as string | undefined,
	/** Whether an AI session, the healer or a run is going, which a start waits for. */
	busy: false,
	/** Why the planner or the generator cannot start at all (switched off, say). */
	problem: undefined as string | undefined,
	/** Runs while the planner starts, after the workflow was checked. */
	onStart: undefined as (() => unknown) | undefined
}));

vi.mock('./planner.js', () => ({
	startPlanning: (input: PlanningInput) => {
		if (planner.throws) return Promise.reject(new Error(planner.throws));
		if (planner.refuse) return Promise.resolve({ ok: false, error: planner.refuse });
		planner.started.push(input);
		planner.onStart?.();
		const id = `session-${planner.started.length}`;
		planner.sessions.set(id, {
			status: 'running',
			...(input.plan ? { plan: `sap-tests/specs/${input.plan}`, from: input.plan } : {})
		});
		return Promise.resolve({ ok: true, id, flow: input.flow });
	},
	startGenerating: (input: GeneratingInput) => {
		if (planner.refuse) return Promise.resolve({ ok: false, error: planner.refuse });
		planner.generating.push(input);
		planner.onStart?.();
		const id = `write-${planner.generating.length}`;
		planner.sessions.set(id, { status: 'running', kind: 'write', tests: [] });
		return Promise.resolve({ ok: true, id, flow: input.plan });
	},
	sessionsWait: () => planner.busy,
	plannerProblem: () => planner.problem,
	generatorProblem: () => planner.problem,
	planningState: (id: string) => planner.sessions.get(id) ?? null,
	generatedTests: (id: string) =>
		(planner.sessions.get(id)?.tests ?? []).map((file) => ({ file, code: 'code', unread: true })),
	planToRead: (name: string) => {
		const text = planner.plans.get(name);
		return text === undefined ? null : { text, hash: `hash of ${text}`, imported: false };
	},
	stopPlanning: (id: string) => {
		planner.stopped.push(id);
		return true;
	}
}));
vi.mock('./auth/later.js', () => ({
	adminStill: (userId: string | undefined) =>
		Promise.resolve(process.env.TEST_APP_AUTH !== 'passkey' || planner.admins.has(userId ?? '')),
	recordFor: (who: { id: string; name: string } | null, what: unknown) => {
		planner.noted.push({ who: who?.name ?? null, what });
		return Promise.resolve();
	}
}));
vi.mock('./systems.js', () => ({
	testDataOfSystem: (id: string | undefined) => planner.ownData.get(id ?? '')
}));
vi.mock('./runs-store.js', () => ({
	readRunState: (id: string) => {
		const status = planner.runs.get(id);
		const failing = planner.failing.get(id) ?? [];
		// A run that passed ran one test, unless the test was skipped in it.
		const tests =
			status === 'passed' && !planner.skipped.has(id)
				? [{ testId: 'p', title: 'test', file: 'fiori/a.spec.ts', status: 'passed' }]
				: failing.map((testId) => ({
						testId,
						title: `test ${testId}`,
						file: `fiori/${testId}.spec.ts`,
						status: 'failed'
					}));
		return status === undefined ? null : { status, tests };
	}
}));
vi.mock('./env-file.js', () => ({
	readTestEnv: () => Promise.resolve({}),
	runSettings: () => Promise.resolve({ env: {}, secrets: ['Secret-123'], logins: [] })
}));

type Workflows = typeof import('./workflow.js');
let workflows: Workflows;

beforeEach(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'workflow-')));
	vi.resetModules();
	planner.sessions.clear();
	planner.plans.clear();
	planner.started.length = 0;
	planner.generating.length = 0;
	planner.runs.clear();
	planner.failing.clear();
	planner.admins.clear();
	planner.ownData.clear();
	planner.noted.length = 0;
	planner.skipped.clear();
	planner.stopped.length = 0;
	planner.refuse = undefined;
	planner.throws = undefined;
	planner.busy = false;
	planner.problem = undefined;
	planner.onStart = undefined;
	workflows = await import('./workflow.js');
});

const CART = 'https://example.org/cart';
const PLAN = 'shopping-cart.plan.md';

type Outcome = Awaited<ReturnType<Workflows['startWorkflow']>>;
/** The id of a workflow that started. */
const idOf = (result: Outcome) => must(result.ok ? result.id : undefined);
/** What a refusal said. */
const errorOf = (result: Outcome) => must(result.ok ? undefined : result.error);

/** A workflow from an address, started; returns its id. */
async function started(goal = '') {
	return idOf(await workflows.startWorkflow({ source: 'address', address: CART, goal }, 'Ada'));
}
/** The planner of the latest session ends, having saved `text` as the plan. */
function planned(text: string, name = PLAN) {
	const id = `session-${planner.started.length}`;
	planner.plans.set(name, text);
	planner.sessions.set(id, {
		...planner.sessions.get(id),
		status: 'finished',
		plan: `sap-tests/specs/${name}`,
		saved: true
	});
}
const now = (id: string) => must(workflows.workflow(id));

describe('starting a workflow', () => {
	test('from an address alone, the planner is asked to propose scenarios', async () => {
		const id = await started();
		expect(planner.started).toHaveLength(1);
		expect(planner.started[0]).toHaveProperty('address', CART);
		expect(planner.started[0]?.flow).toMatch(/^Nobody described a business process/);
		expect(now(id)).toMatchObject({
			source: 'address',
			address: CART,
			goal: '',
			step: 'planning',
			session: 'session-1',
			createdBy: 'Ada',
			rounds: [{ session: 'session-1', by: 'Ada' }]
		});
		expect(workflows.listWorkflows().map((one) => one.id)).toEqual([id]);
	});

	test('from an address with what to test, the planner plans that', async () => {
		await started('Check out with a voucher');
		expect(planner.started[0]).toEqual({ address: CART, flow: 'Check out with a voucher' });
	});

	test('needs an address, or a description, as its source says', async () => {
		expect(await workflows.startWorkflow({ source: 'address', system: 'sap', goal: 'x' })).toEqual({
			ok: false,
			error: 'Give the address of the application.'
		});
		expect(
			await workflows.startWorkflow({ source: 'description', address: CART, goal: ' ' })
		).toEqual({ ok: false, error: 'Describe the business process to test.' });
		expect(planner.started).toEqual([]);
		expect(workflows.listWorkflows()).toEqual([]);
	});

	test('is not kept when the planner does not start', async () => {
		planner.refuse = 'The planner is off.';
		expect(
			await workflows.startWorkflow({ source: 'description', system: 'sap', goal: 'Post it' })
		).toEqual({ ok: false, error: 'The planner is off.' });
		expect(workflows.listWorkflows()).toEqual([]);
	});

	test('from a plan, the planner completes the plan the person read', async () => {
		const plan = 'octane-1001-create-order.plan.md';
		planner.plans.set(plan, 'steps');
		const result = await workflows.startWorkflow({
			source: 'plan',
			system: 'sap',
			goal: '',
			plan,
			hash: 'hash of steps'
		});
		expect(planner.started).toEqual([{ system: 'sap', flow: '', plan, hash: 'hash of steps' }]);
		// The source is what the plan's name says, and the plan is known from the start.
		expect(now(idOf(result))).toMatchObject({
			source: 'octane',
			system: 'sap',
			plan,
			step: 'planning'
		});
	});

	test('refuses an address that holds a password of the settings', async () => {
		expect(
			await workflows.startWorkflow({
				source: 'address',
				address: `${CART}/Secret-123`,
				goal: ''
			})
		).toEqual({
			ok: false,
			error: 'The address holds a password from the settings. Give the address without it.'
		});
		expect(planner.started).toEqual([]);
	});

	test('keeps what the person typed with passwords masked', async () => {
		const id = await started('Sign in as tester with Secret-123 and check out');
		expect(now(id).goal).toBe('Sign in as tester with *** and check out');
	});
});

describe('the plan of a workflow', () => {
	test('waits for a person once the planner has saved it', async () => {
		const id = await started();
		planned('the plan');
		expect(now(id)).toMatchObject({ step: 'review', plan: PLAN });
	});

	test('stays known after the app dropped the session', async () => {
		const id = await started();
		planned('the plan');
		expect(now(id).plan).toBe(PLAN);
		planner.sessions.clear();
		expect(now(id)).toMatchObject({ step: 'review', plan: PLAN });
	});

	test('is not kept under a name the planner has not saved yet', async () => {
		const id = await started();
		// The planner names its plan when the save is allowed, before the file is there.
		planner.sessions.set('session-1', { status: 'running', plan: `sap-tests/specs/${PLAN}` });
		expect(now(id).step).toBe('planning');
		// The save failed: the session ends without a plan, and none is left on the workflow.
		planner.sessions.set('session-1', { status: 'failed' });
		expect(now(id).plan).toBeUndefined();
	});

	test('is the one the planner saved last, when it started from the source again', async () => {
		const id = await started();
		planned('the plan');
		expect(now(id).plan).toBe(PLAN);
		// The plan is deleted; the planner starts from the source and saves under another name.
		planner.plans.delete(PLAN);
		expect(now(id).step).toBe('stopped');
		await workflows.planAgain(id, { note: '' });
		planned('the new plan', 'orders.plan.md');
		expect(now(id)).toMatchObject({ step: 'review', plan: 'orders.plan.md' });
		planner.sessions.clear();
		expect(now(id)).toMatchObject({ step: 'review', plan: 'orders.plan.md' });
	});

	test('is none when the planner failed before it saved', async () => {
		const id = await started();
		planner.sessions.set('session-1', { status: 'failed' });
		expect(now(id).step).toBe('stopped');
		expect(now(id).plan).toBeUndefined();
	});
});

describe('approving the plan', () => {
	test('takes the text the person read, and names them', async () => {
		const id = await started();
		planned('the plan');
		expect(errorOf(workflows.approvePlan(id, 'hash of another text', 'Ada'))).toMatch(
			/^The plan is not the text you read/
		);
		expect(now(id).step).toBe('review');
		expect(workflows.approvePlan(id, 'hash of the plan', 'Ada')).toEqual({ ok: true, id });
		expect(now(id)).toMatchObject({ step: 'approved', approved: { by: 'Ada', current: true } });
	});

	test('no longer counts for a plan that was changed after it', async () => {
		const id = await started();
		planned('the plan');
		workflows.approvePlan(id, 'hash of the plan');
		planner.plans.set(PLAN, 'the plan, corrected');
		expect(now(id)).toMatchObject({ step: 'approved', approved: { current: false } });
		// Approved again, as it is now.
		expect(workflows.approvePlan(id, 'hash of the plan, corrected')).toEqual({ ok: true, id });
		expect(now(id).approved).toMatchObject({ current: true });
	});

	test('is refused while the planner works, and without a plan', async () => {
		const id = await started();
		expect(errorOf(workflows.approvePlan(id, 'x'))).toMatch(
			/^The planner is working on this workflow/
		);
		planner.sessions.set('session-1', { status: 'stopped' });
		expect(workflows.approvePlan(id, 'x')).toEqual({
			ok: false,
			error: 'This workflow has no plan to approve.'
		});
		expect(workflows.approvePlan('000000000000', 'x')).toEqual({
			ok: false,
			error: 'There is no such workflow.'
		});
	});
});

describe('sending the plan back', () => {
	test('starts the planner from the plan as read, with what the person says', async () => {
		const id = await started();
		planned('the plan');
		expect(await workflows.planAgain(id, { note: ' ', hash: 'hash of the plan' })).toEqual({
			ok: false,
			error: 'Say what the planner should change.'
		});
		const result = await workflows.planAgain(
			id,
			{
				note: 'Scenario 2 ends with the order. The password is Secret-123',
				hash: 'hash of the plan'
			},
			'Ada'
		);
		expect(result).toEqual({ ok: true, id });
		expect(planner.started[1]).toEqual({
			address: CART,
			flow: 'Scenario 2 ends with the order. The password is Secret-123',
			plan: PLAN,
			hash: 'hash of the plan'
		});
		expect(now(id)).toMatchObject({
			step: 'planning',
			session: 'session-2',
			rounds: [
				{ session: 'session-1' },
				{
					session: 'session-2',
					by: 'Ada',
					note: 'Scenario 2 ends with the order. The password is ***'
				}
			]
		});
	});

	test('takes back an approval: the planner replaces the plan', async () => {
		const id = await started();
		planned('the plan');
		workflows.approvePlan(id, 'hash of the plan');
		await workflows.planAgain(id, { note: 'Add the return', hash: 'hash of the plan' });
		planned('the plan, with the return');
		expect(now(id).step).toBe('review');
		expect(now(id).approved).toBeUndefined();
	});

	test('leaves the workflow as it was when the planner does not start', async () => {
		const id = await started();
		planned('the plan');
		workflows.approvePlan(id, 'hash of the plan');
		planner.refuse = 'The plan is not as you read it.';
		expect(await workflows.planAgain(id, { note: 'Add the return', hash: 'old' })).toEqual({
			ok: false,
			error: 'The plan is not as you read it.'
		});
		expect(now(id)).toMatchObject({ step: 'approved', rounds: [{ session: 'session-1' }] });
	});

	test('without a plan, starts the planner on the source again', async () => {
		const id = await started();
		planner.sessions.set('session-1', { status: 'failed' });
		await workflows.planAgain(id, { note: '' });
		expect(planner.started[1]).toEqual(planner.started[0]);
		planner.sessions.set('session-2', { status: 'stopped' });
		await workflows.planAgain(id, { note: 'Start at the cart' });
		expect(planner.started[2]).toHaveProperty('address', CART);
		expect(planner.started[2]?.flow).toMatch(/^Nobody described[^]*\n\nStart at the cart$/);
	});
});

describe('cancelling a workflow', () => {
	test('stops a planner that was starting while it was cancelled', async () => {
		const id = await started();
		planned('the plan');
		planner.onStart = () => workflows.cancelWorkflow(id);
		expect(
			await workflows.planAgain(id, { note: 'Add the return', hash: 'hash of the plan' })
		).toEqual({ ok: false, error: 'This workflow was cancelled.' });
		expect(planner.stopped).toEqual(['session-2']);
		expect(now(id).rounds).toHaveLength(1);
	});

	test('stops its planner and ends every decision', async () => {
		const id = await started();
		expect(workflows.cancelWorkflow(id)).toEqual({ ok: true, id });
		expect(planner.stopped).toEqual(['session-1']);
		planned('the plan');
		expect(now(id).step).toBe('cancelled');
		const cancelled = { ok: false, error: 'This workflow was cancelled.' };
		expect(workflows.approvePlan(id, 'hash of the plan')).toEqual(cancelled);
		expect(await workflows.planAgain(id, { note: 'x', hash: 'hash of the plan' })).toEqual(
			cancelled
		);
		expect(workflows.cancelWorkflow(id)).toEqual(cancelled);
		expect(planner.started).toHaveLength(1);
	});

	test('leaves a planner alone that has ended', async () => {
		const id = await started();
		planned('the plan');
		workflows.cancelWorkflow(id);
		expect(planner.stopped).toEqual([]);
	});
});

/** A workflow whose plan is approved; returns its id. */
async function approved() {
	const id = await started();
	planned('the plan');
	workflows.approvePlan(id, 'hash of the plan', 'Ada');
	return id;
}
/** The generator of the latest session ends, having written `tests`, and a person did `review`. */
function wrote(
	tests: string[],
	review?: 'run' | 'kept' | 'discarded',
	status: PlannerState['status'] = 'finished'
) {
	planner.sessions.set(`write-${planner.generating.length}`, {
		status,
		kind: 'write',
		tests,
		...(review ? { review, reviewedBy: 'Grace' } : {})
	});
}
const TEST = 'sap-tests/tests/fiori/demokit/open-an-order.spec.ts';

/** A workflow whose tests were read and run, with the tests that failed in that run. */
async function ran(failing: string[]) {
	const id = await approved();
	await workflows.writeTests(id);
	wrote([TEST], 'run');
	workflows.noteRun(id, 'run-1');
	planner.runs.set('run-1', failing.length > 0 ? 'failed' : 'passed');
	planner.failing.set('run-1', failing);
	return id;
}

/** A values file that holds this. */
function valuesFile(content: unknown) {
	const file = join(mkdtempSync(join(tmpdir(), 'workflow-data-')), 'values.json');
	writeFileSync(file, JSON.stringify(content));
	return file;
}
/** The values file SAP_TEST_DATA names holds this. */
function values(content: unknown) {
	vi.stubEnv('SAP_TEST_DATA', valuesFile(content));
}

describe('the test data of an approved plan', () => {
	const NEEDS = 'A blocked customer (`customer-blocked`).';
	const needing = async () => {
		const id = await started();
		planned(NEEDS);
		workflows.approvePlan(id, `hash of ${NEEDS}`, 'Ada');
		return id;
	};
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	test('keeps the generator from starting while values are missing', async () => {
		vi.stubEnv('SAP_TEST_DATA', '');
		const id = await needing();
		expect(errorOf(await workflows.writeTests(id))).toMatch(/^The plan needs test data/);
		expect(planner.generating).toEqual([]);
		expect(now(id).step).toBe('approved');
		expect(await workflows.workflowTestData(id)).toMatchObject({
			file: 'none',
			ready: false,
			needs: [{ key: 'customer-blocked', known: true, values: 'unknown' }]
		});
	});

	test('lets the generator start once the values are there, and never tells them', async () => {
		const id = await needing();
		values({});
		expect(errorOf(await workflows.writeTests(id))).toMatch(/^The plan needs test data/);
		values({
			'customer-blocked': {
				customer: 'SECRET-CUSTOMER',
				salesOrganization: '1010',
				distributionChannel: '10',
				division: '00'
			}
		});
		const data = await workflows.workflowTestData(id);
		expect(data).toMatchObject({ file: 'ok', ready: true });
		expect(JSON.stringify(data)).not.toContain('SECRET-CUSTOMER');
		expect(await workflows.writeTests(id)).toEqual({ ok: true, id });
	});

	test('keeps the generator from starting while the catalog cannot be loaded, and says that', async () => {
		vi.doMock('./test-data.js', () => ({
			testDataChosen: () => ({ setting: undefined, own: false }),
			planTestData: () =>
				Promise.resolve({ file: 'none', catalog: 'broken', needs: [], ready: false })
		}));
		try {
			vi.resetModules();
			workflows = await import('./workflow.js');
			const id = await needing();
			expect(errorOf(await workflows.writeTests(id))).toMatch(
				/^The test data catalog .* cannot be loaded/
			);
			expect(planner.generating).toEqual([]);
			expect(now(id).step).toBe('approved');
		} finally {
			vi.doUnmock('./test-data.js');
		}
	});

	test('is checked before the start would wait in the queue', async () => {
		const id = await needing();
		values({});
		planner.busy = true;
		expect(errorOf(await workflows.writeTests(id))).toMatch(/^The plan needs test data/);
		expect(now(id).step).toBe('approved');
	});

	test('does not hold up recording, but the generator asked for while recording', async () => {
		const id = await needing();
		values({});
		expect(workflows.recordTests(id)).toEqual({ ok: true, id });
		expect(now(id).step).toBe('recording');
		expect(errorOf(await workflows.writeTests(id))).toMatch(/^The plan needs test data/);
		expect(now(id).step).toBe('recording');
	});

	test("is that of the workflow's system, where the system names a file of its own", async () => {
		const customer = {
			customer: 'C1',
			salesOrganization: '1010',
			distributionChannel: '10',
			division: '00'
		};
		// The file SAP_TEST_DATA names has the values; the system's own has none.
		values({ 'customer-blocked': customer });
		planner.ownData.set('sap', valuesFile({}));
		const plan = 'needs-data.plan.md';
		planner.plans.set(plan, NEEDS);
		const id = idOf(
			await workflows.startWorkflow({
				source: 'plan',
				system: 'sap',
				goal: '',
				plan,
				hash: `hash of ${NEEDS}`
			})
		);
		planned(NEEDS, plan);
		workflows.approvePlan(id, `hash of ${NEEDS}`, 'Ada');
		expect(now(id).step).toBe('approved');
		expect(await workflows.workflowTestData(id)).toMatchObject({
			file: 'ok',
			own: true,
			ready: false,
			needs: [{ key: 'customer-blocked', values: 'missing' }]
		});
		expect(errorOf(await workflows.writeTests(id))).toMatch(/^The plan needs test data/);
		planner.ownData.set('sap', valuesFile({ 'customer-blocked': customer }));
		expect(await workflows.writeTests(id)).toEqual({ ok: true, id });
	});

	test('does not hold up a plan that names no test data', async () => {
		const id = await approved();
		expect(await workflows.workflowTestData(id)).toEqual({ file: 'none', needs: [], ready: true });
	});
});

describe('the tests of an approved plan', () => {
	test('are written by the generator from the plan as it was approved', async () => {
		const id = await approved();
		expect(await workflows.writeTests(id, 'Ada')).toEqual({ ok: true, id });
		expect(planner.generating).toEqual([{ address: CART, plan: PLAN, hash: 'hash of the plan' }]);
		expect(now(id)).toMatchObject({
			step: 'writing',
			tests: { way: 'generator', session: 'write-1' }
		});
	});

	test('are not written from a plan that was changed after its approval, or not approved', async () => {
		const id = await started();
		planned('the plan');
		expect(errorOf(await workflows.writeTests(id))).toMatch(
			/^The plan of this workflow is not approved/
		);
		workflows.approvePlan(id, 'hash of the plan');
		planner.plans.set(PLAN, 'the plan, changed');
		expect(errorOf(await workflows.writeTests(id))).toMatch(
			/^The plan was changed after it was approved/
		);
		expect(planner.generating).toEqual([]);
		expect(now(id).step).toBe('approved');
	});

	test('wait to be read once the generator has finished, and end the workflow when run', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		wrote([TEST]);
		expect(now(id).step).toBe('reading');
		expect(workflows.testsToRead(id)).toEqual({ ok: true, session: 'write-1' });
		// Read and run, through the session's review; the workflow notes the run.
		wrote([TEST], 'run');
		workflows.noteRun(id, 'run-1');
		planner.runs.set('run-1', 'running');
		// While that run is going the workflow is not done, and takes no decision.
		expect(now(id)).toMatchObject({
			step: 'testing',
			finished: { by: 'Grace' },
			tests: { run: { id: 'run-1', status: 'running' } }
		});
		expect(errorOf(workflows.cancelWorkflow(id))).toMatch(
			/^The tests of this workflow are running/
		);
		planner.runs.set('run-1', 'failed');
		expect(now(id).tests?.run).toEqual({ id: 'run-1', status: 'failed' });
		// Done stays done after the app dropped the session, and takes no more decisions.
		planner.sessions.clear();
		expect(now(id).step).toBe('done');
		expect(workflows.testsToRead(id)).toHaveProperty('ok', false);
		expect(await workflows.planAgain(id, { note: 'x', hash: 'hash of the plan' })).toEqual({
			ok: false,
			error: 'This workflow is done.'
		});
	});

	test('wait for a repair where tests failed in the run, and are done when it passed', async () => {
		expect(now(await ran([])).step).toBe('done');
		const id = await ran(['a', 'b']);
		expect(now(id)).toMatchObject({
			step: 'repair',
			tests: {
				failed: [
					{ testId: 'a', at: { run: 'run-1', testId: 'a' }, settled: false },
					{ testId: 'b', at: { run: 'run-1', testId: 'b' }, settled: false }
				]
			}
		});
		// Nothing else is decided on it, and it is not cancelled: it is repaired or finished.
		expect(errorOf(await workflows.planAgain(id, { note: 'x', hash: 'hash of the plan' }))).toMatch(
			/^The tests of this workflow ran and failed/
		);
		expect(errorOf(workflows.cancelWorkflow(id))).toMatch(/^The tests of this workflow ran/);
	});

	test('are repaired one by one: a repair that passes settles its test', async () => {
		const id = await ran(['a', 'b']);
		expect(workflows.repairOf(id, 'a')).toEqual({ ok: true, run: 'run-1', testId: 'a' });
		expect(workflows.repairOf(id, 'c')).toHaveProperty('ok', false);
		// The repair of a is read and run: it fails again, under another id in that run.
		workflows.noteRepair(id, 'a', 'run-2');
		planner.runs.set('run-2', 'running');
		expect(now(id).tests?.failed?.[0]).toMatchObject({
			at: { run: 'run-1', testId: 'a' },
			repair: { run: 'run-2', status: 'running' },
			settled: false
		});
		planner.runs.set('run-2', 'failed');
		planner.failing.set('run-2', ['a2']);
		expect(workflows.repairOf(id, 'a')).toEqual({ ok: true, run: 'run-2', testId: 'a2' });
		// The next repair passes: a is settled, b still fails.
		workflows.noteRepair(id, 'a', 'run-3');
		planner.runs.set('run-3', 'passed');
		expect(now(id).tests?.failed?.[0]).toMatchObject({
			repair: { run: 'run-3', status: 'passed' },
			settled: true
		});
		expect(workflows.repairOf(id, 'a')).toHaveProperty('ok', false);
		expect(now(id).step).toBe('repair');
		workflows.noteRepair(id, 'b', 'run-4');
		planner.runs.set('run-4', 'passed');
		expect(now(id).step).toBe('done');
		expect(now(id).closed).toBeUndefined();
	});

	test('run again as they are, in the run they last failed in; a skipped test settles nothing', async () => {
		const id = await ran(['a']);
		expect(workflows.retryOf(id, 'a')).toEqual({
			ok: true,
			file: 'fiori/a.spec.ts',
			title: 'test a'
		});
		expect(workflows.retryOf(id, 'c')).toHaveProperty('ok', false);
		// It ran again and passed, but only because the test was skipped there.
		workflows.noteRepair(id, 'a', 'run-2');
		planner.runs.set('run-2', 'passed');
		planner.skipped.add('run-2');
		expect(now(id).tests?.failed?.[0]).toMatchObject({
			at: { run: 'run-1', testId: 'a' },
			repair: { run: 'run-2', status: 'passed' },
			settled: false
		});
		expect(now(id).step).toBe('repair');
		// A run that was stopped says nothing either: the test can run again.
		workflows.noteRepair(id, 'a', 'run-3');
		planner.runs.set('run-3', 'interrupted');
		expect(workflows.retryOf(id, 'a')).toHaveProperty('ok', true);
		workflows.noteRepair(id, 'a', 'run-4');
		planner.runs.set('run-4', 'passed');
		expect(now(id).step).toBe('done');
	});

	test('can be left failing: a person finishes the workflow as it is', async () => {
		const id = await ran(['a']);
		expect(workflows.closeWorkflow(id, 'Ada')).toEqual({ ok: true, id });
		expect(now(id)).toMatchObject({ step: 'done', closed: { by: 'Ada' } });
		expect(now(id).tests?.failed?.[0]?.settled).toBe(false);
		expect(errorOf(workflows.closeWorkflow(id))).toBe(
			'This test of the workflow does not wait for a repair.'
		);
		expect(workflows.repairOf(id, 'a')).toHaveProperty('ok', false);
	});

	test('stand as before a repair whose run the app no longer keeps', async () => {
		const id = await ran(['a']);
		workflows.noteRepair(id, 'a', 'run-gone');
		expect(now(id).tests?.failed?.[0]).toEqual({
			testId: 'a',
			title: 'test a',
			at: { run: 'run-1', testId: 'a' },
			settled: false
		});
	});

	test('stay through once they were: a repair whose run is no longer kept does not reopen them', async () => {
		const id = await ran(['a']);
		workflows.noteRepair(id, 'a', 'run-2');
		planner.runs.set('run-2', 'passed');
		expect(now(id).step).toBe('done');
		planner.runs.delete('run-2');
		expect(now(id).step).toBe('done');
		expect(now(id).closed).toBeUndefined();
		// The page says "repaired", not that a test failed and can be repaired.
		expect(now(id).tests?.failed).toMatchObject([{ testId: 'a', settled: true }]);
	});

	test('end the workflow when they are read and kept without a run', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		wrote([TEST], 'kept');
		expect(now(id)).toMatchObject({ step: 'done', finished: { by: 'Grace' } });
		expect(now(id).tests?.run).toBeUndefined();
	});

	test('are chosen again after they were discarded, or when the generator wrote none', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		wrote([TEST], 'discarded');
		expect(now(id)).toMatchObject({ step: 'approved', tests: { ended: 'discarded' } });
		await workflows.writeTests(id);
		expect(now(id)).toMatchObject({ step: 'writing', tests: { session: 'write-2' } });
		wrote([], undefined, 'failed');
		expect(now(id)).toMatchObject({ step: 'approved', tests: { ended: 'nothing' } });
	});

	test('hold the plan while the generator writes them', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		const writing = /^The generator is writing the tests of this workflow/;
		expect(errorOf(workflows.approvePlan(id, 'hash of the plan'))).toMatch(writing);
		expect(errorOf(await workflows.planAgain(id, { note: 'x', hash: 'hash of the plan' }))).toMatch(
			writing
		);
		expect(errorOf(await workflows.writeTests(id))).toMatch(writing);
	});

	test('are chosen again when the plan goes back to the planner', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		wrote([TEST], 'discarded');
		await workflows.planAgain(id, { note: 'Add the return', hash: 'hash of the plan' });
		planned('the plan, with the return');
		expect(now(id).step).toBe('review');
		workflows.approvePlan(id, 'hash of the plan, with the return');
		expect(now(id).step).toBe('approved');
		expect(now(id).tests).toBeUndefined();
	});

	test('can be recorded by the person, who then finishes the workflow', async () => {
		const id = await approved();
		expect(errorOf(workflows.finishRecording(id))).toBe(
			'The tests of this workflow are not being recorded.'
		);
		expect(workflows.recordTests(id)).toEqual({ ok: true, id });
		expect(now(id)).toMatchObject({ step: 'recording', tests: { way: 'record' } });
		expect(planner.generating).toEqual([]);
		expect(workflows.finishRecording(id, 'Ada')).toEqual({ ok: true, id });
		expect(now(id)).toMatchObject({ step: 'done', finished: { by: 'Ada' } });
	});

	test('can go to the generator after recording was chosen', async () => {
		const id = await approved();
		workflows.recordTests(id);
		expect(await workflows.writeTests(id)).toEqual({ ok: true, id });
		expect(now(id)).toMatchObject({ step: 'writing', tests: { way: 'generator' } });
	});

	test('stop with the workflow: a generator at work is stopped by a cancellation', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		workflows.cancelWorkflow(id);
		expect(planner.stopped).toEqual(['write-1']);
		expect(now(id).step).toBe('cancelled');
	});

	test('are not recorded for a plan that was changed after its approval', async () => {
		const id = await approved();
		planner.plans.set(PLAN, 'the plan, changed');
		expect(errorOf(workflows.recordTests(id))).toMatch(
			/^The plan was changed after it was approved/
		);
		planner.plans.set(PLAN, 'the plan');
		workflows.recordTests(id);
		planner.plans.set(PLAN, 'the plan, changed');
		expect(errorOf(workflows.finishRecording(id))).toMatch(
			/^The plan was changed after it was approved/
		);
		expect(now(id).step).toBe('recording');
	});

	test('keep the plan from going back to the planner while they wait to be read', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		wrote([TEST]);
		expect(
			errorOf(await workflows.planAgain(id, { note: 'Add the return', hash: 'hash of the plan' }))
		).toBe('Tests of this workflow wait to be read. Read or discard them first.');
		expect(now(id).step).toBe('reading');
	});

	test('keep a finished workflow finished: it is not cancelled any more', async () => {
		const id = await approved();
		await workflows.writeTests(id);
		wrote([TEST], 'kept');
		expect(errorOf(workflows.cancelWorkflow(id))).toBe('This workflow is done.');
		expect(now(id).step).toBe('done');
	});

	test('are not started for a workflow that was cancelled while the generator started', async () => {
		const id = await approved();
		planner.onStart = () => workflows.cancelWorkflow(id);
		expect(await workflows.writeTests(id)).toEqual({
			ok: false,
			error: 'This workflow was cancelled.'
		});
		expect(planner.stopped).toEqual(['write-1']);
		expect(now(id).tests).toBeUndefined();
	});
});

/** A workflow from an address of its own. */
const address = (n: number) => ({
	source: 'address' as const,
	address: `${CART}/${n}`,
	goal: ''
});

describe('the queue', () => {
	test('keeps a workflow that cannot start yet, and starts it when nothing else is going', async () => {
		planner.busy = true;
		const id = idOf(await workflows.startWorkflow(address(1), 'Ada'));
		expect(planner.started).toEqual([]);
		expect(now(id)).toMatchObject({
			step: 'queued',
			queued: { kind: 'plan', by: 'Ada', ahead: 0 }
		});
		// Still busy: its turn has not come.
		await workflows.advanceQueue();
		expect(planner.started).toEqual([]);
		planner.busy = false;
		await workflows.advanceQueue();
		expect(planner.started).toMatchObject([{ address: `${CART}/1` }]);
		expect(now(id)).toMatchObject({
			step: 'planning',
			rounds: [{ session: 'session-1', by: 'Ada' }]
		});
		expect(now(id).queued).toBeUndefined();
	});

	test('starts the workflows in the order they began to wait, one at a time', async () => {
		planner.busy = true;
		const first = idOf(await workflows.startWorkflow(address(1)));
		await wait(2);
		const second = idOf(await workflows.startWorkflow(address(2)));
		expect(now(second).queued?.ahead).toBe(1);
		planner.busy = false;
		// The planner that starts is the session the next one waits for.
		planner.onStart = () => (planner.busy = true);
		await workflows.advanceQueue();
		await workflows.advanceQueue();
		expect(planner.started).toMatchObject([{ address: `${CART}/1` }]);
		expect(now(first).step).toBe('planning');
		expect(now(second)).toMatchObject({ step: 'queued', queued: { ahead: 0 } });
		planner.busy = false;
		await workflows.advanceQueue();
		expect(planner.started).toHaveLength(2);
		expect(now(second).step).toBe('planning');
	});

	test('does not take a workflow whose planner could never start', async () => {
		planner.busy = true;
		planner.problem = 'The planner is off.';
		expect(errorOf(await workflows.startWorkflow(address(1)))).toBe('The planner is off.');
		expect(workflows.listWorkflows()).toEqual([]);
	});

	test('takes a plan that is sent back, with what the person said, and takes no decision meanwhile', async () => {
		const id = await started();
		planned('the plan');
		planner.busy = true;
		expect(
			await workflows.planAgain(
				id,
				{ note: 'Add the return, Secret-123', hash: 'hash of the plan' },
				'Ada'
			)
		).toEqual({ ok: true, id, queued: true });
		expect(planner.started).toHaveLength(1);
		expect(now(id)).toMatchObject({ step: 'queued', queued: { kind: 'again', ahead: 0 } });
		expect(errorOf(workflows.approvePlan(id, 'hash of the plan'))).toMatch(
			/^This workflow waits in the queue/
		);
		planner.busy = false;
		await workflows.advanceQueue();
		expect(planner.started[1]).toMatchObject({ plan: PLAN, hash: 'hash of the plan' });
		expect(planner.started[1]?.flow).not.toContain('Secret-123');
		expect(now(id)).toMatchObject({ step: 'planning', rounds: [{}, { by: 'Ada' }] });
	});

	test('takes the generator of an approved plan', async () => {
		const id = await approved();
		planner.busy = true;
		expect(await workflows.writeTests(id, 'Ada')).toEqual({
			ok: true,
			id,
			queued: true
		});
		expect(planner.generating).toEqual([]);
		expect(now(id)).toMatchObject({ step: 'queued', queued: { kind: 'write' } });
		planner.busy = false;
		await workflows.advanceQueue();
		expect(planner.generating).toEqual([{ address: CART, plan: PLAN, hash: 'hash of the plan' }]);
		expect(now(id)).toMatchObject({ step: 'writing', tests: { way: 'generator' } });
	});

	test('says on the workflow why a start did not happen when its turn came', async () => {
		const id = await approved();
		planner.busy = true;
		await workflows.writeTests(id);
		// The plan is changed while the generator waits.
		planner.plans.set(PLAN, 'the plan, changed');
		planner.busy = false;
		await workflows.advanceQueue();
		expect(planner.generating).toEqual([]);
		expect(now(id).step).toBe('approved');
		expect(now(id).problem).toMatch(/^The plan was changed after it was approved/);
		// The next start forgets it.
		planner.plans.set(PLAN, 'the plan');
		await workflows.writeTests(id);
		expect(now(id).problem).toBeUndefined();
	});

	test('keeps a start whose turn was taken by something else', async () => {
		planner.busy = true;
		const id = idOf(await workflows.startWorkflow(address(1)));
		planner.busy = false;
		// A run started in the moment between: the planner refuses.
		planner.refuse = 'A run of tests is going.';
		const taken = workflows.advanceQueue();
		planner.busy = true;
		await taken;
		expect(now(id)).toMatchObject({ step: 'queued' });
		expect(now(id).problem).toBeUndefined();
	});

	test('lets a person take a workflow out, or cancel it, before its turn', async () => {
		const id = await approved();
		planner.busy = true;
		await workflows.writeTests(id);
		expect(workflows.leaveQueue(id)).toEqual({ ok: true, id });
		expect(now(id).step).toBe('approved');
		expect(errorOf(workflows.leaveQueue(id))).toBe('This workflow does not wait in the queue.');
		await workflows.writeTests(id);
		workflows.cancelWorkflow(id);
		planner.busy = false;
		await workflows.advanceQueue();
		expect(planner.generating).toEqual([]);
		expect(now(id).step).toBe('cancelled');
	});

	test('does not try a start again that threw, and lets the next one have its turn', async () => {
		planner.busy = true;
		const first = idOf(await workflows.startWorkflow(address(1)));
		await wait(5);
		const second = idOf(await workflows.startWorkflow(address(2)));
		planner.busy = false;
		planner.throws = 'The credential store is locked.';
		await workflows.advanceQueue();
		expect(now(first).step).toBe('unstarted');
		expect(now(first).problem).toBe('The credential store is locked.');
		planner.throws = undefined;
		await workflows.advanceQueue();
		expect(now(second).step).toBe('planning');
		// Cancelling forgets why it did not start.
		workflows.cancelWorkflow(first);
		expect(now(first).problem).toBeUndefined();
	});

	test('does not make a start nobody signed in for once sign-in is on', async () => {
		planner.busy = true;
		const id = idOf(await workflows.startWorkflow(address(1)));
		planner.busy = false;
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		try {
			await workflows.advanceQueue();
		} finally {
			vi.unstubAllEnvs();
		}
		expect(planner.started).toEqual([]);
		expect(now(id).step).toBe('unstarted');
		expect(now(id).problem).toMatch(/^It was put in the queue while sign-in was off/);
	});

	test('starts only for a person who is still an admin, and notes the start for them', async () => {
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		try {
			planner.busy = true;
			const gone = idOf(await workflows.startWorkflow(address(1), 'Ada', 'user-ada'));
			await wait(5);
			const stays = idOf(await workflows.startWorkflow(address(2), 'Grace', 'user-grace'));
			planner.admins.add('user-grace');
			planner.busy = false;
			await workflows.advanceQueue();
			expect(planner.started).toEqual([]);
			expect(now(gone).problem).toMatch(/is no longer an admin of the app/);
			await workflows.advanceQueue();
			expect(now(stays).step).toBe('planning');
			// Both are noted for the person who asked: the start that was refused, and the one made.
			expect(planner.noted).toEqual([
				{ who: 'Ada', what: { key: 'workflowQueueRefused', id: gone } },
				{ who: 'Grace', what: { key: 'workflowQueueStarted', id: stays } }
			]);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	test('does not make a start that an earlier version queued without the person', async () => {
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		try {
			planner.busy = true;
			const id = idOf(await workflows.startWorkflow(address(1), 'Ada'));
			planner.busy = false;
			await workflows.advanceQueue();
			expect(planner.started).toEqual([]);
			expect(now(id).problem).toMatch(/by an earlier version of the app/);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	test('keeps the reason in English when the queue was started by a German request', async () => {
		const { withRequestLang } = await import('./request-lang.js');
		planner.busy = true;
		const id = idOf(await workflows.startWorkflow(address(1)));
		planner.busy = false;
		vi.stubEnv('TEST_APP_AUTH', 'passkey');
		try {
			await withRequestLang('de', () => workflows.advanceQueue());
		} finally {
			vi.unstubAllEnvs();
		}
		expect(now(id).problem).toMatch(/^It was put in the queue while sign-in was off/);
		expect(withRequestLang('de', () => now(id).problem)).toMatch(/^Er kam in die Warteschlange/);
	});

	test('says why a start did not happen in the language of the person reading it', async () => {
		const id = await approved();
		planner.busy = true;
		await workflows.writeTests(id);
		planner.busy = false;
		planner.refuse = 'This workflow was cancelled.';
		await workflows.advanceQueue();
		expect(now(id).problem).toBe('This workflow was cancelled.');
		const { withRequestLang } = await import('./request-lang.js');
		expect(withRequestLang('de', () => now(id).problem)).toBe('Dieser Workflow wurde abgebrochen.');
		// A reason from elsewhere stays as it was kept.
		planner.refuse = undefined;
		planner.busy = true;
		await workflows.writeTests(id);
		planner.busy = false;
		planner.refuse = 'No such file: a.spec.ts';
		await workflows.advanceQueue();
		expect(withRequestLang('de', () => now(id).problem)).toBe('No such file: a.spec.ts');
	});

	test('says that the planner has not started when a first start is taken out', async () => {
		planner.busy = true;
		const id = idOf(await workflows.startWorkflow(address(1)));
		expect(workflows.leaveQueue(id)).toEqual({ ok: true, id });
		expect(now(id).step).toBe('unstarted');
		planner.busy = false;
		await workflows.planAgain(id, { note: '' });
		expect(now(id).step).toBe('planning');
	});

	test('stops a planner that started for a workflow cancelled in that moment', async () => {
		planner.busy = true;
		const id = idOf(await workflows.startWorkflow(address(1)));
		planner.busy = false;
		planner.onStart = () => workflows.cancelWorkflow(id);
		await workflows.advanceQueue();
		expect(planner.stopped).toEqual(['session-1']);
		expect(now(id).step).toBe('cancelled');
	});
});

describe('the workflows that may wait for a person', () => {
	test('are every open one, and those whose tests ran; not a cancelled or recorded one', async () => {
		const reading = await started();
		const cancelled = await started();
		workflows.cancelWorkflow(cancelled);
		const recorded = await approved();
		workflows.recordTests(recorded);
		workflows.finishRecording(recorded);
		const failed = await ran(['a']);
		const ids = workflows.openWorkflows().map((one) => one.id);
		expect(ids).toContain(reading);
		expect(ids).toContain(failed);
		expect(ids).not.toContain(cancelled);
		expect(ids).not.toContain(recorded);
	});

	test('are not those whose tests are through: passed, repaired or finished as they are', async () => {
		// Every workflow here has the run run-1, so each is looked at while the run says its part:
		// what is through is noted on the workflow and holds when the run says something else.
		const passed = await ran([]);
		expect(now(passed).step).toBe('done');
		const repaired = await ran(['a']);
		workflows.noteRepair(repaired, 'a', 'run-2');
		planner.runs.set('run-2', 'passed');
		expect(now(repaired).step).toBe('done');
		const closed = await ran(['a']);
		workflows.closeWorkflow(closed);
		const waits = await ran(['a']);
		const ids = workflows.openWorkflows().map((one) => one.id);
		expect(ids).toContain(waits);
		for (const through of [passed, repaired, closed]) expect(ids).not.toContain(through);
		expect(now(passed).step).toBe('done');
	});

	test('are not those whose run the app no longer keeps, and are those whose tests still run', async () => {
		const gone = await ran(['a']);
		planner.runs.delete('run-1');
		expect(workflows.openWorkflows().map((one) => one.id)).toContain(gone);
		expect(workflows.openWorkflows().map((one) => one.id)).not.toContain(gone);
		const running = await ran([]);
		planner.runs.set('run-1', 'running');
		expect(workflows.openWorkflows().map((one) => one.id)).toContain(running);
		expect(workflows.openWorkflows().map((one) => one.id)).toContain(running);
	});
});
