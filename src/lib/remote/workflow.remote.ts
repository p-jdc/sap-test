import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { runGate } from '#lib/server/healer.js';
import { GENERATED } from '#lib/server/healer-review.js';
import { generatedToRun, settleGenerated } from '#lib/server/planner.js';
import { startRun } from '#lib/server/runner.js';
import {
	approvePlan,
	cancelWorkflow,
	finishRecording,
	leaveQueue,
	listWorkflows,
	noteRun,
	planAgain,
	recordTests,
	startWorkflow,
	testsToRead,
	workflow,
	writeTests
} from '#lib/server/workflow.js';
import { workflowTitle } from '#lib/shared/workflow.js';
import { getHealer } from './healer.remote.js';
import { getPlan, getPlanner, getPlanning } from './planner.remote.js';
import { getOpenReviews } from './review.remote.js';
import { getRuns } from './runs.remote.js';

const workflowId = z.string().regex(/^[0-9a-f]{12}$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The workflows. Like the planner's sessions they quote the application's screens: with sign-in
 * on they are an admin's to see, and a member gets an empty list.
 */
export const getWorkflows = query(() => (isAdmin() ? listWorkflows() : []));

/** One workflow, as it stands now. Admins only. */
export const getWorkflow = query(workflowId, (id) => (isAdmin() ? (workflow(id) ?? null) : null));

/** After a workflow changed: what the pages show of it and of the planner. */
const changed = (id: string) =>
	Promise.all([getWorkflow(id).refresh(), getWorkflows().refresh(), getPlanner().refresh()]);

const application = {
	system: z.string().max(100).optional(),
	address: z.string().max(2000).optional(),
	goal: z.string().max(4000)
};

/**
 * Admins only, with sign-in on, as for the planner it starts: it clicks through the application
 * with a test user's rights and sends what it sees to the AI provider.
 */
export const startWorkflowFrom = command(
	z.discriminatedUnion('source', [
		z.object({ source: z.enum(['address', 'description']), ...application }),
		/** A plan the person has read: the hash of the text the page showed them. */
		z.object({
			source: z.literal('plan'),
			...application,
			plan: z.string().max(200),
			read: z.literal(true),
			hash
		})
	]),
	async (input) => {
		requireAdmin();
		const result = await startWorkflow(input, currentUser()?.name);
		if (!result.ok) error(409, result.error);
		const started = workflow(result.id);
		await recordActivity(
			result.queued
				? { key: 'workflowQueued', id: result.id }
				: {
						key: 'workflowStarted',
						source: started?.source ?? input.source,
						what: (started ? workflowTitle(started) : '').slice(0, 300)
					}
		);
		await Promise.all([getWorkflows().refresh(), getPlanner().refresh()]);
		return { id: result.id };
	}
);

/** A person takes a workflow out of the queue before its planner or generator has started. */
export const leaveWorkflowQueue = command(workflowId, async (id) => {
	requireAdmin();
	const result = leaveQueue(id);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'workflowUnqueued', id });
	await changed(id);
});

/** A person has read the plan the page showed them (`hash`) and approves it. */
export const approveWorkflowPlan = command(
	z.object({ id: workflowId, read: z.literal(true), hash }),
	async ({ id, hash: read }) => {
		requireAdmin();
		const result = approvePlan(id, read, currentUser()?.name);
		if (!result.ok) error(409, result.error);
		await recordActivity({ key: 'workflowApproved', plan: workflow(id)?.plan ?? id });
		await changed(id);
	}
);

/**
 * The plan goes back to the planner with what the person tells it, or the planner starts again
 * when it saved no plan. With a plan, `hash` is the text the person read.
 */
export const sendWorkflowBack = command(
	z.object({ id: workflowId, note: z.string().max(4000), hash: hash.optional() }),
	async ({ id, note, hash: read }) => {
		requireAdmin();
		const result = await planAgain(
			id,
			{ note, ...(read ? { hash: read } : {}) },
			currentUser()?.name
		);
		if (!result.ok) error(409, result.error);
		const now = workflow(id);
		await recordActivity(
			result.queued
				? { key: 'workflowQueued', id }
				: { key: 'workflowSentBack', plan: now?.plan ?? id }
		);
		await Promise.all([changed(id), ...(now?.plan ? [getPlan(now.plan).refresh()] : [])]);
	}
);

export const cancelWorkflowNow = command(workflowId, async (id) => {
	requireAdmin();
	const result = cancelWorkflow(id);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'workflowCancelled', id });
	await changed(id);
});

/**
 * The generator writes the tests of the approved plan. Admins only, as for the generator it
 * starts: it acts in the application with a test user's rights.
 */
export const writeWorkflowTests = command(workflowId, async (id) => {
	requireAdmin();
	const result = await writeTests(id, currentUser()?.name);
	if (!result.ok) error(409, result.error);
	await recordActivity(
		result.queued
			? { key: 'workflowQueued', id }
			: { key: 'workflowWrites', plan: workflow(id)?.plan ?? id }
	);
	await changed(id);
});

/** The person records the tests themselves. */
export const recordWorkflowTests = command(workflowId, async (id) => {
	requireAdmin();
	const result = recordTests(id);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'workflowRecords', plan: workflow(id)?.plan ?? id });
	await changed(id);
});

/** The tests are recorded: the workflow is done. */
export const finishWorkflowRecording = command(workflowId, async (id) => {
	requireAdmin();
	const result = finishRecording(id, currentUser()?.name);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'workflowRecorded', plan: workflow(id)?.plan ?? id });
	await changed(id);
});

/**
 * A person has read the tests the generator wrote for a workflow, each as the page showed it
 * (`read`), and runs them. It is the review of the generator's session (planner.remote.ts,
 * runGeneratedTests): the tests run nowhere before it. The workflow notes the run.
 */
export const runWorkflowTests = command(
	z.object({ id: workflowId, read: z.record(z.string().max(300), hash) }),
	async ({ id, read }) => {
		requireAdmin();
		const reading = testsToRead(id);
		if (!reading.ok) error(409, reading.error);
		const { session } = reading;
		const tests = generatedToRun(session, read);
		if (!tests.ok) error(409, tests.error);
		const result = await startRun({ files: tests.files }, () =>
			runGate({ runId: session, testId: GENERATED })
		);
		// Only a run that starts settles the review: a refused one leaves the tests unread.
		if (!result.ok) error(409, result.error);
		settleGenerated(session, 'run', read, currentUser()?.name);
		noteRun(id, result.id);
		await recordActivity({ key: 'generatedRan', id: session, files: tests.files.join(', ') });
		await Promise.all([
			changed(id),
			getPlanning(session).refresh(),
			getHealer().refresh(),
			getOpenReviews().refresh(),
			getRuns().refresh()
		]);
		return { id: result.id };
	}
);
