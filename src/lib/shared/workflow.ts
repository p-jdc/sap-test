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
 * - `stopped`: the planner ended without a plan to read (it failed, was stopped, or did not save).
 * - `approved`: a person approved the plan; tests can be written from it.
 * - `cancelled`: a person ended the workflow.
 */
export type WorkflowStep = 'planning' | 'review' | 'stopped' | 'approved' | 'cancelled';

/** What decides the step: the workflow's own record, its planner session and its plan. */
export type WorkflowFacts = {
	cancelled: boolean;
	approved: boolean;
	/** The latest planner session, or null when the app no longer keeps it. */
	session: { status: 'running' | 'finished' | 'failed' | 'stopped'; completed: boolean } | null;
	/** Whether the plan's file is there. */
	plan: boolean;
};

export function workflowStep(facts: WorkflowFacts): WorkflowStep {
	if (facts.cancelled) return 'cancelled';
	if (facts.approved) return 'approved';
	if (facts.session?.status === 'running') return 'planning';
	if (!facts.plan) return 'stopped';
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
}

/** What a list calls a workflow: its plan, else the first line of what to test, else the address. */
export function workflowTitle(workflow: Pick<Workflow, 'plan' | 'goal' | 'address' | 'id'>) {
	const goal = workflow.goal.trim().split('\n')[0]?.trim();
	return workflow.plan ?? (goal || workflow.address || workflow.id);
}
