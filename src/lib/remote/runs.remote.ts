import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity } from '#lib/server/auth/access.js';
import { authMode } from '#lib/server/auth/policy.js';
import { runGate } from '#lib/server/healer.js';
import {
	activeRunId,
	getLiveState,
	showsBrowser,
	startRun,
	stopRun,
	testSteps,
	watchRun
} from '#lib/server/runner.js';
import {
	labelRun,
	PILOT_STREAK,
	readRunState,
	runLabel,
	runsPage,
	stability
} from '#lib/server/runs-store.js';
import { linkedSelection } from '#lib/server/signavio-coverage.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { importedProcess } from '#lib/server/signavio-store.js';
import { listSpecs } from '#lib/server/specs.js';
import { RUN_NAME_MAX, RUN_NOTE_MAX } from '#lib/shared/types.js';

const runId = z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/);

/** The newest runs (one page), the number of all runs and the run in progress. */
export const getRuns = query(() => ({ ...runsPage(), active: activeRunId() }));

/** The page of runs after the run `before`, for "show older results". */
export const getOlderRuns = query(runId, (before) => runsPage(before).runs);

export const getRun = query(runId, (id) => {
	const live = getLiveState(id);
	return live ? { ...live, ...runLabel(id) } : readRunState(id);
});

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

export const startTestRun = command(
	z.object({
		files: z.array(z.string().max(500)).max(MAX_FILES).optional(),
		grep: z.string().max(200).optional(),
		headed: z.boolean().optional(),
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
	async ({ process, ...asked }) => {
		const chosen = process && testsOfLinks(process.model, process.step);
		const input = chosen ? { ...asked, files: chosen.files } : asked;
		// The healer runs the test it repairs itself; a run beside it would share the browser's
		// session and the test results folder; so does the planner with its seed test. And code an
		// AI assistant wrote runs only after a person has read it.
		const headed = showsBrowser(input.headed, authMode() !== 'off');
		const result = await startRun({ ...input, headed }, () => runGate());
		if (!result.ok) error(409, result.error);
		await recordActivity({
			key: 'runStarted',
			...(chosen
				? { about: chosen.about, tests: chosen.files.length }
				: input.files?.length
					? { files: input.files.join(', ').slice(0, 300) }
					: {})
		});
		await getRuns().refresh();
		return { id: result.id };
	}
);

export const stopTestRun = command(runId, async (id) => {
	const stopped = stopRun(id);
	if (stopped) await recordActivity({ key: 'runStopped', id });
	return { stopped };
});
