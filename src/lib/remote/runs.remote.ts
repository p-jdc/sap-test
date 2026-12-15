import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity } from '#lib/server/auth/access.js';
import { authMode } from '#lib/server/auth/policy.js';
import { cancelQueued, queuedRuns, requestRun } from '#lib/server/run-queue.js';
import {
	activeRunIds,
	getLiveState,
	showsBrowser,
	stopRun,
	testSteps,
	watchRun
} from '#lib/server/runner.js';
import {
	labelRun,
	PILOT_STREAK,
	readRunState,
	repeatsOf,
	runLabel,
	runsPage,
	stability
} from '#lib/server/runs-store.js';
import { linkedSelection } from '#lib/server/signavio-coverage.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { importedProcess } from '#lib/server/signavio-store.js';
import { listSpecs } from '#lib/server/specs.js';
import { landscapes, protectedRefusal } from '#lib/server/systems.js';
import { failedAgain } from '#lib/shared/failed-again.js';
import { RUN_NAME_MAX, RUN_NOTE_MAX, RUNS_PER_PAGE } from '#lib/shared/types.js';

const runId = z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/);

/**
 * The newest runs (one page), the number of all runs, the runs in progress and the runs that wait
 * in the queue.
 */
export const getRuns = query(() => ({
	...runsPage(),
	active: activeRunIds(),
	queue: queuedRuns()
}));

/**
 * The landscapes a run can choose (systems.json, `targets`): ids, titles, which are protected and
 * the systems that have them. No settings or addresses.
 */
export const getLandscapes = query(() => landscapes());

const targetId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);

/** The newest runs on one landscape (systems.json, `targets`), and how many it has. */
export const getRunsOn = query(targetId, (target) => runsPage(undefined, RUNS_PER_PAGE, target));

/**
 * The page of runs after the run `before`, for "show older results"; with `target`, of the runs on
 * that landscape.
 */
export const getOlderRuns = query(
	z.object({ before: runId, target: targetId.optional() }),
	({ before, target }) => runsPage(before, RUNS_PER_PAGE, target).runs
);

export const getRun = query(runId, (id) => {
	const live = getLiveState(id);
	return live ? { ...live, ...runLabel(id) } : readRunState(id);
});

/** The run whose failed tests a run repeats, and the runs that repeated its own (repeatsOf). */
export const getRepeats = query(runId, (id) => repeatsOf(id));

/** Gives a run a name and a note, so its result can be handed over; empty texts take them away. */
export const nameRun = command(
	z.object({
		id: runId,
		name: z.string().max(RUN_NAME_MAX),
		note: z.string().max(RUN_NOTE_MAX)
	}),
	async ({ id, ...label }) => {
		if (!labelRun(id, label)) error(404, texts(requestLang()).server.commands.resultGone);
		await recordActivity({ key: 'runNamed', id });
		await getRuns().refresh();
		await getRun(id).refresh();
	}
);

/**
 * A running run as a stream of snapshots, each reduced to what the asking page shows: see LiveView.
 * The steps a snapshot leaves out come from getRunTestSteps.
 */
export const watchRunLive = query.live(
	z.object({ id: runId, file: z.string().max(500).optional(), log: z.boolean().optional() }),
	({ id, ...view }) => watchRun(id, view)
);

/**
 * The steps of one test. `retry` is not used on the server: a test that runs again gets new
 * steps under the same id, and the new number makes the page ask again.
 */
export const getRunTestSteps = query(
	z.object({
		id: runId,
		testId: z.string().min(1).max(200),
		retry: z.number().int().min(0).max(100)
	}),
	({ id, testId }) => testSteps(id, testId)
);

export const getStability = query(() => ({ rows: stability(), target: PILOT_STREAK }));

/** The most files or single tests one run is given by name. */
const MAX_FILES = 200;

/**
 * The tests linked to an imported process or to one of its steps. A process or step without a
 * test starts no run: without files Playwright would run every test.
 */
function testsOfLinks(model: string, step?: string): { files: string[]; about: string } {
	const say = texts(requestLang()).server.run;
	const found = importedProcess(model);
	if (!found) error(404, say.notImported);
	const chosen = linkedSelection(found, listSpecs(), step);
	if (chosen.files.length === 0) error(409, say.noTestLinked(chosen.link));
	// The same limit as for files a page names: the run can then be started again from its page.
	if (chosen.files.length > MAX_FILES) error(409, say.tooManyLinked(MAX_FILES, chosen.link));
	return chosen;
}

/**
 * The failed tests of a finished run, to start again on the target that run went to. A run still
 * going has no final results yet; one with no failed test starts nothing, as a run without files
 * would run every test.
 */
function failedOfRun(id: string): { files: string[]; target?: string } {
	const say = texts(requestLang()).server;
	if (getLiveState(id)) error(409, say.run.repeatGoing);
	const state = readRunState(id);
	if (!state) error(404, say.commands.resultGone);
	const files = failedAgain(state.tests);
	if (files.length === 0) error(409, say.run.nothingFailed);
	if (files.length > MAX_FILES) error(409, say.run.tooManyFailed(MAX_FILES));
	return { files, ...(state.target === undefined ? {} : { target: state.target }) };
}

export const startTestRun = command(
	z.object({
		files: z.array(z.string().max(500)).max(MAX_FILES).optional(),
		grep: z.string().max(200).optional(),
		headed: z.boolean().optional(),
		/** The landscape to run on (systems.json, `targets`); none for each system's first target. */
		target: targetId.optional(),
		/** The person confirmed a run on a protected target. */
		confirmed: z.boolean().optional(),
		/**
		 * A finished run whose failed tests to start again, in place of `files` and on that run's
		 * own target (GitHub issue #318). The new run is stored with it, so the two link each other.
		 */
		repeats: runId.optional(),
		/**
		 * The tests linked to an imported process, or to one step of it, in place of `files`. The
		 * links are read from the specs as they are on disk now.
		 */
		process: z
			.object({
				model: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
				step: z
					.string()
					.regex(/^[\w.-]{1,200}$/)
					.optional()
			})
			.optional()
	}),
	async ({ process, confirmed, repeats, ...given }) => {
		if (repeats !== undefined && process !== undefined) error(400);
		const again = repeats === undefined ? undefined : failedOfRun(repeats);
		const asked = again
			? {
					...(given.headed === undefined ? {} : { headed: given.headed }),
					...again,
					repeats
				}
			: given;
		// A protected target (pre-production): the person confirmed it, and with sign-in on is an
		// admin. Asked again when a run that waits in the queue gets its turn (run-queue.ts).
		const say = texts(requestLang()).server.run;
		const refused = protectedRefusal(asked.target, {
			confirmed: confirmed === true,
			admin: authMode() === 'off' || isAdmin()
		});
		if (refused?.kind === 'admin') error(403, say.protectedAdmin);
		if (refused?.kind === 'confirm') error(409, say.protectedConfirm(refused.title));
		const isProtected = landscapes().some((l) => l.id === asked.target && l.protected);
		const chosen = process && testsOfLinks(process.model, process.step);
		const input = chosen ? { ...asked, files: chosen.files } : asked;
		// A run that cannot start now waits in the queue (run-queue.ts): while no place is free, a
		// run on the same system is going, or the healer or the planner works, as they share the
		// browser's session. Code an AI assistant wrote runs only after a person has read it.
		const headed = showsBrowser(input.headed, authMode() !== 'off');
		const user = currentUser();
		const result = await requestRun(
			{ ...input, headed },
			user ? { by: user.name, userId: user.id } : {}
		);
		if (!result.ok) error(409, result.error);
		const where = {
			...(input.target === undefined ? {} : { target: input.target }),
			...(isProtected ? { confirmed: true } : {})
		};
		const what = {
			...(chosen
				? { about: chosen.about, tests: chosen.files.length }
				: input.files?.length
					? { files: input.files.join(', ').slice(0, 300) }
					: {}),
			...where
		};
		await recordActivity(
			'id' in result ? { key: 'runStarted', ...what } : { key: 'runQueued', ...what }
		);
		await getRuns().refresh();
		// The repeated run's page, cached in the browser, now links to this one.
		if (repeats !== undefined) await getRepeats(repeats).refresh();
		return 'id' in result ? { id: result.id } : { queued: result.queued, place: result.place };
	}
);

export const stopTestRun = command(runId, async (id) => {
	const stopped = stopRun(id);
	if (stopped) await recordActivity({ key: 'runStopped', id });
	return { stopped };
});

/** Takes a run out of the queue before it starts, or clears one that did not start. */
export const cancelQueuedRun = command(z.string().regex(/^[0-9a-f]{12}$/), async (id) => {
	const result = cancelQueued(id);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'runUnqueued', id });
	await getRuns().refresh();
});
