// A workflow takes one test case from its source to tests, step by step: the planner writes or
// completes a plan, a person reads and approves it, tests are written from it. The app starts each
// step; a person decides at each approval.

/**
 * Where a workflow's test case comes from. `address` and `description` start the planner without a
 * plan; the others start it from a plan of sap-tests/specs: one an import wrote (Octane, UFT), one
 * written from a Signavio process, or any other.
 */
export const WORKFLOW_SOURCES = [
	'address',
	'description',
	'octane',
	'uft',
	'signavio',
	'plan'
] as const;
export type WorkflowSource = (typeof WORKFLOW_SOURCES)[number];

/** The sources that are a plan of sap-tests/specs. */
export type PlanSource = Exclude<WorkflowSource, 'address' | 'description'>;

/** Which source a plan is, by the name its import gave it. */
export function sourceOfPlan(name: string): PlanSource {
	const prefix = /^(octane|uft|signavio)-/.exec(name)?.[1];
	return prefix === 'octane' || prefix === 'uft' || prefix === 'signavio' ? prefix : 'plan';
}

/**
 * Where a workflow stands:
 * - `planning`: the planner is at work.
 * - `review`: the planner has finished and its plan waits for a person.
 * - `unstarted`: the planner has not started: the workflow was taken out of the queue, or its
 *   turn came and the start was refused.
 * - `stopped`: the planner ended without a plan to read (it failed, was stopped, or did not save).
 * - `approved`: a person approved the plan; they choose how its tests are written.
 * - `writing`: the generator is writing the tests.
 * - `reading`: the generator has finished and its tests wait for a person to read them.
 * - `recording`: the person records the tests themselves.
 * - `testing`: the tests were read and their run is going.
 * - `repair`: the tests were read and run, and the run failed: the healer looks at a failed test
 *   when a person asks it to, they read its repair and run the test again, or they finish the
 *   workflow as it is.
 * - `done`: the tests are read and run or kept, or recorded.
 * - `cancelled`: a person ended the workflow.
 * - `queued`: the planner or the generator is to start for it, and waits until the AI session,
 *   the healer or the run that is going has ended.
 */
export type WorkflowStep =
	| 'queued'
	| 'planning'
	| 'review'
	| 'unstarted'
	| 'stopped'
	| 'approved'
	| 'writing'
	| 'reading'
	| 'recording'
	| 'testing'
	| 'repair'
	| 'done'
	| 'cancelled';

/** How the tests of an approved plan are written: by the generator, or recorded by a person. */
export type TestsWay = 'generator' | 'record';

/** What a person did with the tests of a generator session after reading them. */
type TestsReview = 'run' | 'kept' | 'discarded';

/** What decides the step: the workflow's own record, its planner session and its plan. */
export type WorkflowFacts = {
	cancelled: boolean;
	approved: boolean;
	/** The latest planner session, or null when the app no longer keeps it. */
	session: { status: 'running' | 'finished' | 'failed' | 'stopped'; completed: boolean } | null;
	/** Whether the plan's file is there. */
	plan: boolean;
	/** Whether the planner never started for this workflow. */
	unstarted?: boolean;
	/** Whether the tests are done: read and run or kept, or recorded. */
	finished?: boolean;
	/** Whether the run of the tests a person read is still going. */
	testing?: boolean;
	/** Whether tests of their run still fail, and no person has finished the workflow as it is. */
	failing?: boolean;
	/** Whether a start of the planner or the generator waits in the queue. */
	queued?: boolean;
	/** The way chosen for the tests, with the latest generator session if the app still keeps it. */
	tests?: {
		way: TestsWay;
		session: {
			status: 'running' | 'finished' | 'failed' | 'stopped';
			/** How many tests it wrote. */
			tests: number;
			review?: TestsReview;
		} | null;
	};
};

/** Where the tests of an approved plan stand. */
function testsStep(tests: NonNullable<WorkflowFacts['tests']>): WorkflowStep {
	if (tests.way === 'record') return 'recording';
	const session = tests.session;
	// Without the session nobody can read its tests here: the person chooses again.
	if (!session) return 'approved';
	if (session.status === 'running') return 'writing';
	if (session.review === 'run' || session.review === 'kept') return 'done';
	// Discarded, or a generator that wrote nothing: the person chooses again.
	return session.review === 'discarded' || session.tests === 0 ? 'approved' : 'reading';
}

export function workflowStep(facts: WorkflowFacts): WorkflowStep {
	if (facts.cancelled) return 'cancelled';
	if (facts.finished) return facts.failing ? 'repair' : facts.testing ? 'testing' : 'done';
	if (facts.queued) return 'queued';
	if (facts.approved) return facts.tests ? testsStep(facts.tests) : 'approved';
	if (facts.session?.status === 'running') return 'planning';
	if (!facts.plan) return facts.unstarted ? 'unstarted' : 'stopped';
	// A session the app no longer keeps ended long ago: what counts is the plan that is there.
	if (!facts.session) return 'review';
	return facts.session.status === 'finished' && facts.session.completed ? 'review' : 'stopped';
}

/** One start of the planner in a workflow: the first, or one a person asked for with a comment. */
export interface WorkflowRound {
	at: string;
	/** The planner session. */
	session: string;
	/** Who started it, with sign-in on. */
	by?: string;
	/** What the person told the planner when they sent the plan back. */
	note?: string;
}

/**
 * A test that failed in the run of a workflow's tests, as it stands now. `at` is where the healer
 * looks at it: the run it last failed in. `repair` is the latest run of a repair a person read;
 * a repair that passed settles the test.
 */
export interface WorkflowFailed {
	/** The test in the run of the workflow's tests. */
	testId: string;
	title: string;
	at: { run: string; testId: string };
	repair?: { run: string; status?: string };
	settled: boolean;
}

/** A run of a repaired test, for one of the tests that failed in the run of a workflow's tests. */
export interface WorkflowRepair {
	testId: string;
	run: string;
}

/**
 * A start of the planner or the generator that waits in the queue: the first plan, a plan sent
 * back (`again`, with what the person told the planner and the plan they read), or the tests.
 */
export interface WorkflowQueued {
	at: string;
	kind: 'plan' | 'again' | 'write';
	by?: string;
	/** Who asked for it, with sign-in on: checked again when its turn comes. */
	userId?: string;
	/** What the person told the planner, with passwords masked. */
	note?: string;
	/** The SHA-256 of the plan the person read. */
	hash?: string;
}

export interface Workflow {
	id: string;
	source: WorkflowSource;
	/** The id of the system the planner signs in to; without it, no sign-in. */
	system?: string;
	address?: string;
	/** What to test, in the person's words; empty when the source says it all. */
	goal: string;
	/** The plan's file name in sap-tests/specs, once there is one. */
	plan?: string;
	/** The latest planner session. */
	session?: string;
	step: WorkflowStep;
	createdAt: string;
	createdBy?: string;
	rounds: WorkflowRound[];
	/** The approval of the plan; `current` is false once the plan was changed after it. */
	approved?: { at: string; by?: string; current: boolean };
	/** The tests step, once a way was chosen. */
	tests?: {
		way: TestsWay;
		/** The latest generator session. */
		session?: string;
		/** How that session ended when the person has to choose again. */
		ended?: 'discarded' | 'nothing';
		/** The run of the tests a person read, with its result so far. */
		run?: { id: string; status?: string };
		/** The tests that failed in that run, each with where it stands now. */
		failed?: WorkflowFailed[];
	};
	/** A person finished the workflow with tests that still fail. */
	closed?: { at: string; by?: string };
	/** When the tests were done, and who read or recorded them. */
	finished?: { at: string; by?: string };
	/** The start that waits in the queue, and how many workflows start before it. */
	queued?: { at: string; kind: WorkflowQueued['kind']; by?: string; ahead: number };
	/** Why the start that waited in the queue did not happen when its turn came. */
	problem?: string;
}

/** What a workflow waits for from a person; nothing while an AI works, and once it is done. */
export type WorkflowWait =
	| 'plan'
	| 'unstarted'
	| 'stopped'
	| 'approveAgain'
	| 'choose'
	| 'read'
	| 'record'
	| 'repair';

/** What each step waits for from a person; an approved plan that was changed since is told apart. */
const WAITS: Record<WorkflowStep, WorkflowWait | null> = {
	queued: null,
	planning: null,
	review: 'plan',
	unstarted: 'unstarted',
	stopped: 'stopped',
	approved: 'choose',
	writing: null,
	reading: 'read',
	recording: 'record',
	testing: null,
	repair: 'repair',
	done: null,
	cancelled: null
};

/**
 * The decision a workflow waits for: the inbox of open approvals lists the workflows that have
 * one. Each is a step where nothing goes on until a person has read or decided something.
 */
export function workflowWait(workflow: Pick<Workflow, 'step' | 'approved'>): WorkflowWait | null {
	// A plan changed after its approval is read and approved again before tests are written.
	// The same holds for a recording: it is not finished on a plan nobody approved.
	const changed = workflow.step === 'approved' || workflow.step === 'recording';
	if (changed && workflow.approved?.current === false) return 'approveAgain';
	return WAITS[workflow.step];
}

/** What a list calls a workflow: its plan, else the first line of what to test, else the address. */
export function workflowTitle(workflow: Pick<Workflow, 'plan' | 'goal' | 'address' | 'id'>) {
	const goal = workflow.goal.trim().split('\n')[0]?.trim();
	return workflow.plan ?? (goal || workflow.address || workflow.id);
}
