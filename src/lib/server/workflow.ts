import { randomBytes } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { database } from './db/database.js';
import { appWorkflow } from './db/schema.js';
import { runSettings } from './env-file.js';
import { planningState, planToRead, startPlanning, stopPlanning } from './planner.js';
import { redactor } from './redact.js';
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import {
	sourceOfPlan,
	workflowStep,
	type Workflow,
	type WorkflowRound,
	type WorkflowSource
} from '#lib/shared/workflow.js';

// A workflow takes one test case from its source to an approved plan (lib/shared/workflow.ts). It
// starts the planner and waits for a person at each approval; it does nothing the planner's own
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

function view(row: Row): Workflow {
	const session = latest(row);
	const state = session ? planningState(session) : null;
	const plan = planOf(row, state);
	const now = plan ? planToRead(plan) : null;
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
			plan: now !== null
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
			approvedAt: null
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
	const session = latest(row);
	if (session && planningState(session)?.status === 'running') stopPlanning(session);
	database()
		.update(appWorkflow)
		.set({ cancelledAt: new Date() })
		.where(eq(appWorkflow.id, id))
		.run();
	return { ok: true, id };
}
