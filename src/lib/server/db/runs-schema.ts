import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { RunStatus, RunTest, TestStatus } from '#lib/shared/types.js';

/**
 * The run history (lib/server/runs-store.ts). The log, the Playwright report, screenshots, videos
 * and traces stay files in the run's directory (<data dir>/runs/<id>).
 */
export const run = sqliteTable(
	'run',
	{
		id: text('id').primaryKey(),
		startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
		finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
		status: text('status').$type<RunStatus>().notNull(),
		files: text('files', { mode: 'json' }).$type<string[]>().notNull(),
		grep: text('grep'),
		/** The landscape it ran on (systems.json, `targets`); none for each system's first target. */
		target: text('target'),
		/** The commit checked out in the test project as the run started (tests-git.ts), and the files that differed from it. */
		testsCommit: text('tests_commit'),
		testsChanged: text('tests_changed', { mode: 'json' }).$type<string[]>(),
		total: integer('total').notNull(),
		passed: integer('passed').notNull(),
		failed: integer('failed').notNull(),
		skipped: integer('skipped').notNull(),
		exitCode: integer('exit_code'),
		/** What a person called the run, and their note on it, to hand its result over. */
		name: text('name'),
		note: text('note'),
		/** The run whose failed tests this one ran again ("Run failed again"). */
		repeats: text('repeats'),
		/** The saved test set it ran (sap-tests/test-sets.json): its id, and its name then. */
		testSet: text('test_set'),
		testSetName: text('test_set_name'),
		/** When the retention rules deleted the report, screenshots, videos and traces. */
		artifactsRemovedAt: integer('artifacts_removed_at', { mode: 'timestamp_ms' }),
		/** When the retention rules left nothing more to delete: no steps, error messages or log. */
		detailsRemovedAt: integer('details_removed_at', { mode: 'timestamp_ms' })
	},
	(t) => [
		index('run_started_at').on(t.startedAt),
		index('run_repeats').on(t.repeats),
		index('run_test_set').on(t.testSet)
	]
);

/**
 * One test of a finished run. The columns are what the reliability table and the retention rules
 * read for every run; `result` is the whole test with its steps, read when the run is opened.
 */
export const runTest = sqliteTable(
	'run_test',
	{
		runId: text('run_id')
			.notNull()
			.references(() => run.id, { onDelete: 'cascade' }),
		/** The test's place in the run, for the order it is shown in. */
		position: integer('position').notNull(),
		key: text('key').notNull(),
		file: text('file').notNull(),
		title: text('title').notNull(),
		status: text('status').$type<TestStatus>(),
		/** A sign-in, which is no flow. */
		setup: integer('setup', { mode: 'boolean' }).notNull(),
		/** Where the test failed (`file:line`). */
		failedAt: text('failed_at'),
		/** The retention rules deleted its steps and error message. */
		detailsRemoved: integer('details_removed', { mode: 'boolean' }).notNull(),
		result: text('result', { mode: 'json' }).$type<RunTest>().notNull()
	},
	(t) => [primaryKey({ columns: [t.runId, t.position] })]
);

/**
 * Runs that wait for their turn (lib/server/run-queue.ts): a person's start that could not run
 * yet, as no place was free, a run on the same system was going, or the healer or the planner
 * worked. When its turn comes it starts and leaves the queue; it then has its row in `run`.
 */
export const runQueue = sqliteTable(
	'run_queue',
	{
		id: text('id').primaryKey(),
		queuedAt: integer('queued_at', { mode: 'timestamp_ms' }).notNull(),
		/** As startTestRun was given them: relative to tests/, none for every test. */
		files: text('files', { mode: 'json' }).$type<string[]>().notNull(),
		grep: text('grep'),
		target: text('target'),
		repeats: text('repeats'),
		testSet: text('test_set'),
		testSetName: text('test_set_name'),
		headed: integer('headed', { mode: 'boolean' }).notNull(),
		/** Who started it, with sign-in on: their name to show, and their id to check at its turn. */
		by: text('by'),
		userId: text('user_id'),
		/** Why it did not start when its turn came, in English; it then waits no more. */
		error: text('error')
	},
	(t) => [index('run_queue_queued_at').on(t.queuedAt)]
);
