import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The pull requests the app opened for saved changes (#344, lib/server/changes-store.ts): one row
 * per branch. The branch itself lives in the test project's git repository; this is what git does
 * not hold: the pull request's number and address, and its state as last read from GitHub.
 */
export const testProposal = sqliteTable('test_proposal', {
	/** The branch the app made for the change, e.g. tests/20261217-143005-create-order. */
	branch: text('branch').primaryKey(),
	/** The commit that was proposed. */
	commit: text('commit').notNull(),
	number: integer('number').notNull(),
	url: text('url').notNull(),
	/** The branch the pull request goes to. */
	base: text('base').notNull(),
	state: text('state', { enum: ['open', 'merged', 'closed'] }).notNull(),
	proposedAt: integer('proposed_at', { mode: 'timestamp_ms' }).notNull(),
	/** The name of the person who proposed it, with sign-in on. */
	proposedBy: text('proposed_by'),
	/** When the state was last read from GitHub. */
	checkedAt: integer('checked_at', { mode: 'timestamp_ms' }).notNull()
});
