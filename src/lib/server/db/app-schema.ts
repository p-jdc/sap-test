import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema.js';

/** Invite links (lib/server/auth/store.ts). The token is only in the link; this keeps its hash. */
export const appInvite = sqliteTable('app_invite', {
	tokenHash: text('token_hash').primaryKey(),
	name: text('name').notNull(),
	role: text('role', { enum: ['admin', 'member'] }).notNull(),
	createdBy: text('created_by'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
	usedAt: integer('used_at', { mode: 'timestamp_ms' })
});

/** What people did in the app (Settings → Activity). Never a secret value. */
export const appActivity = sqliteTable('app_activity', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	at: integer('at', { mode: 'timestamp_ms' }).notNull(),
	userId: text('user_id'),
	userName: text('user_name'),
	/** In English: what an older version of the app shows, and what a row from before `event` holds. */
	action: text('action').notNull(),
	detail: text('detail'),
	/** The event as JSON (lib/shared/activity.ts), which the list words in the reader's language. */
	event: text('event')
});

/**
 * Recovery links for admin access (lib/server/auth/auth.ts), made at a start with
 * TEST_APP_RECOVERY=on. Kept after use, so a fixed token cannot be used twice.
 */
export const appRecovery = sqliteTable('app_recovery', {
	tokenHash: text('token_hash').primaryKey(),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
	usedAt: integer('used_at', { mode: 'timestamp_ms' })
});

/**
 * How a person wants the app to look, with sign-in on: it follows them to another browser. No row
 * means they have not chosen, and their role decides (lib/shared/person-view.ts).
 */
export const appPersonView = sqliteTable('app_person_view', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	technical: integer('technical', { mode: 'boolean' }).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});

/**
 * The language a person chose for the app, with sign-in on: it follows them to another browser. No
 * row means they have not chosen, and the browser's choice stays.
 */
export const appPersonLanguage = sqliteTable('app_person_language', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	language: text('language').notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});

/**
 * The landscape a person last chose to run on (systems.json, `targets`), so another browser starts
 * with it too. An id systems.json no longer has is ignored where it is read.
 */
export const appPersonTarget = sqliteTable('app_person_target', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	target: text('target').notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});
