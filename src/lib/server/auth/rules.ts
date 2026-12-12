import { z } from 'zod';
import type { Store } from './store.js';
import { requestLang } from '../request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/**
 * The app's own rules for Better Auth's endpoints, checked before each of them (auth.ts). Better
 * Auth's defaults allow more than this app means to: a role given as a list (`member,admin`, an
 * admin for Better Auth but a member for the app), people renaming themselves, and admin
 * endpoints the People settings never use.
 */
export interface AuthCall {
	/** The endpoint, without /api/auth: `/admin/set-role`. */
	path: string;
	body: unknown;
	/** Asked over HTTP by a browser or script, not by the app's own server code. */
	direct: boolean;
	/** How long ago the asking session signed in; null without a session. */
	sessionAgeMs: number | null;
}

export interface Refusal {
	status: 'FORBIDDEN' | 'BAD_REQUEST';
	message: string;
}

/**
 * A signed-in person adds a passkey, or invites an admin, only shortly after signing in: a
 * taken-over session can then neither keep a passkey nor make itself a new admin account.
 */
export const FRESH_SESSION_MS = 10 * 60_000;

/**
 * Why an invite is refused, or null. An admin invite needs a fresh sign-in, as adding a passkey
 * does; a session whose age is not known counts as old. Member invites need none.
 */
export function inviteRefusal(
	role: 'admin' | 'member',
	sessionAgeMs: number | null
): string | null {
	if (role !== 'admin') return null;
	return sessionAgeMs !== null && sessionAgeMs <= FRESH_SESSION_MS
		? null
		: say().freshForAdminInvite;
}

/** What the People settings call (people.remote.ts). Every other admin endpoint is refused. */
const ADMIN_CALLS = new Set([
	'/admin/set-role',
	'/admin/ban-user',
	'/admin/unban-user',
	'/admin/remove-user'
]);

const PASSKEY_REGISTRATION = new Set([
	'/passkey/generate-register-options',
	'/passkey/verify-registration'
]);

/** The two fields the rules read; what they hold is checked below. */
const Target = z.object({ userId: z.unknown().optional(), role: z.unknown().optional() });

/** The refusals below, in the language of the person asking (request-lang.ts). */
const say = () => texts(requestLang()).server.auth;
const forbidden = (message: string): Refusal => ({ status: 'FORBIDDEN', message });
const bad = (message: string): Refusal => ({ status: 'BAD_REQUEST', message });

/** Why a call is refused, or null when it may go on to Better Auth's own checks. */
export function refusal(store: Store, call: AuthCall): Refusal | null {
	const { path, body } = call;
	// The name is the one an admin invited (or the first admin typed); the activity log shows it.
	if (path === '/update-user') return forbidden(say().namesFixed);
	if (PASSKEY_REGISTRATION.has(path)) {
		return call.sessionAgeMs !== null && call.sessionAgeMs > FRESH_SESSION_MS
			? forbidden(say().freshForPasskey)
			: null;
	}
	if (!path.startsWith('/admin/')) return null;
	// Only through the People settings, whose commands run one at a time: two admins cannot take
	// each other's role in the same moment.
	if (call.direct || !ADMIN_CALLS.has(path)) return forbidden(say().usePeople);
	if (path === '/admin/unban-user') return null;

	const { userId, role } = Target.safeParse(body).data ?? {};
	if (typeof userId !== 'string') return bad(say().noPerson);
	if (path === '/admin/set-role' && role !== 'admin' && role !== 'member')
		return bad(say().roleValues);
	// The last admin who can sign in keeps the role and the access; a blocked admin does not count.
	const target = store.people().find((p) => p.id === userId);
	const loses = path !== '/admin/set-role' || role !== 'admin';
	if (target?.role === 'admin' && !target.blocked && loses && store.activeAdminCount() <= 1)
		return bad(path === '/admin/set-role' ? say().lastAdminRole : say().lastAdminAccess);
	return null;
}
