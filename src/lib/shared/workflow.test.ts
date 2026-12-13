import { expect, test } from 'vitest';
import {
	sourceOfPlan,
	workflowStep,
	workflowTitle,
	workflowWait,
	type WorkflowFacts
} from './workflow.js';

const facts = (over: Partial<WorkflowFacts>): WorkflowFacts => ({
	cancelled: false,
	approved: false,
	session: { status: 'finished', completed: true },
	plan: true,
	...over
});

test('a plan is the source its import named it for', () => {
	expect(sourceOfPlan('octane-1001-create-order.plan.md')).toBe('octane');
	expect(sourceOfPlan('uft-post-goods-issue.plan.md')).toBe('uft');
	expect(sourceOfPlan('signavio-a1-order-to-cash.plan.md')).toBe('signavio');
	expect(sourceOfPlan('shopping-cart.plan.md')).toBe('plan');
	// Only at the start of the name.
	expect(sourceOfPlan('my-octane-notes.plan.md')).toBe('plan');
});

test('a workflow waits for a person once the planner has finished its plan', () => {
	expect(workflowStep(facts({ session: { status: 'running', completed: false } }))).toBe(
		'planning'
	);
	expect(workflowStep(facts({}))).toBe('review');
});

test('a planner that ended without a plan to read is not a plan to approve', () => {
	expect(workflowStep(facts({ session: { status: 'failed', completed: true } }))).toBe('stopped');
	expect(workflowStep(facts({ session: { status: 'stopped', completed: true } }))).toBe('stopped');
	// It started from a plan and did not save: the plan is there, but as it was.
	expect(workflowStep(facts({ session: { status: 'finished', completed: false } }))).toBe(
		'stopped'
	);
	expect(workflowStep(facts({ plan: false }))).toBe('stopped');
});

test('a session the app no longer keeps leaves the plan to read', () => {
	expect(workflowStep(facts({ session: null }))).toBe('review');
	expect(workflowStep(facts({ session: null, plan: false }))).toBe('stopped');
});

test('an approval and a cancellation stand whatever the planner did', () => {
	expect(workflowStep(facts({ approved: true, session: null }))).toBe('approved');
	expect(
		workflowStep(
			facts({ cancelled: true, approved: true, session: { status: 'running', completed: false } })
		)
	).toBe('cancelled');
});

test('a workflow is called by its plan, else by what to test, else by its address', () => {
	const base = { id: 'abc', goal: '' };
	expect(workflowTitle({ ...base, plan: 'cart.plan.md', goal: 'Check out' })).toBe('cart.plan.md');
	expect(workflowTitle({ ...base, goal: '\n Check out \nwith a voucher' })).toBe('Check out');
	expect(workflowTitle({ ...base, address: 'https://example.org' })).toBe('https://example.org');
	expect(workflowTitle(base)).toBe('abc');
});

const writes = (session: NonNullable<WorkflowFacts['tests']>['session']) =>
	facts({ approved: true, tests: { way: 'generator', session } });

test('an approved plan waits for the choice of how its tests are written', () => {
	expect(workflowStep(facts({ approved: true }))).toBe('approved');
	expect(workflowStep(facts({ approved: true, tests: { way: 'record', session: null } }))).toBe(
		'recording'
	);
});

test('the tests of the generator are written, then read, then done', () => {
	expect(workflowStep(writes({ status: 'running', tests: 0 }))).toBe('writing');
	expect(workflowStep(writes({ status: 'finished', tests: 2 }))).toBe('reading');
	// A generator that was stopped after it wrote a test leaves that test to read.
	expect(workflowStep(writes({ status: 'stopped', tests: 1 }))).toBe('reading');
	expect(workflowStep(writes({ status: 'finished', tests: 2, review: 'run' }))).toBe('done');
	expect(workflowStep(writes({ status: 'finished', tests: 2, review: 'kept' }))).toBe('done');
});

test('the way to the tests is chosen again when the generator left none', () => {
	expect(workflowStep(writes({ status: 'failed', tests: 0 }))).toBe('approved');
	expect(workflowStep(writes({ status: 'finished', tests: 2, review: 'discarded' }))).toBe(
		'approved'
	);
	expect(workflowStep(writes(null))).toBe('approved');
});

test('a workflow that is done stays done, and a cancelled one cancelled', () => {
	expect(
		workflowStep(
			facts({ approved: true, finished: true, tests: { way: 'generator', session: null } })
		)
	).toBe('done');
	expect(workflowStep(facts({ cancelled: true, finished: true }))).toBe('cancelled');
});

test('a workflow waits for a person where nothing goes on without one, and nowhere else', () => {
	expect(workflowWait({ step: 'review' })).toBe('plan');
	expect(workflowWait({ step: 'stopped' })).toBe('stopped');
	expect(workflowWait({ step: 'unstarted' })).toBe('unstarted');
	const approved = { at: '2026-01-01T00:00:00.000Z' };
	expect(workflowWait({ step: 'approved', approved: { ...approved, current: true } })).toBe(
		'choose'
	);
	expect(workflowWait({ step: 'approved', approved: { ...approved, current: false } })).toBe(
		'approveAgain'
	);
	expect(workflowWait({ step: 'reading' })).toBe('read');
	expect(workflowWait({ step: 'repair' })).toBe('repair');
	expect(workflowWait({ step: 'recording' })).toBe('record');
	expect(workflowWait({ step: 'recording', approved: { ...approved, current: false } })).toBe(
		'approveAgain'
	);
	// While an AI works, and after the end, nobody is waited for.
	for (const step of ['queued', 'planning', 'writing', 'testing', 'done', 'cancelled'] as const)
		expect(workflowWait({ step })).toBeNull();
});

test('a workflow whose planner or generator waits for its turn is queued, unless it ended', () => {
	expect(workflowStep(facts({ session: null, plan: false, queued: true }))).toBe('queued');
	expect(workflowStep(facts({ approved: true, queued: true }))).toBe('queued');
	expect(workflowStep(facts({ cancelled: true, queued: true }))).toBe('cancelled');
});

test('a workflow whose planner never started says so, and not that the planner stopped', () => {
	expect(workflowStep(facts({ session: null, plan: false, unstarted: true }))).toBe('unstarted');
	expect(workflowStep(facts({ session: null, plan: false }))).toBe('stopped');
	// A plan that is there is read, whoever wrote it.
	expect(workflowStep(facts({ session: null, plan: true, unstarted: true }))).toBe('review');
});

test('tests that still fail keep a finished workflow open for their repair', () => {
	expect(workflowStep(facts({ approved: true, finished: true }))).toBe('done');
	expect(workflowStep(facts({ approved: true, finished: true, failing: true }))).toBe('repair');
	expect(workflowStep(facts({ cancelled: true, finished: true, failing: true }))).toBe('cancelled');
});

test('a workflow whose tests are running is not done yet', () => {
	expect(workflowStep(facts({ approved: true, finished: true, testing: true }))).toBe('testing');
	expect(
		workflowStep(facts({ approved: true, finished: true, testing: true, failing: true }))
	).toBe('repair');
});
