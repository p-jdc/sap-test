import { randomBytes } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { database } from './db/database.js';
import { appWorkflow } from './db/schema.js';
import { runSettings } from './env-file.js';
import {
	generatedTests,
	planningState,
	planToRead,
	startGenerating,
	startPlanning,
	stopPlanning
} from './planner.js';
import { redactor } from './redact.js';
import { requestLang } from './request-lang.js';
import { readRunState } from './runs-store.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import {
	sourceOfPlan,
	workflowStep,
	type Workflow,
	type WorkflowFacts,
	type WorkflowRound,
	type WorkflowSource
} from '#lib/shared/workflow.js';

// A workflow takes one test case from its source to tests (lib/shared/workflow.ts). It starts the
// planner, and on an approved plan the generator, and waits for a person at each approval; it does nothing the planner's own
// page could not do, and every limit of a planner session holds (planner.ts). What it adds is the
// record: where the test case came from, what the person told the planner when they sent a plan
// back, and who approved which text.

type Row = typeof appWorkflow.$inferSelect;

const say = () => texts(requestLang()).server.workflow;

/** The workflows listed: the newest. */
const LIST_MAX = 200;

/**
 * What the planner is asked when the source is an address alone. Nobody described a business
 * process, so the plan must say that its expected results are what the application did.
 */
const FROM_ADDRESS =
	'Nobody described a business process: explore the application at the address you start on and plan tests for the main things a person does in it. Say in the overview of the plan that its scenarios were proposed from what the application shows, and that each expected result is what the application did when you explored it, which a person has to confirm as what it should do.';

/** The file name of a plan in sap-tests/specs, from a session's path of it. */
const fileName = (plan: string) => plan.slice(plan.lastIndexOf('/') + 1);

const latest = (row: Pick<Row, 'rounds'>) => row.rounds.at(-1)?.session;

type Session = ReturnType<typeof planningState>;

/**
 * The plan of a workflow. A planner that started from the source chooses the name it saves under,
 * so the plan is the one its latest such session saved, also when an earlier round saved another.
 * The name is written to the row once that session has ended (while it works it names a file that
 * may not be there yet), because the app keeps only its newest sessions.
 */
function planOf(row: Row, state: Session): string | undefined {
	const saved = state?.from === undefined && state?.plan ? fileName(state.plan) : undefined;
	if (!saved) return row.plan ?? undefined;
	if (saved !== row.plan && state?.status !== 'running')
		database().update(appWorkflow).set({ plan: saved }).where(eq(appWorkflow.id, row.id)).run();
	return saved;
}

/** The latest generator session of a workflow whose tests the generator writes. */
const writing = (row: Pick<Row, 'way' | 'writes'>) =>
	row.way === 'generator' ? row.writes?.at(-1)?.session : undefined;

/** When a workflow was done, and by whom. */
const finished = (at: Date, by: string | null) => ({
	at: at.toISOString(),
	...(by ? { by } : {})
});

/**
 * The tests step as the row and the generator's session say. Tests a person has read and run or
 * kept end the workflow: that is written to the row the first time it is seen, because the app
 * keeps only its newest sessions, and reading happens through the session's own commands.
 */
function testsOf(
	row: Row
): Pick<Workflow, 'tests' | 'finished'> & { facts?: WorkflowFacts['tests'] } {
	if (!row.way) return {};
	const session = writing(row);
	const state = session ? planningState(session) : null;
	// The tests of the session that are there to read: files a generator may write, still present.
	// A finished workflow stays finished: its tests are not counted again.
	const done = row.finishedAt !== null;
	const count =
		!done && session && state ? generatedTests(session).filter((t) => t.code !== null).length : 0;
	const run = row.run ? { id: row.run, status: readRunState(row.run)?.status } : undefined;
	const ended =
		!done && state && state.status !== 'running'
			? state.review === 'discarded'
				? ('discarded' as const)
				: count === 0
					? ('nothing' as const)
					: undefined
			: undefined;
	const tests: Workflow['tests'] = {
		way: row.way,
		...(session ? { session } : {}),
		...(ended ? { ended } : {}),
		...(run ? { run: { id: run.id, ...(run.status ? { status: run.status } : {}) } } : {})
	};
	const facts: WorkflowFacts['tests'] = {
		way: row.way,
		session: state && {
			status: state.status,
			tests: count,
			...(state.review ? { review: state.review } : {})
		}
	};
	if (row.finishedAt) return { tests, facts, finished: finished(row.finishedAt, row.finishedBy) };
	if (state?.status === 'running' || (state?.review !== 'run' && state?.review !== 'kept'))
		return { tests, facts };
	const at = new Date();
	const by = state.reviewedBy ?? null;
	database()
		.update(appWorkflow)
		.set({ finishedAt: at, finishedBy: by })
		.where(eq(appWorkflow.id, row.id))
		.run();
	return { tests, facts, finished: finished(at, by) };
}

function view(row: Row): Workflow {
	const session = latest(row);
	const state = session ? planningState(session) : null;
	const plan = planOf(row, state);
	const now = plan ? planToRead(plan) : null;
	const tests = testsOf(row);
	const shown: Workflow = {
		id: row.id,
		source: row.source,
		goal: row.goal,
		step: workflowStep({
			cancelled: row.cancelledAt !== null,
			approved: row.approvedHash !== null,
			session: state && {
				status: state.status,
				// A planner that started from a plan and did not save left the plan as it was.
				completed: state.plan !== undefined && (state.from === undefined || state.saved === true)
			},
			plan: now !== null,
			finished: tests.finished !== undefined,
			...(tests.facts ? { tests: tests.facts } : {})
		}),
		createdAt: row.createdAt.toISOString(),
		rounds: row.rounds
	};
	if (row.system) shown.system = row.system;
	if (row.address) shown.address = row.address;
	if (plan) shown.plan = plan;
	if (session) shown.session = session;
	if (row.createdBy) shown.createdBy = row.createdBy;
	if (row.approvedHash !== null && row.approvedAt)
		shown.approved = {
			at: row.approvedAt.toISOString(),
			...(row.approvedBy ? { by: row.approvedBy } : {}),
			current: now?.hash === row.approvedHash
		};
	if (tests.tests) shown.tests = tests.tests;
	if (tests.finished) shown.finished = tests.finished;
	return shown;
}

const find = (id: string) =>
	database().select().from(appWorkflow).where(eq(appWorkflow.id, id)).get();

/** The workflows, the newest first. */
export function listWorkflows(): Workflow[] {
	return database()
		.select()
		.from(appWorkflow)
		.orderBy(desc(appWorkflow.createdAt), desc(appWorkflow.id))
		.limit(LIST_MAX)
		.all()
		.map((row) => view(row));
}

export function workflow(id: string): Workflow | undefined {
	const row = find(id);
	return row && view(row);
}

export type WorkflowInput = {
	/** Where the application is, as for the planner: a system to sign in to, an address, or both. */
	system?: string;
	address?: string;
	/**
	 * What to test. With an address alone it may be empty (the planner then proposes scenarios);
	 * with a plan it is what the planner should know besides.
	 */
	goal: string;
} & (
	| { source: 'address' | 'description' }
	/** A plan of sap-tests/specs, with the SHA-256 of the text the person read. */
	| { source: 'plan'; plan: string; hash: string }
);

type Result = { ok: true; id: string } | { ok: false; error: string };

/** What a person typed, as it is kept and shown: with every password of the settings masked. */
async function masked<T>(value: T): Promise<T> {
	const settings = await runSettings();
	return redactor(settings.secrets, settings.logins)(value);
}

const where = (input: { system?: string | null; address?: string | null }) => ({
	...(input.system ? { system: input.system } : {}),
	...(input.address ? { address: input.address } : {})
});

/**
 * Starts a workflow: the planner starts on its source right away, and the workflow is kept only
 * when it did. `by` is the person's name, with sign-in on.
 */
export async function startWorkflow(input: WorkflowInput, by?: string): Promise<Result> {
	const goal = input.goal.trim();
	const address = input.address?.trim() ?? '';
	const from = input.source === 'plan' ? { plan: input.plan, hash: input.hash } : undefined;
	const source: WorkflowSource = from ? sourceOfPlan(from.plan) : input.source;
	if (input.source === 'address' && !address) return { ok: false, error: say().giveAddress };
	if (input.source === 'description' && !goal) return { ok: false, error: say().describe };
	const flow = input.source === 'address' ? goal || FROM_ADDRESS : goal;
	// The address is kept as the planner gets it, for the next start: one that masking would
	// change holds a password of the settings, and would be kept unusable.
	const kept = await masked({ address, goal });
	if (kept.address !== address) return { ok: false, error: say().secretInAddress };
	const started = await startPlanning({
		...where({ system: input.system, address }),
		flow,
		...from
	});
	if (!started.ok) return started;
	const id = randomBytes(6).toString('hex');
	const now = new Date();
	database()
		.insert(appWorkflow)
		.values({
			id,
			source,
			system: input.system ?? null,
			address: kept.address || null,
			goal: kept.goal,
			plan: from?.plan ?? null,
			rounds: [{ at: now.toISOString(), session: started.id, ...(by ? { by } : {}) }],
			createdBy: by ?? null,
			createdAt: now
		})
		.run();
	return { ok: true, id };
}

/** A workflow a person can still decide on, or why not. */
function open(id: string): { row: Row; now: Workflow } | string {
	const row = find(id);
	if (!row) return say().gone;
	const now = view(row);
	if (now.step === 'cancelled') return say().cancelled;
	if (now.step === 'planning') return say().planning;
	if (now.step === 'writing') return say().writing;
	if (now.step === 'done') return say().done;
	return { row, now };
}

/**
 * A person has read the plan and approves it: `hash` is the text the page showed them. A plan
 * that was changed since is not approved; one approved before is approved again as it is now.
 */
export function approvePlan(id: string, hash: string, by?: string): Result {
	const found = open(id);
	if (typeof found === 'string') return { ok: false, error: found };
	const plan = found.now.plan ? planToRead(found.now.plan) : null;
	if (!plan) return { ok: false, error: say().noPlan };
	if (plan.hash !== hash) return { ok: false, error: say().notAsRead };
	database()
		.update(appWorkflow)
		.set({ approvedHash: hash, approvedBy: by ?? null, approvedAt: new Date() })
		.where(eq(appWorkflow.id, id))
		.run();
	return { ok: true, id };
}

/**
 * The planner starts once more. With a plan: from the plan as the person read it (`hash`), with
 * what they tell it (`note`); it completes the plan and saves it in its place, and an approval
 * given before no longer stands. Without a plan (the planner saved none): from the source again.
 */
export async function planAgain(
	id: string,
	input: { note: string; hash?: string },
	by?: string
): Promise<Result> {
	const found = open(id);
	if (typeof found === 'string') return { ok: false, error: found };
	const { row, now } = found;
	// Tests nobody has read would drop out of the workflow with the plan they were written from.
	if (now.step === 'reading') return { ok: false, error: say().readFirst };
	const note = input.note.trim();
	const plan = now.plan && planToRead(now.plan) ? now.plan : undefined;
	if (plan && !note) return { ok: false, error: say().sayWhat };
	const first = row.source === 'address' ? row.goal || FROM_ADDRESS : row.goal;
	const started = await startPlanning({
		...where(row),
		...(plan
			? { flow: note, plan, hash: input.hash ?? '' }
			: { flow: note ? `${first}\n\n${note}` : first })
	});
	if (!started.ok) return started;
	// Starting takes a while: a person may have cancelled the workflow meanwhile.
	if (find(id)?.cancelledAt) {
		stopPlanning(started.id);
		return { ok: false, error: say().cancelled };
	}
	const round: WorkflowRound = {
		at: new Date().toISOString(),
		session: started.id,
		...(by ? { by } : {}),
		...(note ? { note: await masked(note) } : {})
	};
	database()
		.update(appWorkflow)
		.set({
			rounds: [...row.rounds, round],
			approvedHash: null,
			approvedBy: null,
			approvedAt: null,
			// The plan changes: how its tests are written is chosen again once it is approved.
			way: null,
			run: null
		})
		.where(eq(appWorkflow.id, id))
		.run();
	return { ok: true, id };
}

/** A person ends the workflow; a planner at work for it is stopped. The plan stays where it is. */
export function cancelWorkflow(id: string): Result {
	const row = find(id);
	if (!row) return { ok: false, error: say().gone };
	if (row.cancelledAt !== null) return { ok: false, error: say().cancelled };
	if (view(row).step === 'done') return { ok: false, error: say().done };
	for (const session of [latest(row), writing(row)])
		if (session && planningState(session)?.status === 'running') stopPlanning(session);
	database()
		.update(appWorkflow)
		.set({ cancelledAt: new Date() })
		.where(eq(appWorkflow.id, id))
		.run();
	return { ok: true, id };
}

/** The update of a workflow's row. */
function change(id: string, values: Partial<typeof appWorkflow.$inferInsert>) {
	database().update(appWorkflow).set(values).where(eq(appWorkflow.id, id)).run();
}

/**
 * The generator writes the tests of the approved plan. The approval is what says the person has
 * read it: a plan changed since is approved again first. The tests wait for a person to read them
 * like those of any generator session.
 */
export async function writeTests(id: string, by?: string): Promise<Result> {
	const found = open(id);
	if (typeof found === 'string') return { ok: false, error: found };
	const { row, now } = found;
	if (now.step !== 'approved' && now.step !== 'recording')
		return { ok: false, error: say().notApproved };
	if (!now.plan || !row.approvedHash || !now.approved?.current)
		return { ok: false, error: say().approveAgain };
	const started = await startGenerating({ ...where(row), plan: now.plan, hash: row.approvedHash });
	if (!started.ok) return started;
	// Starting takes a while: a person may have cancelled the workflow meanwhile.
	if (find(id)?.cancelledAt) {
		stopPlanning(started.id);
		return { ok: false, error: say().cancelled };
	}
	const round: WorkflowRound = {
		at: new Date().toISOString(),
		session: started.id,
		...(by ? { by } : {})
	};
	change(id, { way: 'generator', writes: [...(row.writes ?? []), round], run: null });
	return { ok: true, id };
}

/** The person records the tests of the approved plan themselves. */
export function recordTests(id: string): Result {
	const found = open(id);
	if (typeof found === 'string') return { ok: false, error: found };
	if (found.now.step !== 'approved') return { ok: false, error: say().notApproved };
	if (!found.now.approved?.current) return { ok: false, error: say().approveAgain };
	change(id, { way: 'record', run: null });
	return { ok: true, id };
}

/** The person has recorded the tests: the workflow is done. */
export function finishRecording(id: string, by?: string): Result {
	const found = open(id);
	if (typeof found === 'string') return { ok: false, error: found };
	if (found.now.step !== 'recording') return { ok: false, error: say().notRecording };
	if (!found.now.approved?.current) return { ok: false, error: say().approveAgain };
	change(id, { finishedAt: new Date(), finishedBy: by ?? null });
	return { ok: true, id };
}

/**
 * The generator session whose tests a person is reading in this workflow, or why there is none.
 * The caller runs them through the session's own review (planner.ts) and notes the run here.
 */
export function testsToRead(
	id: string
): { ok: true; session: string } | { ok: false; error: string } {
	const row = find(id);
	if (!row) return { ok: false, error: say().gone };
	const now = view(row);
	return now.step === 'reading' && now.tests?.session
		? { ok: true, session: now.tests.session }
		: { ok: false, error: say().noTestsToRead };
}

/** The run of the tests a person read: the workflow shows how it ended. */
export function noteRun(id: string, run: string) {
	change(id, { run });
}
