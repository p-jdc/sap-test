import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { must } from '../../test/must.js';
import type { PlannerState } from '#lib/shared/types.js';
import type { PlanningInput } from './planner.js';

// The planner is a stand-in: its sessions and the plans of sap-tests/specs are what the tests put
// here. The workflow's own record is real, in a database of its own per test.
const planner = vi.hoisted(() => ({
	sessions: new Map<string, Partial<PlannerState>>(),
	plans: new Map<string, string>(),
	started: [] as PlanningInput[],
	stopped: [] as string[],
	refuse: undefined as string | undefined,
	/** Runs while the planner starts, after the workflow was checked. */
	onStart: undefined as (() => unknown) | undefined
}));

vi.mock('./planner.js', () => ({
	startPlanning: (input: PlanningInput) => {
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
	planningState: (id: string) => planner.sessions.get(id) ?? null,
	planToRead: (name: string) => {
		const text = planner.plans.get(name);
		return text === undefined ? null : { text, hash: `hash of ${text}`, imported: false };
	},
	stopPlanning: (id: string) => {
		planner.stopped.push(id);
		return true;
	}
}));
vi.mock('./env-file.js', () => ({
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
	planner.stopped.length = 0;
	planner.refuse = undefined;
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
