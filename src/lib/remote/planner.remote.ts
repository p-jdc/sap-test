import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { PLANS_DIR } from '#lib/server/planner-rules.js';
import { commitGenerated, commitSaved, fromRepository } from '#lib/server/tests-commit.js';
import { markdownHtml } from '#lib/server/markdown.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { sessionInLanguage } from '#lib/shared/session-line.js';
import type { PlannerState } from '#lib/shared/types.js';
import { runGate } from '#lib/server/healer.js';
import { GENERATED, openReview } from '#lib/server/healer-review.js';
import {
	activePlanning,
	sessionsWait,
	discardGenerated,
	generatedTests,
	generatedToRun,
	generatorOn,
	generatorProblem,
	listPlannings,
	listPlans,
	planText,
	planToRead,
	plannerOn,
	plannerProblem,
	planningState,
	PLAN_MAX,
	savePlan as savePlanFile,
	settleGenerated,
	startGenerating,
	startPlanning,
	stopPlanning
} from '#lib/server/planner.js';
import { startNow } from '#lib/server/run-queue.js';
import { getHealer } from './healer.remote.js';
import { getOpenReviews } from './review.remote.js';
import { getRuns } from './runs.remote.js';

/** A session with its activity and its error in the language of the person asking. */
const inLanguage = (state: PlannerState) =>
	sessionInLanguage(state, state.kind === 'write' ? 'generator' : 'planner', requestLang());

const sessionId = z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/);

/**
 * Whether the planner can be started here, the session it is working on, and the earlier ones.
 * The sessions, their reports and the plans quote the application's screens: with sign-in on they
 * are an admin's to see, like starting one. A member gets the reason, and no error.
 */
export const getPlanner = query(() => {
	const admin = isAdmin();
	// What a member is told instead of the sessions: they show the application's screens.
	const adminsOnly = texts(requestLang()).server.ai.adminsOnly;
	return {
		on: plannerOn(),
		problem: admin ? (plannerProblem() ?? null) : adminsOnly,
		active: admin ? (activePlanning()?.id ?? null) : null,
		/** Whether a start would wait: an AI session, the healer or a run of tests is going. */
		wait: admin && sessionsWait(),
		sessions: admin ? listPlannings().map((state) => inLanguage(state)) : [],
		/** The generator, which writes tests from one of the plans. */
		generator: { on: generatorOn(), problem: admin ? (generatorProblem() ?? null) : adminsOnly },
		plans: admin ? listPlans() : []
	};
});

/**
 * What the planner did or is doing in one session, with the plan it saved. Admins only. Its
 * closing report comes as text and rendered from its markdown (`reportHtml`, null where it cannot
 * be rendered: the page shows the text).
 */
export const getPlanning = query(sessionId, (id) => {
	if (!isAdmin()) return null;
	const state = planningState(id);
	return (
		state && {
			state: inLanguage(state),
			reportHtml: state.report === undefined ? null : markdownHtml(state.report),
			plan: planText(id),
			tests: generatedTests(id),
			asked: askedOf(id)
		}
	);
});

/**
 * A plan of sap-tests/specs to read before tests are written from it, with the hash of its text,
 * and as HTML to show (null where it cannot be rendered: the page shows the text).
 */
const planName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}\.plan\.md$/);

export const getPlan = query(planName, (name) => {
	const plan = isAdmin() ? planToRead(name) : null;
	return plan && { ...plan, html: markdownHtml(plan.text) };
});

/**
 * A person corrected a plan on the page and saves it. Admins only, with sign-in on, like reading
 * it. `hash` is the plan as the page showed it: a plan changed since is not overwritten.
 */
export const savePlan = command(
	z.object({
		name: planName,
		text: z.string().max(PLAN_MAX),
		hash: z.string().regex(/^[0-9a-f]{64}$/)
	}),
	async ({ name, text, hash }) => {
		requireAdmin();
		const result = savePlanFile(name, text, hash);
		if (!result.ok) error(409, result.error);
		await recordActivity({ key: 'planCorrected', name });
		await commitSaved(fromRepository([`${PLANS_DIR}/${name}`]), `Correct plan ${name}`);
		await getPlan(name).refresh();
		return { hash: result.hash };
	}
);

/**
 * Admins only, with sign-in on: the planner clicks through the application with a test user's
 * rights and sends what it sees to the AI provider.
 */
export const startPlanner = command(
	z.object({
		system: z.string().max(100).optional(),
		address: z.string().max(2000).optional(),
		flow: z.string().max(4000),
		/**
		 * A plan to start from, which the planner completes and replaces: the person says they
		 * have read it, with the hash of the text the page showed them.
		 */
		from: z
			.object({
				plan: z.string().max(200),
				read: z.literal(true),
				hash: z.string().regex(/^[0-9a-f]{64}$/)
			})
			.optional()
	}),
	async ({ from, ...input }) => {
		requireAdmin();
		const result = await startPlanning(
			from ? { ...input, plan: from.plan, hash: from.hash } : input
		);
		if (!result.ok) error(409, result.error);
		// The description with passwords masked, as the session keeps it.
		await recordActivity({ key: 'plannerStarted', flow: result.flow.slice(0, 300) });
		await getPlanner().refresh();
		return { id: result.id };
	}
);

export const stopPlanner = command(sessionId, async (id) => {
	requireAdmin();
	const kind = planningState(id)?.kind;
	const stopped = stopPlanning(id);
	if (stopped)
		await recordActivity({
			key: 'sessionStopped',
			who: kind === 'write' ? 'generator' : 'planner',
			id
		});
	return { stopped };
});

/**
 * Admins only, with sign-in on. The generator walks through a plan a person has read and writes
 * its tests; they run only after a person has read them too (runGeneratedTests).
 */
export const startGenerator = command(
	z.object({
		plan: z.string().max(200),
		system: z.string().max(100).optional(),
		address: z.string().max(2000).optional(),
		scenarios: z.string().max(2000).optional(),
		/** The person says they have read the plan: the hash of the text the page showed them. */
		read: z.literal(true),
		hash: z.string().regex(/^[0-9a-f]{64}$/)
	}),
	async (input) => {
		requireAdmin();
		const result = await startGenerating(input);
		if (!result.ok) error(409, result.error);
		await recordActivity({ key: 'generatorStarted', flow: result.flow.slice(0, 300) });
		await getPlanner().refresh();
		return { id: result.id };
	}
);

/**
 * A review: the session, and for each test the person read the hash of the code the page showed
 * them. Code that is not what they read does not count as read.
 */
const reviewInput = z.object({
	id: sessionId,
	read: z.record(z.string().max(300), z.string().regex(/^[0-9a-f]{64}$/))
});

/** After the tests of a session were run, kept or discarded: what the pages show of it. */
const reviewed = (id: string) =>
	Promise.all([
		getPlanning(id).refresh(),
		getPlanner().refresh(),
		getHealer().refresh(),
		getOpenReviews().refresh()
	]);

/** Who asked for a review of a session's tests while they are unread, and when. */
function askedOf(id: string) {
	try {
		return openReview({ runId: id, testId: GENERATED })?.asked ?? null;
	} catch {
		return null;
	}
}

/**
 * A person has read the tests the generator wrote: it counts as their review, and the tests run
 * like any run. Until then they run nowhere in the app (healer-review.ts). With sign-in on, the
 * reader's name goes into their comment.
 */
export const runGeneratedTests = command(reviewInput, async ({ id, read }) => {
	requireAdmin();
	const tests = generatedToRun(id, read);
	if (!tests.ok) error(409, tests.error);
	const result = await startNow({ files: tests.files }, () =>
		runGate({ runId: id, testId: GENERATED })
	);
	// Only a run that starts settles the review: a refused one leaves the tests unread.
	if (!result.ok) error(409, result.error);
	const settled = settleGenerated(id, 'run', read, currentUser()?.name);
	await recordActivity({ key: 'generatedRan', id, files: tests.files.join(', ') });
	if (settled.ok) await commitGenerated(settled.files);
	await Promise.all([reviewed(id), getRuns().refresh()]);
	return { id: result.id };
});

/** Read, and kept without a run: for a person who first changes them in an editor. */
export const keepGeneratedTests = command(reviewInput, async ({ id, read }) => {
	requireAdmin();
	const result = settleGenerated(id, 'kept', read, currentUser()?.name);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'generatedKept', id });
	await commitGenerated(result.files);
	await reviewed(id);
});

export const discardGeneratedTests = command(sessionId, async (id) => {
	requireAdmin();
	const result = discardGenerated(id);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'generatedDiscarded', id });
	await reviewed(id);
	return { kept: result.kept };
});
