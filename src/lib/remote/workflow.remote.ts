import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import {
	approvePlan,
	cancelWorkflow,
	listWorkflows,
	planAgain,
	startWorkflow,
	workflow
} from '#lib/server/workflow.js';
import { workflowTitle } from '#lib/shared/workflow.js';
import { getPlan, getPlanner } from './planner.remote.js';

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
		await recordActivity({
			key: 'workflowStarted',
			source: started?.source ?? input.source,
			what: (started ? workflowTitle(started) : '').slice(0, 300)
		});
		await Promise.all([getWorkflows().refresh(), getPlanner().refresh()]);
		return { id: result.id };
	}
);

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
		await recordActivity({ key: 'workflowSentBack', plan: now?.plan ?? id });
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
