import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { runBlocker } from '#lib/server/healer.js';
import { GENERATED } from '#lib/server/healer-review.js';
import {
	activePlanning,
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
	settleGenerated,
	startGenerating,
	startPlanning,
	stopPlanning
} from '#lib/server/planner.js';
import { startRun } from '#lib/server/runner.js';
import { getHealer } from './healer.remote.js';
import { getRuns } from './runs.remote.js';

const sessionId = z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/);

/** What a member is told instead of the sessions: they show the application's screens. */
const ADMINS_ONLY =
	"Only an admin can use the AI assistants and see their sessions: they show what the application's screens hold.";

/**
 * Whether the planner can be started here, the session it is working on, and the earlier ones.
 * The sessions, their reports and the plans quote the application's screens: with sign-in on they
 * are an admin's to see, like starting one. A member gets the reason, and no error.
 */
export const getPlanner = query(() => {
	const admin = isAdmin();
	return {
		on: plannerOn(),
		problem: admin ? (plannerProblem() ?? null) : ADMINS_ONLY,
		active: admin ? (activePlanning()?.id ?? null) : null,
		sessions: admin ? listPlannings() : [],
		/** The generator, which writes tests from one of the plans. */
		generator: { on: generatorOn(), problem: admin ? (generatorProblem() ?? null) : ADMINS_ONLY },
		plans: admin ? listPlans() : []
	};
});

/** What the planner did or is doing in one session, with the plan it saved. Admins only. */
export const getPlanning = query(sessionId, (id) => {
	if (!isAdmin()) return null;
	const state = planningState(id);
	return state && { state, plan: planText(id), tests: generatedTests(id) };
});

/** A plan of sap-tests/specs to read before tests are written from it, with the hash of its text. */
export const getPlan = query(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}\.plan\.md$/), (name) =>
	isAdmin() ? planToRead(name) : null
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
		await recordActivity('Started the planner', result.flow.slice(0, 300));
		await getPlanner().refresh();
		return { id: result.id };
	}
);

export const stopPlanner = command(sessionId, async (id) => {
	requireAdmin();
	const kind = planningState(id)?.kind;
	const stopped = stopPlanning(id);
	if (stopped)
		await recordActivity(`Stopped the ${kind === 'write' ? 'generator' : 'planner'}`, id);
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
		await recordActivity('Started the generator on a plan they read', result.flow.slice(0, 300));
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
	Promise.all([getPlanning(id).refresh(), getPlanner().refresh(), getHealer().refresh()]);

/**
 * A person has read the tests the generator wrote: it counts as their review, and the tests run
 * like any run. Until then the app runs no test code (healer-review.ts).
 */
export const runGeneratedTests = command(reviewInput, async ({ id, read }) => {
	requireAdmin();
	const tests = generatedToRun(id, read);
	if (!tests.ok) error(409, tests.error);
	const result = await startRun({ files: tests.files }, () =>
		runBlocker({ runId: id, testId: GENERATED })
	);
	// Only a run that starts settles the review: a refused one leaves the tests unread.
	if (!result.ok) error(409, result.error);
	settleGenerated(id, 'run', read);
	await recordActivity('Read and ran tests of the generator', `${id} ${tests.files.join(', ')}`);
	await Promise.all([reviewed(id), getRuns().refresh()]);
	return { id: result.id };
});

/** Read, and kept without a run: for a person who first changes them in an editor. */
export const keepGeneratedTests = command(reviewInput, async ({ id, read }) => {
	requireAdmin();
	const result = settleGenerated(id, 'kept', read);
	if (!result.ok) error(409, result.error ?? 'The tests could not be kept.');
	await recordActivity('Read and kept tests of the generator', id);
	await reviewed(id);
});

export const discardGeneratedTests = command(sessionId, async (id) => {
	requireAdmin();
	const result = discardGenerated(id);
	if (!result.ok) error(409, result.error);
	await recordActivity('Discarded tests of the generator', id);
	await reviewed(id);
	return { kept: result.kept };
});
