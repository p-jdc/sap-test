import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { commitRepair } from '#lib/server/tests-commit.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { markdownHtml } from '#lib/server/markdown.js';
import { sessionInLanguage } from '#lib/shared/session-line.js';
import {
	activeHealing,
	discardRepair,
	healerOn,
	healerProblem,
	healingState,
	repairReviewed,
	repairToRun,
	runGate,
	startHealing,
	stopHealing
} from '#lib/server/healer.js';
import { reviewBlock, settleRepair } from '#lib/server/healer-review.js';
import { startNow } from '#lib/server/run-queue.js';
import { getOpenReviews } from './review.remote.js';
import { getRuns } from './runs.remote.js';

const target = z.object({
	id: z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/),
	testId: z.string().regex(/^[\w-]{1,200}$/)
});

/**
 * Whether the healer can be started here, the test it is working on, and why nothing may run
 * while code an AI assistant wrote has not been read (code other tests load). A member sees that
 * it is busy and why runs wait, which they need for their own runs, but cannot start it.
 */
export const getHealer = query(() => ({
	on: healerOn(),
	problem: isAdmin() ? (healerProblem() ?? null) : texts(requestLang()).server.ai.healerAdminsOnly,
	active: activeHealing(),
	unread: reviewBlock() ?? null
}));

/**
 * What the healer did or is doing for one test of a run: its steps, its report and its changes,
 * which quote the application's screens. Admins only, with sign-in on; a member gets none. The
 * report also comes rendered from its markdown (`reportHtml`, null where it cannot be rendered).
 */
export const getHealing = query(target, ({ id, testId }) => {
	if (!isAdmin()) return null;
	const state = healingState(id, testId);
	// Its activity and its error in the language of the person asking.
	return (
		state && {
			...sessionInLanguage(state, 'healer', requestLang()),
			reportHtml: state.report === undefined ? null : markdownHtml(state.report)
		}
	);
});

/**
 * Admins only, with sign-in on: the healer runs the test with the test users' passwords, changes
 * test code, and sends what it sees to the AI provider.
 */
export const startHealer = command(target, async ({ id, testId }) => {
	requireAdmin();
	const result = await startHealing(id, testId);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'healerStarted', runId: id, testId });
	await Promise.all([getHealer().refresh(), getHealing({ id, testId }).refresh()]);
});

export const stopHealer = command(target, async ({ id, testId }) => {
	requireAdmin();
	const stopped = stopHealing(id, testId);
	if (stopped) await recordActivity({ key: 'healerStopped', runId: id, testId });
	return { stopped };
});

/**
 * A person has read the repair: it counts as their review, and the repaired test runs like any
 * run. Until then its files run nowhere (healer-review.ts). Their name goes into the test's comment.
 */
export const runRepairedTest = command(target, async ({ id, testId }) => {
	requireAdmin();
	const repair = repairToRun(id, testId);
	if (!repair.ok) error(409, repair.error);
	const result = await startNow(
		{ files: [repair.file], grep: repair.title.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&') },
		() => runGate({ runId: id, testId })
	);
	// Only a run that starts settles the review: a refused one leaves the repair unread.
	if (!result.ok) error(409, result.error);
	settleRepair(id, testId);
	repairReviewed(id, testId, repair.files, currentUser()?.name);
	await recordActivity({ key: 'repairRan', runId: id, testId });
	await commitRepair(repair.file, repair.files);
	await Promise.all([getHealing({ id, testId }).refresh(), getOpenReviews().refresh()]);
	// As startTestRun does: the run page watches the run live once the list names it as running.
	await Promise.all([getRuns().refresh(), getHealer().refresh()]);
	return { id: result.id };
});

export const discardHealerRepair = command(target, async ({ id, testId }) => {
	requireAdmin();
	const result = discardRepair(id, testId);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'repairDiscarded', runId: id, testId });
	await Promise.all([getHealing({ id, testId }).refresh(), getOpenReviews().refresh()]);
});
