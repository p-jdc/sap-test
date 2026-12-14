import { randomBytes } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { adminStill, recordFor } from './auth/later.js';
import { authMode } from './auth/policy.js';
import { database } from './db/database.js';
import { appWorkflow } from './db/schema.js';
import { runSettings } from './env-file.js';
import {
	generatedTests,
	generatorProblem,
	plannerProblem,
	planningState,
	planToRead,
	sessionsWait,
	startGenerating,
	startPlanning,
	stopPlanning
} from './planner.js';
import { redactor } from './redact.js';
import { reworded } from './reworded.js';
import { requestLang, withRequestLang } from './request-lang.js';
import { planTestData, testDataChosen } from './test-data.js';
import { readRunState } from './runs-store.js';
import type { PlanTestData } from '#lib/shared/test-data.js';
import type { RunState } from '#lib/shared/types.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import {
	sourceOfPlan,
	workflowStep,
	type Workflow,
	type WorkflowFacts,
	type WorkflowFailed,
	type WorkflowQueued,
	type WorkflowRound,
	type WorkflowSource
} from '#lib/shared/workflow.js';
import { processState } from './process-state.js';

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
/** The tests that count as failed in a run: not the sign-ins of the setup. */
const failedIn = (state: RunState) =>
	state.tests.filter(
		(test) => !test.setup && (test.status === 'failed' || test.status === 'timedOut')
	);

/**
 * The tests that failed in the run of a workflow's tests, each as it stands now: a repair of the
 * healer that a person read and ran counts with how that run ended.
 */
function failedOf(row: Row, base: RunState | null): WorkflowFailed[] {
	const run = row.run;
	if (!run || base?.status !== 'failed') return [];
	return failedIn(base).map(({ testId, title }) => {
		const test: WorkflowFailed = { testId, title, at: { run, testId }, settled: false };
		for (const repair of row.repairs ?? []) {
			if (repair.testId !== testId) continue;
			const state = readRunState(repair.run);
			// A run the app no longer keeps says nothing: the test stands as before it.
			if (!state) continue;
			test.repair = { run: repair.run, status: state.status };
			// A run that passed because the test was skipped in it settles nothing.
			test.settled =
				state.status === 'passed' &&
				state.tests.some((ran) => !ran.setup && ran.status === 'passed');
			// Where the repaired test failed again, the healer looks at that run.
			const again = failedIn(state)[0];
			if (again) test.at = { run: repair.run, testId: again.testId };
		}
		// A workflow that was through stays so: a repair whose run the app no longer keeps would
		// otherwise show its test as failing again, with nothing a person could do about it.
		if (row.settledAt !== null) test.settled = true;
		return test;
	});
}

/**
 * Notes on the row that the run of a workflow's tests has ended and leaves nothing for a person:
 * every test passed, each that failed passed in a run after its repair, or the app no longer
 * keeps the run, so nothing can be repaired from it. Written the first time it is seen, like the
 * end of the workflow: the app keeps only its newest runs, and the list for Home (openWorkflows)
 * then needs no look at the runs of workflows that are through.
 */
function settle(row: Row, ran: RunState | null, failed: WorkflowFailed[]) {
	if (row.settledAt !== null || !row.run || ran?.status === 'running') return;
	if (failed.some((test) => !test.settled)) return;
	const at = new Date();
	row.settledAt = at;
	database().update(appWorkflow).set({ settledAt: at }).where(eq(appWorkflow.id, row.id)).run();
}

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
	const ran = row.run ? readRunState(row.run) : null;
	const run = row.run ? { id: row.run, status: ran?.status } : undefined;
	const failed = failedOf(row, ran);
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
		...(run ? { run: { id: run.id, ...(run.status ? { status: run.status } : {}) } } : {}),
		...(failed.length > 0 ? { failed } : {})
	};
	const facts: WorkflowFacts['tests'] = {
		way: row.way,
		session: state && {
			status: state.status,
			tests: count,
			...(state.review ? { review: state.review } : {})
		}
	};
	if (row.finishedAt) {
		settle(row, ran, failed);
		return { tests, facts, finished: finished(row.finishedAt, row.finishedBy) };
	}
	if (state?.status === 'running' || (state?.review !== 'run' && state?.review !== 'kept'))
		return { tests, facts };
	const at = new Date();
	const by = state.reviewedBy ?? null;
	database()
		.update(appWorkflow)
		.set({ finishedAt: at, finishedBy: by })
		.where(eq(appWorkflow.id, row.id))
		.run();
	settle(row, ran, failed);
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
			unstarted: row.rounds.length === 0,
			finished: tests.finished !== undefined,
			// Tests that still fail keep the workflow open until a person finishes it as it is.
			// One that was through once stays so, also when the app no longer keeps a repair's run.
			failing:
				row.closedAt === null &&
				row.settledAt === null &&
				(tests.tests?.failed ?? []).some((test) => !test.settled),
			testing: tests.tests?.run?.status === 'running',
			queued: row.queued !== null,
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
	if (row.closedAt) shown.closed = finished(row.closedAt, row.closedBy);
	if (row.queued && shown.step === 'queued') {
		const { at, kind, by } = row.queued;
		const ahead = queue().filter((other) => other.queued.at < at).length;
		shown.queued = { at, kind, ...(by ? { by } : {}), ahead };
	}
	if (row.queueError) shown.problem = reworded(row.queueError, REFUSALS);
	return shown;
}

/** The parts of the catalogue whose fixed sentences say why a start was refused. */
const REFUSALS = ['workflow', 'assistant', 'ai'] as const;

/** The workflows whose start waits, the one that waits longest first. */
function queue(): (Row & { queued: WorkflowQueued })[] {
	return database()
		.select()
		.from(appWorkflow)
		.where(isNotNull(appWorkflow.queued))
		.all()
		.flatMap((row) =>
			row.queued && row.cancelledAt === null && row.finishedAt === null
				? [{ ...row, queued: row.queued }]
				: []
		)
		.toSorted((a, b) => a.queued.at.localeCompare(b.queued.at) || a.id.localeCompare(b.id));
}

/**
 * Since when the workflow start that waits longest has waited, if one waits. The run queue
 * (run-queue.ts) lets it go first: a run that began to wait later holds back until it has started,
 * else runs that follow each other would leave it no moment without a run.
 */
export function workflowWaitingSince(): string | undefined {
	watchQueue();
	return queue()[0]?.queued.at;
}

const find = (id: string) =>
	database().select().from(appWorkflow).where(eq(appWorkflow.id, id)).get();

/** The workflows, the newest first. */
export function listWorkflows(): Workflow[] {
	watchQueue();
	return database()
		.select()
		.from(appWorkflow)
		.orderBy(desc(appWorkflow.createdAt), desc(appWorkflow.id))
		.limit(LIST_MAX)
		.all()
		.map((row) => view(row));
}

/**
 * The workflows that may wait for a person, the newest first: every one that is neither
 * cancelled nor finished, however old, and those whose tests ran and are not through (settle):
 * still running, or failed and neither repaired nor finished as they are. The list above shows
 * only the newest workflows; an old one that still waits is here.
 */
export function openWorkflows(): Workflow[] {
	watchQueue();
	const unfinished = database()
		.select()
		.from(appWorkflow)
		.where(and(isNull(appWorkflow.cancelledAt), isNull(appWorkflow.finishedAt)))
		.all();
	const ran = database()
		.select()
		.from(appWorkflow)
		.where(
			and(
				isNull(appWorkflow.cancelledAt),
				isNotNull(appWorkflow.finishedAt),
				isNotNull(appWorkflow.run),
				isNull(appWorkflow.closedAt),
				isNull(appWorkflow.settledAt)
			)
		)
		.all();
	return [...unfinished, ...ran]
		.toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
		.map((row) => view(row));
}

export function workflow(id: string): Workflow | undefined {
	watchQueue();
	const row = find(id);
	return row && view(row);
}

/** The test data the workflow's plan needs and what of it is there; null without a plan. */
export function workflowTestData(id: string): Promise<PlanTestData | null> {
	const row = find(id);
	const plan = row && view(row).plan;
	const text = plan && planToRead(plan)?.text;
	return text
		? planTestData(text, () => testDataChosen(row.system ?? undefined))
		: Promise.resolve(null);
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

/** `queued`: the start was not made, it waits in the queue. */
type Result = { ok: true; id: string; queued?: true } | { ok: false; error: string };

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
 * when it did. While an AI session, the healer or a run is going the workflow is kept and waits
 * in the queue: the planner starts for it when its turn has come. `by` is the person's name, with
 * sign-in on.
 */
export async function startWorkflow(
	input: WorkflowInput,
	by?: string,
	userId?: string
): Promise<Result> {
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
	const id = randomBytes(6).toString('hex');
	const now = new Date();
	const values = {
		id,
		source,
		system: input.system ?? null,
		address: kept.address || null,
		goal: kept.goal,
		plan: from?.plan ?? null,
		createdBy: by ?? null,
		createdAt: now
	};
	if (sessionsWait()) {
		// What would refuse the planner whenever it starts is said now, not when its turn comes.
		const problem = plannerProblem();
		if (problem) return { ok: false, error: problem };
		const queued: WorkflowQueued = {
			at: now.toISOString(),
			kind: 'plan',
			...(by ? { by } : {}),
			...(userId ? { userId } : {}),
			...(from ? { hash: from.hash } : {})
		};
		database()
			.insert(appWorkflow)
			.values({ ...values, rounds: [], queued })
			.run();
		watchQueue();
		return { ok: true, id, queued: true };
	}
	const started = await startPlanning({
		...where({ system: input.system, address }),
		flow,
		...from
	});
	if (!started.ok) return started;
	database()
		.insert(appWorkflow)
		.values({
			...values,
			rounds: [{ at: now.toISOString(), session: started.id, ...(by ? { by } : {}) }]
		})
		.run();
	return { ok: true, id };
}

/** The first start of the planner for a workflow that waited in the queue for it. */
async function planFirst(row: Row, queued: WorkflowQueued): Promise<Result> {
	const started = await startPlanning({
		...where(row),
		flow: row.source === 'address' ? row.goal || FROM_ADDRESS : row.goal,
		...(row.plan && queued.hash ? { plan: row.plan, hash: queued.hash } : {})
	});
	if (!started.ok) return started;
	// Starting takes a while: a person may have cancelled the workflow, or taken it out, meanwhile.
	if (!stillQueued(row.id, queued)) {
		stopPlanning(started.id);
		return { ok: false, error: say().cancelled };
	}
	const round: WorkflowRound = {
		at: new Date().toISOString(),
		session: started.id,
		...(queued.by ? { by: queued.by } : {})
	};
	change(row.id, { rounds: [...row.rounds, round], queued: null, queueError: null });
	return { ok: true, id: row.id };
}

/** Whether a workflow still waits with the start that is being made for it. */
function stillQueued(id: string, queued: WorkflowQueued) {
	const now = find(id);
	return now?.cancelledAt === null && now.queued?.at === queued.at;
}

/** A start waits in the queue: what stood in its way before is forgotten. */
function enqueue(id: string, queued: WorkflowQueued) {
	change(id, { queued, queueError: null });
	watchQueue();
}

/**
 * A workflow a person can still decide on, or why not. `turn` is the start that waited in the
 * queue and is made now: the workflow is then taken as it stood before it waited.
 */
function open(id: string, turn?: WorkflowQueued): { row: Row; now: Workflow } | string {
	const row = find(id);
	if (!row) return say().gone;
	if (turn && row.queued?.at !== turn.at) return say().notQueued;
	const now = view(turn ? { ...row, queued: null } : row);
	if (now.step === 'cancelled') return say().cancelled;
	if (now.step === 'queued') return say().queued;
	if (now.step === 'planning') return say().planning;
	if (now.step === 'writing') return say().writing;
	if (now.step === 'done') return say().done;
	if (now.step === 'testing') return say().testing;
	if (now.step === 'repair') return say().repairFirst;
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
		.set({ approvedHash: hash, approvedBy: by ?? null, approvedAt: new Date(), queueError: null })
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
	by?: string,
	turn?: WorkflowQueued,
	userId?: string
): Promise<Result> {
	const found = open(id, turn);
	if (typeof found === 'string') return { ok: false, error: found };
	const { row, now } = found;
	// Tests nobody has read would drop out of the workflow with the plan they were written from.
	if (now.step === 'reading') return { ok: false, error: say().readFirst };
	const note = input.note.trim();
	const plan = now.plan && planToRead(now.plan) ? now.plan : undefined;
	if (plan && !note) return { ok: false, error: say().sayWhat };
	if (!turn && sessionsWait()) {
		const problem = plannerProblem();
		if (problem) return { ok: false, error: problem };
		enqueue(id, {
			at: new Date().toISOString(),
			kind: 'again',
			...(by ? { by } : {}),
			...(userId ? { userId } : {}),
			...(note ? { note: await masked(note) } : {}),
			...(plan && input.hash ? { hash: input.hash } : {})
		});
		return { ok: true, id, queued: true };
	}
	const first = row.source === 'address' ? row.goal || FROM_ADDRESS : row.goal;
	const started = await startPlanning({
		...where(row),
		...(plan
			? { flow: note, plan, hash: input.hash ?? '' }
			: { flow: note ? `${first}\n\n${note}` : first })
	});
	if (!started.ok) return started;
	// Starting takes a while: a person may have cancelled the workflow meanwhile.
	if (turn ? !stillQueued(id, turn) : find(id)?.cancelledAt) {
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
			run: null,
			settledAt: null,
			queued: null,
			queueError: null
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
	const { step } = view(row);
	if (step === 'done') return { ok: false, error: say().done };
	if (step === 'testing') return { ok: false, error: say().testing };
	if (step === 'repair') return { ok: false, error: say().repairFirst };
	for (const session of [latest(row), writing(row)])
		if (session && planningState(session)?.status === 'running') stopPlanning(session);
	database()
		.update(appWorkflow)
		.set({ cancelledAt: new Date(), queued: null, queueError: null })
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
export async function writeTests(
	id: string,
	by?: string,
	turn?: WorkflowQueued,
	userId?: string
): Promise<Result> {
	const found = open(id, turn);
	if (typeof found === 'string') return { ok: false, error: found };
	const { row, now } = found;
	if (now.step !== 'approved' && now.step !== 'recording')
		return { ok: false, error: say().notApproved };
	if (!now.plan || !row.approvedHash || !now.approved?.current)
		return { ok: false, error: say().approveAgain };
	// Tests written without their test data are skipped in the run: nothing would show they work.
	const text = planToRead(now.plan)?.text;
	const data = text && (await planTestData(text, () => testDataChosen(row.system ?? undefined)));
	if (data && data.catalog === 'broken') return { ok: false, error: say().testDataCatalog };
	if (data && data.catalog) return { ok: false, error: say().testDataUnchecked };
	if (data && !data.ready) return { ok: false, error: say().testDataMissing };
	if (!turn && sessionsWait()) {
		const problem = generatorProblem();
		if (problem) return { ok: false, error: problem };
		enqueue(id, {
			at: new Date().toISOString(),
			kind: 'write',
			...(by ? { by } : {}),
			...(userId ? { userId } : {})
		});
		return { ok: true, id, queued: true };
	}
	const started = await startGenerating({ ...where(row), plan: now.plan, hash: row.approvedHash });
	if (!started.ok) return started;
	// Starting takes a while: a person may have cancelled the workflow meanwhile.
	if (turn ? !stillQueued(id, turn) : find(id)?.cancelledAt) {
		stopPlanning(started.id);
		return { ok: false, error: say().cancelled };
	}
	const round: WorkflowRound = {
		at: new Date().toISOString(),
		session: started.id,
		...(by ? { by } : {})
	};
	change(id, {
		way: 'generator',
		writes: [...(row.writes ?? []), round],
		run: null,
		settledAt: null,
		queued: null,
		queueError: null
	});
	return { ok: true, id };
}

/** A person takes the workflow out of the queue: it stands where it stood before it waited. */
export function leaveQueue(id: string): Result {
	const row = find(id);
	if (!row) return { ok: false, error: say().gone };
	if (!row.queued) return { ok: false, error: say().notQueued };
	change(id, { queued: null });
	return { ok: true, id };
}

/** How often the queue is looked at while a start waits in it. */
const QUEUE_EVERY_MS = 5000;
/** The queue's timer and whether a turn is going, kept for the process (process-state.ts). */
const queueState = processState(
	'workflow-queue',
	(): {
		watching?: ReturnType<typeof setInterval>;
		advancing: boolean;
		/** The queue's turn of the newest evaluation: the timer calls this, not its own copy. */
		advance?: () => Promise<void>;
	} => ({ advancing: false })
);

/**
 * Looks at the queue until it is empty. Called when a start begins to wait, and when the
 * workflows are listed, so that a queue the app was stopped with goes on after its next start.
 */
function watchQueue() {
	if (queueState.watching) return;
	queueState.watching = setInterval(() => void queueState.advance?.(), QUEUE_EVERY_MS);
	queueState.watching.unref();
}

/** The start a workflow waited for, made now. */
async function takeTurn(row: Row, queued: WorkflowQueued): Promise<Result> {
	// A start nobody signed in for was queued while sign-in was off: with sign-in on, only an
	// admin starts an AI session, so a person starts it again. The same holds for a person who
	// is no admin any more, or cannot sign in any more.
	if (authMode() !== 'off' && !queued.by) return { ok: false, error: say().queuedUnsigned };
	// Queued by a version of the app that did not keep who the person was: nothing to check.
	if (authMode() !== 'off' && !queued.userId) return { ok: false, error: say().queuedBefore };
	if (!(await adminStill(queued.userId))) return { ok: false, error: say().queuedNoAdmin };
	const result = await (queued.kind === 'plan'
		? planFirst(row, queued)
		: queued.kind === 'write'
			? writeTests(row.id, queued.by, queued)
			: planAgain(
					row.id,
					{ note: queued.note ?? '', ...(queued.hash ? { hash: queued.hash } : {}) },
					queued.by,
					queued
				));
	// Nobody is asking now: the start is noted for the person who asked for it.
	if (result.ok) await recordFor(person(queued), { key: 'workflowQueueStarted', id: row.id });
	return result;
}

/** The person a start waits for, as the activity log names them; null when it kept none. */
const person = (queued: WorkflowQueued) =>
	queued.userId && queued.by ? { id: queued.userId, name: queued.by } : null;

/**
 * The queue's turn: when no AI session, healer or run is going, the start that waits longest is
 * made, one at a time. A start that is refused for another reason does not wait on: the reason
 * is kept on the workflow for the person to read. Only the session's own limits decide whether
 * it starts; the queue lifts none.
 *
 * Its reasons are worded in English and said in the reader's language later (reworded). The
 * timer that calls this keeps the language of the request it was started in, so English is set
 * here.
 */
export function advanceQueue(): Promise<void> {
	return withRequestLang('en', advance);
}
queueState.advance = advanceQueue;

async function advance(): Promise<void> {
	if (queueState.advancing) return;
	queueState.advancing = true;
	try {
		const [next] = queue();
		if (!next) {
			clearInterval(queueState.watching);
			queueState.watching = undefined;
			return;
		}
		if (sessionsWait()) return;
		const { queued } = next;
		// A start that threw is not tried again: it would keep every workflow behind it waiting.
		const result = await takeTurn(next, queued).catch((thrown: unknown): Result => ({
			ok: false,
			error: thrown instanceof Error ? thrown.message : String(thrown)
		}));
		// Something else started in between: the turn comes again. A workflow that was cancelled
		// or taken out meanwhile no longer waits.
		if (result.ok || sessionsWait() || !stillQueued(next.id, queued)) return;
		change(next.id, { queued: null, queueError: result.error });
		// Nobody is asking now: that it did not start is noted for the person who asked for it.
		// The timer waits for nobody: a note that cannot be written must not end the queue's turn.
		await recordFor(person(queued), { key: 'workflowQueueRefused', id: next.id }).catch(
			(error: unknown) => {
				console.error(`Could not note the refused start of ${next.id}:`, error);
			}
		);
	} finally {
		queueState.advancing = false;
	}
}

/** The person records the tests of the approved plan themselves. */
export function recordTests(id: string): Result {
	const found = open(id);
	if (typeof found === 'string') return { ok: false, error: found };
	if (found.now.step !== 'approved') return { ok: false, error: say().notApproved };
	if (!found.now.approved?.current) return { ok: false, error: say().approveAgain };
	change(id, { way: 'record', run: null, settledAt: null, queueError: null });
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
	change(id, { run, settledAt: null });
}

/**
 * A test that failed in the run of a workflow's tests and still fails: where the healer looks at
 * it, which is the run it last failed in. The caller runs the repair through the healer's own
 * review (healer.ts) and notes the run here.
 */
export function repairOf(
	id: string,
	testId: string
): ({ ok: true } & WorkflowFailed['at']) | { ok: false; error: string } {
	const row = find(id);
	if (!row) return { ok: false, error: say().gone };
	const now = view(row);
	const failed = now.tests?.failed?.find((test) => test.testId === testId);
	if (now.step !== 'repair' || !failed || failed.settled)
		return { ok: false, error: say().noRepair };
	return { ok: true, ...failed.at };
}

/**
 * A test of a workflow that still fails, to run again as it is now: after the application was
 * corrected, after a repair that was run elsewhere, or after a run that ended without a result.
 */
export function retryOf(
	id: string,
	testId: string
): { ok: true; file: string; title: string } | { ok: false; error: string } {
	const target = repairOf(id, testId);
	if (!target.ok) return target;
	const test = readRunState(target.run)?.tests.find((one) => one.testId === target.testId);
	if (!test) return { ok: false, error: say().noRepair };
	return { ok: true, file: test.file, title: test.title };
}

/**
 * A later run of a test that failed in the run of the workflow's tests: the run of a repair a
 * person read, or the test run again as it is.
 */
export function noteRepair(id: string, testId: string, run: string) {
	const row = find(id);
	if (row) change(id, { repairs: [...(row.repairs ?? []), { testId, run }] });
}

/** A person finishes a workflow whose tests still fail, as it is. */
export function closeWorkflow(id: string, by?: string): Result {
	const row = find(id);
	if (!row) return { ok: false, error: say().gone };
	if (view(row).step !== 'repair') return { ok: false, error: say().noRepair };
	change(id, { closedAt: new Date(), closedBy: by ?? null });
	return { ok: true, id };
}
