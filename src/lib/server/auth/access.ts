import { error } from '@sveltejs/kit';
import { getRequestEvent } from '$app/server';
import { authMode } from './policy.js';
import { requestLang } from '../request-lang.js';
import type { ActivityEvent } from '#lib/shared/activity.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/**
 * Who is asking, for remote functions. With sign-in off the app is reached from this computer
 * only (policy.ts), and its one user may do everything.
 */
export function currentUser(): App.Locals['user'] | undefined {
	return getRequestEvent().locals.user;
}

/** Whether an admin is asking; with sign-in off, the app's one user is. */
export function isAdmin(): boolean {
	return authMode() === 'off' || currentUser()?.role === 'admin';
}

/** Stops a request from anyone but an admin, when sign-in is on. */
export function requireAdmin() {
	if (!isAdmin()) error(403, texts(requestLang()).server.auth.adminOnly);
}

/**
 * Notes an action in the activity log (Settings), with sign-in on: an event, which the list words
 * in the reader's language, or English text for the technical pages. Never pass a secret value.
 */
export async function recordActivity(what: ActivityEvent | string, detail?: string) {
	if (authMode() === 'off') return;
	const { signIn } = await import('./auth.js');
	(await signIn()).store.record(currentUser() ?? null, what, detail);
}
