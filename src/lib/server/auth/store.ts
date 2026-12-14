import { and, count, desc, eq, gt, isNull, notInArray, or, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { activityText, isActivityEvent, type ActivityEvent } from '#lib/shared/activity.js';
import { isLang, type Lang } from '#lib/shared/i18n/lang.js';
import type { AppDatabase } from '../db/database.js';
import {
	appActivity,
	appInvite,
	appPersonLanguage,
	appPersonTarget,
	appPersonView,
	appRecovery,
	passkey,
	session,
	user
} from '../db/schema.js';

/**
 * The app's own sign-in data next to Better Auth's tables: invites and the activity log, plus
 * read-only views of Better Auth's people for Settings. Queries on Bun's SQLite run synchronously,
 * so a check and its write (using up an invite) cannot interleave with another request's.
 */
export type Role = 'admin' | 'member';

export interface Person {
	id: string;
	name: string;
	role: Role;
	createdAt: string;
	passkeys: number;
	lastSignIn: string | null;
	/** Blocked by an admin (the admin plugin's ban): cannot sign in until unblocked. */
	blocked: boolean;
}

/** An invite nobody has used yet. `id` names it for revoking; it is not the link's token. */
export interface PendingInvite {
	id: string;
	name: string;
	role: Role;
	/** The admin who made it; null when that person was removed since. */
	createdBy: string | null;
	createdAt: string;
	expiresAt: string;
}

export interface ActivityEntry {
	at: string;
	who: string | null;
	/** The line in the reader's language; a row from before events were kept, in English. */
	what: string;
}

/** An invite link is good for one passkey, for this long. */
const INVITE_HOURS = 72;

/** A recovery link is good for one passkey, for this long after the start that made it. */
const RECOVERY_MINUTES = 60;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function openStore(db: AppDatabase) {
	return {
		userCount(): number {
			return db.select({ n: count() }).from(user).get()?.n ?? 0;
		},

		/** Admins who can sign in: a blocked admin does not count (the last-admin rule). */
		activeAdminCount(): number {
			return (
				db
					.select({ n: count() })
					.from(user)
					.where(and(eq(user.role, 'admin'), or(isNull(user.banned), eq(user.banned, false))))
					.get()?.n ?? 0
			);
		},

		/**
		 * Makes every role that is not exactly `admin` or `member` a member, and returns whose it
		 * was. Better Auth reads a role as a comma-separated list (`member,admin` is an admin there),
		 * while the app compares the whole text, so only the two plain values may be stored.
		 */
		normalizeRoles(): string[] {
			return db
				.update(user)
				.set({ role: 'member' })
				.where(or(isNull(user.role), notInArray(user.role, ['admin', 'member'])))
				.returning({ name: user.name })
				.all()
				.map((r) => r.name);
		},

		/** A new invite; the token is in the link only, the store keeps its hash. */
		createInvite(name: string, role: Role, createdBy: string | null) {
			const token = randomBytes(24).toString('base64url');
			const now = new Date();
			const expiresAt = new Date(now.getTime() + INVITE_HOURS * 3_600_000);
			const id = hash(token);
			db.insert(appInvite)
				.values({ tokenHash: id, name, role, createdBy, createdAt: now, expiresAt })
				.run();
			return { id, token, expiresAt: expiresAt.toISOString() };
		},

		/** The invite behind a link, while it is unused and not expired. */
		invite(token: string): { name: string; role: Role } | null {
			return (
				db
					.select({ name: appInvite.name, role: appInvite.role })
					.from(appInvite)
					.where(
						and(
							eq(appInvite.tokenHash, hash(token)),
							isNull(appInvite.usedAt),
							gt(appInvite.expiresAt, new Date())
						)
					)
					.get() ?? null
			);
		},

		/** Uses up an invite; false when it was used or expired in the meantime. */
		useInvite(token: string): boolean {
			const used = db
				.update(appInvite)
				.set({ usedAt: new Date() })
				.where(
					and(
						eq(appInvite.tokenHash, hash(token)),
						isNull(appInvite.usedAt),
						gt(appInvite.expiresAt, new Date())
					)
				)
				.returning({ tokenHash: appInvite.tokenHash })
				.all();
			return used.length === 1;
		},

		/** The invites that still work, newest first. */
		invites(): PendingInvite[] {
			return db
				.select({
					id: appInvite.tokenHash,
					name: appInvite.name,
					role: appInvite.role,
					createdBy: user.name,
					createdAt: appInvite.createdAt,
					expiresAt: appInvite.expiresAt
				})
				.from(appInvite)
				.leftJoin(user, eq(user.id, appInvite.createdBy))
				.where(and(isNull(appInvite.usedAt), gt(appInvite.expiresAt, new Date())))
				.orderBy(desc(appInvite.createdAt))
				.all()
				.map((r) => ({
					id: r.id,
					name: r.name,
					role: r.role,
					createdBy: r.createdBy,
					createdAt: r.createdAt.toISOString(),
					expiresAt: r.expiresAt.toISOString()
				}));
		},

		/** Ends an unused invite; its name and role, or null when it was used, expired or revoked. */
		revokeInvite(id: string): { name: string; role: Role } | null {
			return (
				db
					.update(appInvite)
					.set({ usedAt: new Date() })
					.where(
						and(
							eq(appInvite.tokenHash, id),
							isNull(appInvite.usedAt),
							gt(appInvite.expiresAt, new Date())
						)
					)
					.returning({ name: appInvite.name, role: appInvite.role })
					.all()[0] ?? null
			);
		},

		/**
		 * Ends the unused invites a person made, when they are removed, blocked or no admin any
		 * more: a link they kept would bring them back. Returns how many.
		 */
		revokeInvitesBy(userId: string): number {
			return db
				.update(appInvite)
				.set({ usedAt: new Date() })
				.where(
					and(
						eq(appInvite.createdBy, userId),
						isNull(appInvite.usedAt),
						gt(appInvite.expiresAt, new Date())
					)
				)
				.returning({ tokenHash: appInvite.tokenHash })
				.all().length;
		},

		/**
		 * Opens a recovery link. A token is good for the hour after the start that first opened it
		 * and for one use: a later start with the same (fixed) token does not give it another hour.
		 * False when it was used or that hour is over.
		 */
		openRecovery(token: string): { opened: boolean; expiresAt: Date } {
			const now = new Date();
			db.insert(appRecovery)
				.values({
					tokenHash: hash(token),
					createdAt: now,
					expiresAt: new Date(now.getTime() + RECOVERY_MINUTES * 60_000)
				})
				.onConflictDoNothing()
				.run();
			const row = db
				.select({ expiresAt: appRecovery.expiresAt, usedAt: appRecovery.usedAt })
				.from(appRecovery)
				.where(eq(appRecovery.tokenHash, hash(token)))
				.get();
			const expiresAt = row?.expiresAt ?? now;
			return { opened: !!row && row.usedAt === null && expiresAt > now, expiresAt };
		},

		/** Whether a recovery link is unused and not expired. */
		recoveryValid(token: string): boolean {
			return !!db
				.select({ tokenHash: appRecovery.tokenHash })
				.from(appRecovery)
				.where(
					and(
						eq(appRecovery.tokenHash, hash(token)),
						isNull(appRecovery.usedAt),
						gt(appRecovery.expiresAt, new Date())
					)
				)
				.get();
		},

		/** Uses up a recovery link; false when it was used or expired in the meantime. */
		useRecovery(token: string): boolean {
			const used = db
				.update(appRecovery)
				.set({ usedAt: new Date() })
				.where(
					and(
						eq(appRecovery.tokenHash, hash(token)),
						isNull(appRecovery.usedAt),
						gt(appRecovery.expiresAt, new Date())
					)
				)
				.returning({ tokenHash: appRecovery.tokenHash })
				.all();
			return used.length === 1;
		},

		people(): Person[] {
			return db
				.select({
					id: user.id,
					name: user.name,
					role: user.role,
					createdAt: user.createdAt,
					banned: user.banned,
					passkeys: sql<number>`(SELECT count(*) FROM ${passkey} WHERE ${passkey.userId} = ${user.id})`,
					lastSignIn: sql<
						number | null
					>`(SELECT max(${session.createdAt}) FROM ${session} WHERE ${session.userId} = ${user.id})`
				})
				.from(user)
				.orderBy(user.createdAt)
				.all()
				.map((r) => ({
					id: r.id,
					name: r.name,
					role: r.role === 'admin' ? 'admin' : 'member',
					createdAt: r.createdAt.toISOString(),
					passkeys: r.passkeys,
					lastSignIn: r.lastSignIn === null ? null : new Date(r.lastSignIn).toISOString(),
					blocked: r.banned === true
				}));
		},

		/** Whether this person chose "Technical details", or undefined when they never chose. */
		technical(userId: string): boolean | undefined {
			return db
				.select({ technical: appPersonView.technical })
				.from(appPersonView)
				.where(eq(appPersonView.userId, userId))
				.get()?.technical;
		},

		setTechnical(userId: string, technical: boolean) {
			const updatedAt = new Date();
			db.insert(appPersonView)
				.values({ userId, technical, updatedAt })
				.onConflictDoUpdate({ target: appPersonView.userId, set: { technical, updatedAt } })
				.run();
		},

		/** The language this person chose, or undefined when they never chose or it is unknown. */
		language(userId: string): Lang | undefined {
			const stored = db
				.select({ language: appPersonLanguage.language })
				.from(appPersonLanguage)
				.where(eq(appPersonLanguage.userId, userId))
				.get()?.language;
			return isLang(stored) ? stored : undefined;
		},

		setLanguage(userId: string, language: Lang) {
			const updatedAt = new Date();
			db.insert(appPersonLanguage)
				.values({ userId, language, updatedAt })
				.onConflictDoUpdate({ target: appPersonLanguage.userId, set: { language, updatedAt } })
				.run();
		},

		/** The landscape this person last ran on, or undefined when they never chose one. */
		target(userId: string): string | undefined {
			return db
				.select({ target: appPersonTarget.target })
				.from(appPersonTarget)
				.where(eq(appPersonTarget.userId, userId))
				.get()?.target;
		},

		setTarget(userId: string, target: string) {
			const updatedAt = new Date();
			db.insert(appPersonTarget)
				.values({ userId, target, updatedAt })
				.onConflictDoUpdate({ target: appPersonTarget.userId, set: { target, updatedAt } })
				.run();
		},

		/**
		 * Notes what someone did. An event is kept with its English line, for an older version of the
		 * app; text is for the technical pages (Mock PLC, IDoc, OData), which stay English.
		 */
		record(
			who: { id: string; name: string } | null,
			what: ActivityEvent | string,
			detail?: string
		) {
			const said =
				typeof what === 'string'
					? { action: what, detail: detail ?? null, event: null }
					: { action: activityText(what, 'en'), detail: null, event: JSON.stringify(what) };
			db.insert(appActivity)
				.values({ at: new Date(), userId: who?.id ?? null, userName: who?.name ?? null, ...said })
				.run();
		},

		/** The latest entries, newest first, worded in `lang` where the row keeps its event. */
		activity(lang: Lang = 'en', limit = 200): ActivityEntry[] {
			return db
				.select()
				.from(appActivity)
				.orderBy(desc(appActivity.id))
				.limit(limit)
				.all()
				.map((r) => ({
					at: r.at.toISOString(),
					who: r.userName,
					what: worded(r, lang) ?? (r.detail ? `${r.action}: ${r.detail}` : r.action)
				}));
		}
	};
}

export type Store = ReturnType<typeof openStore>;

/**
 * A row's line from its event, in `lang`; undefined for a row without one, or with one this version
 * does not read as it was meant: a key it lacks, or values it cannot word (an assistant it does
 * not know), which its English wording then does not match the English stored with it. Such a
 * row shows that English. So does a row whose English this version words differently, and one
 * whose wording in `lang` fails on such a value (an assistant without German words).
 */
function worded(row: { action: string; event: string | null }, lang: Lang): string | undefined {
	if (!row.event) return undefined;
	try {
		const event: unknown = JSON.parse(row.event);
		if (!isActivityEvent(event) || activityText(event, 'en') !== row.action) return undefined;
		return activityText(event, lang);
	} catch {
		return undefined;
	}
}
