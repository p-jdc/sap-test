// The run queue (#315). A person's start that cannot run now waits here instead of being refused:
// while no place is free (TEST_APP_MAX_RUNS), while a run on one of the same systems is going
// (runner.ts, runWait), or while the healer, the planner or the generator works. When its turn
// comes it starts as if the person had pressed "Run" then; whatever would refuse it then is kept
// on it for the person to read, and it waits no more.
//
// The order is the order of the starts. A run that waits for nothing may start before one that
// waited longer only when the two have no system in common: a run on one system does not hold up
// a run on another, and a run of every test is not passed over again and again by short ones.
//
// The queue is kept in the database, like the workflows' (workflow.ts), so it goes on after the
// app was started again; on the cluster the same queue is to hand its runs to Kubernetes jobs.
import { randomBytes } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { isAdmin, currentUser } from './auth/access.js';
import { adminStill, personStill, recordFor } from './auth/later.js';
import { authMode } from './auth/policy.js';
import { database } from './db/database.js';
import { runQueue } from './db/schema.js';
import { activeHealing, runGate } from './healer.js';
import { planningBlock } from './healing-run.js';
import { requestLang, withRequestLang } from './request-lang.js';
import { reworded } from './reworded.js';
import {
	onlyDestructive,
	onRunEnded,
	runSystems,
	runWait,
	showsBrowser,
	startRun,
	type StartResult,
	type StartRunInput
} from './runner.js';
import { landscapes, systemTitle } from './systems.js';
import { workflowWaitingSince } from './workflow.js';
import type { ReviewGate } from './healer-review.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import type { QueuedRun, QueueWait } from '#lib/shared/types.js';
import { processState } from './process-state.js';

type Row = typeof runQueue.$inferSelect;

const say = () => texts(requestLang()).server.runQueue;

/** The parts of the catalogue whose fixed sentences say why a start was refused. */
const REFUSALS = ['run', 'runQueue', 'review', 'assistant'] as const;

/** The most runs that wait at once: past it, a start is refused. */
export const QUEUE_MAX = 50;

/** The most runs one person has waiting at once, with sign-in on: the queue is everyone's. */
export const PERSON_MAX = 5;

/** Who asks for a run: their name to show, and their id to check again at its turn. */
export type Asker = { by?: string; userId?: string };

/** A run started now, a start that waits in the queue at `place`, or why neither. */
export type RequestResult =
	| { ok: true; id: string }
	| { ok: true; queued: string; place: number }
	| { ok: false; error: string };

/** The queue's order: by the time of the start, and two in the same millisecond as they came. */
const IN_ORDER = [asc(runQueue.queuedAt), asc(sql`rowid`)];

/** The starts that wait, the one that waits longest first; those that did not start are not. */
function waiting(): Row[] {
	return database()
		.select()
		.from(runQueue)
		.orderBy(...IN_ORDER)
		.all()
		.filter((row) => row.error === null);
}

const find = (id: string) => database().select().from(runQueue).where(eq(runQueue.id, id)).get();

/** Whether two runs share a system, so that one waits for the other. */
const clash = (a: readonly string[], b: readonly string[]) =>
	a.some((system) => b.includes(system));

/** What holds up every run now: the healer, or the planner or generator. */
function assistantWait(): QueueWait | undefined {
	const healing = activeHealing();
	if (healing) return { kind: 'healer', title: healing.title };
	if (planningBlock()) return { kind: 'assistant' };
	return undefined;
}

/**
 * Whether a workflow start (workflow.ts) has waited longer than a run that began to wait at
 * `since`, or than a start made now. The planner and the generator start only while no run goes,
 * so the two queues keep one order: such a run holds back until the workflow's session started.
 */
function workflowFirst(since?: Date): boolean {
	const waitingSince = workflowWaitingSince();
	return waitingSince !== undefined && (since === undefined || waitingSince < since.toISOString());
}

/**
 * What each start that waits waits for now, in the queue's order: the first that waits for
 * nothing is `next`, a later one that clashes with one before it waits for its `turn`.
 */
function waits(rows: readonly Row[]): QueueWait[] {
	const assistant = assistantWait();
	const before: string[][] = [];
	return rows.map((row) => {
		const systems = runSystems(row.files);
		const wait = ((): QueueWait => {
			if (assistant) return assistant;
			if (workflowFirst(row.queuedAt)) return { kind: 'workflow' };
			if (before.some((earlier) => clash(earlier, systems))) return { kind: 'turn' };
			const going = runWait(systems);
			if (going?.kind === 'full') return { kind: 'full', runs: going.runs.length };
			if (going) return { kind: 'system', system: systemTitle(going.system), run: going.run };
			return { kind: 'next' };
		})();
		if (wait.kind !== 'next') before.push(systems);
		return wait;
	});
}

/** The queue as the Results page shows it to the person asking. */
export function queuedRuns(): QueuedRun[] {
	watchQueue();
	const me = currentUser()?.id;
	const mayCancel = (row: Row) =>
		authMode() === 'off' || (me !== undefined && row.userId === me) || isAdmin();
	const shown = (row: Row, state: Pick<QueuedRun, 'place' | 'waits' | 'problem'>): QueuedRun => ({
		id: row.id,
		queuedAt: row.queuedAt.toISOString(),
		files: row.files,
		...(row.grep === null ? {} : { grep: row.grep }),
		...(row.target === null ? {} : { target: row.target }),
		...(row.repeats === null ? {} : { repeats: row.repeats }),
		...(row.testSet === null
			? {}
			: { testSet: { id: row.testSet, name: row.testSetName ?? row.testSet } }),
		...(row.by === null ? {} : { by: row.by }),
		...state,
		mayCancel: mayCancel(row)
	});
	const rows = waiting();
	const failed = database()
		.select()
		.from(runQueue)
		.orderBy(...IN_ORDER)
		.all()
		.filter((row) => row.error !== null);
	const now = waits(rows);
	return [
		...rows.map((row, i) => shown(row, { place: i + 1, waits: now[i] })),
		...failed.map((row) => shown(row, { problem: reworded(row.error ?? '', REFUSALS) }))
	];
}

/**
 * A person's start of a run: it starts now when nothing stands in its way, else it waits in the
 * queue. What would refuse it whenever it starts (a broken systems.json, test code nobody has
 * read) is said now when it can start now; a start that waits is told at its turn.
 */
export async function requestRun(input: StartRunInput, who: Asker): Promise<RequestResult> {
	// Refused at once, not when its turn comes: nothing of it would run on its protected landscape.
	const destructive = onlyDestructive(input);
	if (destructive) return { ok: false, error: destructive };
	const systems = runSystems(input.files);
	const ahead = waiting();
	const clashing = ahead.some((row) => clash(runSystems(row.files), systems));
	if (!assistantWait() && !workflowFirst() && !clashing) {
		const started = await startRun(input, () => runGate());
		if (started.ok) return { ok: true, id: started.id };
		// The healer or the planner may have started while the settings were read: then it waits.
		if (!started.wait && !assistantWait()) return { ok: false, error: started.error };
	}
	if (ahead.length >= QUEUE_MAX) return { ok: false, error: say().full(QUEUE_MAX) };
	if (
		who.userId !== undefined &&
		ahead.filter((row) => row.userId === who.userId).length >= PERSON_MAX
	)
		return { ok: false, error: say().yoursFull(PERSON_MAX) };
	const id = randomBytes(6).toString('hex');
	database()
		.insert(runQueue)
		.values({
			id,
			queuedAt: new Date(),
			files: input.files ?? [],
			grep: input.grep ?? null,
			target: input.target ?? null,
			repeats: input.repeats ?? null,
			testSet: input.testSet?.id ?? null,
			testSetName: input.testSet?.name ?? null,
			headed: input.headed === true,
			by: who.by ?? null,
			userId: who.userId ?? null
		})
		.run();
	watchQueue();
	const place = waiting().findIndex((row) => row.id === id) + 1;
	return { ok: true, queued: id, place };
}

/**
 * A run that must start now or not at all, outside the queue: a run of tests a person has just
 * read in the healer's or the planner's review, whose page follows that run. It does not pass
 * starts that wait in the queue on one of its systems.
 */
export function startNow(input: StartRunInput, gate: () => ReviewGate): Promise<StartResult> {
	const systems = runSystems(input.files);
	if (waiting().some((row) => clash(runSystems(row.files), systems)))
		return Promise.resolve({ ok: false, error: say().othersWait });
	return startRun(input, gate);
}

/**
 * A person takes a run out of the queue, before it starts, or clears one that did not start. Only
 * the person who started it or an admin; anyone with sign-in off.
 */
export function cancelQueued(id: string): { ok: true } | { ok: false; error: string } {
	const row = find(id);
	if (!row) return { ok: false, error: say().gone };
	const me = currentUser()?.id;
	if (authMode() !== 'off' && row.userId !== me && !isAdmin())
		return { ok: false, error: say().notYours };
	database().delete(runQueue).where(eq(runQueue.id, id)).run();
	return { ok: true };
}

/** The person a start waits for, as the activity log names them; null when it kept none. */
const person = (row: Row) => (row.userId && row.by ? { id: row.userId, name: row.by } : null);

/**
 * The start a run waited for, made now. With sign-in on it starts only for a person who can still
 * sign in. A start that was taken out of the queue while this one waited for the settings does
 * not happen: the gate, asked after startRun's last await, says so.
 */
async function takeTurn(row: Row): Promise<StartResult> {
	if (authMode() !== 'off' && !row.userId) return { ok: false, error: say().queuedUnsigned };
	if (!(await personStill(row.userId ?? undefined))) return { ok: false, error: say().queuedGone };
	// Only an admin may run on a protected landscape: still one when the turn comes.
	if (
		row.target !== null &&
		landscapes().some((l) => l.id === row.target && l.protected) &&
		!(await adminStill(row.userId ?? undefined))
	)
		return { ok: false, error: texts(requestLang()).server.run.protectedAdmin };
	const input: StartRunInput = {
		files: row.files,
		...(row.grep === null ? {} : { grep: row.grep }),
		...(row.target === null ? {} : { target: row.target }),
		...(row.repeats === null ? {} : { repeats: row.repeats }),
		...(row.testSet === null
			? {}
			: { testSet: { id: row.testSet, name: row.testSetName ?? row.testSet } }),
		headed: showsBrowser(row.headed, authMode() !== 'off')
	};
	return startRun(input, () => (find(row.id) ? runGate() : { block: say().gone }));
}

/** How often the queue is looked at while a run waits in it: the healer and the planner end unseen. */
const QUEUE_EVERY_MS = 5000;
/**
 * The queue's timer, its turns and its listener for runs that end, kept for the process
 * (process-state.ts): a module evaluated again takes over the timer and puts its listener in the
 * place of the earlier one, so a run that ends gives the queue one turn, not one per evaluation.
 */
const queueState = processState(
	'run-queue',
	(): {
		watching?: ReturnType<typeof setInterval>;
		turns: Promise<void>;
		stopListening?: () => void;
		/** The queue's turn of the newest evaluation: the timer calls this, not its own copy. */
		advance?: () => Promise<void>;
	} => ({ turns: Promise.resolve() })
);

/**
 * Looks at the queue until it is empty. Called when a run begins to wait, and when the queue is
 * listed, so that a queue the app was stopped with goes on after its next start.
 */
function watchQueue() {
	if (queueState.watching) return;
	queueState.watching = setInterval(() => void queueState.advance?.(), QUEUE_EVERY_MS);
	queueState.watching.unref();
}

// A run that ends frees its place and its systems: the next start need not wait for the timer.
queueState.stopListening?.();
queueState.stopListening = onRunEnded(() => void advanceQueue());
queueState.advance = advanceQueue;

/** One turn of the queue at a time: a turn that is asked for while one goes follows it. */

/**
 * The queue's turn: every start that waits for nothing now starts, in the queue's order. A start
 * that is refused for another reason does not wait on: the reason is kept for the person to read.
 *
 * Its reasons are worded in English and said in the reader's language later (reworded). The
 * timer that calls this keeps the language of the request it was started in, so English is set
 * here.
 */
export function advanceQueue(): Promise<void> {
	// A turn that failed must not end the chain: every later turn would then be skipped.
	queueState.turns = queueState.turns
		.then(() => withRequestLang('en', advance))
		.catch((error: unknown) => {
			console.error('The run queue could not take its turn:', error);
		});
	return queueState.turns;
}

async function advance(): Promise<void> {
	const rows = waiting();
	if (rows.length === 0) {
		clearInterval(queueState.watching);
		queueState.watching = undefined;
		return;
	}
	if (assistantWait()) return;
	const before: string[][] = [];
	for (const row of rows) {
		const systems = runSystems(row.files);
		if (
			workflowFirst(row.queuedAt) ||
			before.some((earlier) => clash(earlier, systems)) ||
			runWait(systems)
		) {
			before.push(systems);
			continue;
		}
		// One start after another: each takes a place the next one counts.
		// A start that threw is not tried again: it would keep every run behind it waiting.
		// oxlint-disable-next-line no-await-in-loop
		const result = await takeTurn(row).catch((thrown: unknown): StartResult => ({
			ok: false,
			error: thrown instanceof Error ? thrown.message : String(thrown)
		}));
		// Taken out of the queue meanwhile: nothing more to do for it.
		if (!find(row.id)) continue;
		if (result.ok) {
			database().delete(runQueue).where(eq(runQueue.id, row.id)).run();
			// Nobody is asking now: the start is noted for the person who asked for it.
			// oxlint-disable-next-line no-await-in-loop
			await note(row, { key: 'runQueueStarted', id: result.id });
			continue;
		}
		// Something else started in between: its turn comes again.
		if (result.wait) {
			before.push(systems);
			continue;
		}
		// The healer or the planner started while this turn read the settings, and the gate
		// refused for it: the run waits for it, as every run behind it does.
		if (assistantWait()) return;
		database().update(runQueue).set({ error: result.error }).where(eq(runQueue.id, row.id)).run();
		// oxlint-disable-next-line no-await-in-loop
		await note(row, { key: 'runQueueRefused', id: row.id });
	}
}

/** Notes what the queue did for a person; a note that cannot be written ends no turn. */
async function note(row: Row, what: { key: 'runQueueStarted' | 'runQueueRefused'; id: string }) {
	await recordFor(person(row), what).catch((error: unknown) => {
		console.error(`Could not note the queued run ${row.id}:`, error);
	});
}
