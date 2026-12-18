import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { commitGenerated, commitRepair } from '#lib/server/tests-commit.js';
import { repairReviewed, repairToRun, runGate } from '#lib/server/healer.js';
import { GENERATED, settleRepair } from '#lib/server/healer-review.js';
import { generatedToRun, settleGenerated } from '#lib/server/planner.js';
import { startNow } from '#lib/server/run-queue.js';
import {
	approvePlan,
	cancelWorkflow,
	closeWorkflow,
	finishRecording,
	leaveQueue,
	listWorkflows,
	openWorkflows,
	noteRepair,
	noteRun,
	planAgain,
	recordTests,
	repairOf,
	retryOf,
	startWorkflow,
	testsToRead,
	workflow,
	workflowTestData,
	writeTests
} from '#lib/server/workflow.js';
import { workflowTitle } from '#lib/shared/workflow.js';
import { getHealer, getHealing } from './healer.remote.js';
import { getPlan, getPlanner, getPlanning } from './planner.remote.js';
import { getOpenReviews } from './review.remote.js';
import { getRuns } from './runs.remote.js';

const workflowId = z.string().regex(/^[0-9a-f]{12}$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const failedTest = z.string().regex(/^[\w-]{1,200}$/);

/**
 * The workflows. Like the planner's sessions they quote the application's screens: with sign-in
 * on they are an admin's to see, and a member gets an empty list.
 */
export const getWorkflows = query(() => (isAdmin() ? listWorkflows() : []));

/**
 * The workflows that may wait for a person, for the inbox on Home: also one that is too old for
 * the list above. Admins only, like the list.
 */
export const getOpenWorkflows = query(() => (isAdmin() ? openWorkflows() : []));

/** One workflow, as it stands now. Admins only. */
export const getWorkflow = query(workflowId, (id) => (isAdmin() ? (workflow(id) ?? null) : null));

/**
 * The test data the workflow's plan needs: per key whether the catalog has it and whether the
 * values file has it. Never a value.
 */
export const getWorkflowTestData = query(workflowId, (id) =>
	isAdmin() ? workflowTestData(id) : null
);

/** After a workflow changed: what the pages show of it and of the planner. */
const changed = (id: string) =>
	Promise.all([
		getWorkflow(id).refresh(),
		getWorkflowTestData(id).refresh(),
		getWorkflows().refresh(),
		getOpenWorkflows().refresh(),
		getPlanner().refresh()
	]);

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
		const result = await startWorkflow(input, currentUser()?.name, currentUser()?.id);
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
		await Promise.all([
			getWorkflows().refresh(),
			getOpenWorkflows().refresh(),
			getPlanner().refresh()
		]);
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
			currentUser()?.name,
			undefined,
			currentUser()?.id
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
	const result = await writeTests(id, currentUser()?.name, undefined, currentUser()?.id);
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
		const result = await startNow({ files: tests.files }, () =>
			runGate({ runId: session, testId: GENERATED })
		);
		// Only a run that starts settles the review: a refused one leaves the tests unread.
		if (!result.ok) error(409, result.error);
		const settled = settleGenerated(session, 'run', read, currentUser()?.name);
		noteRun(id, result.id);
		await recordActivity({ key: 'generatedRan', id: session, files: tests.files.join(', ') });
		if (settled.ok) await commitGenerated(settled.files);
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

/**
 * A person has read the healer's repair of a test that failed in the run of a workflow's tests,
 * and runs it. It is the review of the repair (healer.remote.ts, runRepairedTest): its files run
 * nowhere before it. The workflow notes the run: a test that passes there no longer fails.
 */
export const runWorkflowRepair = command(
	z.object({ id: workflowId, testId: failedTest }),
	async ({ id, testId }) => {
		requireAdmin();
		const target = repairOf(id, testId);
		if (!target.ok) error(409, target.error);
		const at = { runId: target.run, testId: target.testId };
		const repair = repairToRun(at.runId, at.testId);
		if (!repair.ok) error(409, repair.error);
		const result = await startNow({ files: [repair.file], grep: only(repair.title) }, () =>
			runGate(at)
		);
		// Only a run that starts settles the review: a refused one leaves the repair unread.
		if (!result.ok) error(409, result.error);
		settleRepair(at.runId, at.testId);
		repairReviewed(at.runId, at.testId, repair.files, currentUser()?.name);
		noteRepair(id, testId, result.id);
		await recordActivity({ key: 'repairRan', ...at });
		await commitRepair(repair.file, repair.files);
		await Promise.all([
			changed(id),
			getHealing({ id: at.runId, testId: at.testId }).refresh(),
			getHealer().refresh(),
			getOpenReviews().refresh(),
			getRuns().refresh()
		]);
		return { id: result.id };
	}
);

/** The title of a test as the filter of a run that runs only it. */
const only = (title: string) => title.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A test of a workflow that still fails runs again as it is now, like any run: code nobody has
 * read holds it up as it holds up every run. The workflow notes the run.
 */
export const runWorkflowTestAgain = command(
	z.object({ id: workflowId, testId: failedTest }),
	async ({ id, testId: test }) => {
		requireAdmin();
		const retry = retryOf(id, test);
		if (!retry.ok) error(409, retry.error);
		const result = await startNow({ files: [retry.file], grep: only(retry.title) }, () =>
			runGate()
		);
		if (!result.ok) error(409, result.error);
		noteRepair(id, test, result.id);
		await recordActivity({ key: 'runStarted', files: retry.file });
		await Promise.all([changed(id), getHealer().refresh(), getRuns().refresh()]);
		return { id: result.id };
	}
);

/** A person finishes a workflow whose tests still fail, as it is. */
export const finishWorkflowAsItIs = command(workflowId, async (id) => {
	requireAdmin();
	const result = closeWorkflow(id, currentUser()?.name);
	if (!result.ok) error(409, result.error);
	await recordActivity({ key: 'workflowClosed', plan: workflow(id)?.plan ?? id });
	await changed(id);
});
