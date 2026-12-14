import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type {
	TestsWay,
	WorkflowQueued,
	WorkflowRepair,
	WorkflowRound,
	WorkflowSource
} from '#lib/shared/workflow.js';

/**
 * The workflows (lib/server/workflow.ts): per test case where it comes from, the plan the planner
 * wrote for it, and what a person decided at each approval. The planner's sessions and the plans
 * themselves are kept where they always are (the data folder, sap-tests/specs).
 */
export const appWorkflow = sqliteTable('app_workflow', {
	id: text('id').primaryKey(),
	source: text('source').$type<WorkflowSource>().notNull(),
	/** The id of the system the planner signs in to; null without sign-in. */
	system: text('system'),
	/** The address the planner opens, with passwords masked. */
	address: text('address'),
	/** What to test, in the person's words, with passwords masked. */
	goal: text('goal').notNull(),
	/** The plan's file name in sap-tests/specs, once it is known. */
	plan: text('plan'),
	/** Every start of the planner, the latest last. */
	rounds: text('rounds', { mode: 'json' }).$type<WorkflowRound[]>().notNull(),
	/** The SHA-256 of the plan a person approved. */
	approvedHash: text('approved_hash'),
	approvedBy: text('approved_by'),
	approvedAt: integer('approved_at', { mode: 'timestamp_ms' }),
	cancelledAt: integer('cancelled_at', { mode: 'timestamp_ms' }),
	/** How the tests are written, once a person chose; null again when the plan goes back. */
	way: text('way').$type<TestsWay>(),
	/** Every start of the generator, the latest last. */
	writes: text('writes', { mode: 'json' }).$type<WorkflowRound[]>(),
	/** The run of the tests a person read. */
	run: text('run'),
	/** When the tests were read and run or kept, or recorded. */
	finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
	finishedBy: text('finished_by'),
	/** The runs of repaired tests a person read, per test that failed in `run`, the latest last. */
	repairs: text('repairs', { mode: 'json' }).$type<WorkflowRepair[]>(),
	/** When a person finished the workflow with tests that still fail. */
	closedAt: integer('closed_at', { mode: 'timestamp_ms' }),
	closedBy: text('closed_by'),
	/**
	 * When the run of the tests was seen to have ended with nothing left for a person: no test
	 * that failed and is not repaired. Such a workflow is not looked at again for Home.
	 */
	settledAt: integer('settled_at', { mode: 'timestamp_ms' }),
	/** A start of the planner or the generator that waits until no AI session or run is going. */
	queued: text('queued', { mode: 'json' }).$type<WorkflowQueued>(),
	/** Why that start did not happen when its turn came; gone with the next start. */
	queueError: text('queue_error'),
	createdBy: text('created_by'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull()
});
