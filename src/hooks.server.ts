import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { isAuthPath } from 'better-auth/svelte-kit';
import {
	authMode,
	crossSiteWrite,
	exposureProblem,
	isPublicPath,
	localPeer,
	signedOutResponse
} from '#lib/server/auth/policy.js';
import { withPeer } from '#lib/server/auth/peer.js';
import { backupFromEnv, startBackups } from '#lib/server/db/backup.js';
import { configuredHosts, hostAllowed, namedHost } from '#lib/server/host-check.js';
import { oldLayoutProblem } from '#lib/server/paths.js';
import { withRequestLang } from '#lib/server/request-lang.js';
import { applyRetention } from '#lib/server/runs-store.js';
import { LANGUAGE_COOKIE } from '#lib/shared/i18n/lang.js';

const allowed = configuredHosts();
const mode = authMode();
const clientIpHeader = process.env.TEST_APP_CLIENT_IP_HEADER?.trim().toLowerCase() || undefined;

/** Loaded only with sign-in on: it needs Bun's SQLite, which the Node unit tests do not have. */
const signIn = () => import('#lib/server/auth/auth.js').then((m) => m.signIn());

const DAY = 24 * 60 * 60 * 1000;

/**
 * The retention rules go by age, so they are applied when the app starts and once a day, not only
 * after a run: an app nobody runs tests in must still let go of old traces.
 */
function tidy() {
	try {
		applyRetention();
	} catch (e) {
		console.error('Could not apply the retention rules to the run history:', e);
	}
}

export const init: ServerInit = async () => {
	const backup = backupFromEnv();
	const problem =
		exposureProblem(mode) ??
		oldLayoutProblem() ??
		(backup && 'problem' in backup ? backup.problem : null);
	if (problem) throw new Error(problem);
	if (mode === 'passkey') await signIn();
	tidy();
	// unref: the timer alone must not keep the process alive.
	setInterval(tidy, DAY).unref();
	// After tidy: the first backup then holds the run history as the retention rules left it.
	if (backup && !('problem' in backup)) startBackups(backup);
};

/** Refuses requests sent to a host name the app does not know (see host-check.ts). */
const checkHost: Handle = ({ event, resolve }) => {
	// HTTP/2 has no Host header; the URL's host then comes from the request's authority.
	const host = event.request.headers.get('host') ?? event.url.host;
	if (!hostAllowed(host, allowed))
		return refused(
			'This host name is not allowed. Open the app as localhost, or add the name to TEST_APP_ALLOWED_HOSTS.'
		);
	return resolve(event);
};

const refused = (text: string) =>
	new Response(text, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/**
 * Without sign-in the app answers this computer only, whatever address the server was started on
 * (`exposureProblem` reads HOST, which `vite dev --host` or a container's own start command never
 * set). The sender's address is the one thing a request cannot choose.
 */
const checkPeer: Handle = ({ event, resolve }) => {
	if (mode !== 'off') return resolve(event);
	let address: string | undefined;
	try {
		address = event.getClientAddress();
	} catch {
		address = undefined;
	}
	if (!localPeer(address))
		return refused(
			'Without sign-in the app answers only requests from the computer it runs on. Set TEST_APP_AUTH=passkey to use it over the network (see the README).'
		);
	return resolve(event);
};

/** Refuses a change sent by a page of another site, under `vite dev` too (see crossSiteWrite). */
const checkOrigin: Handle = ({ event, resolve }) => {
	if (crossSiteWrite(event.request.method, event.url.origin, event.request.headers))
		return refused('This request comes from another site and was refused.');
	return resolve(event);
};

/**
 * Headers for every answer. The page's Content-Security-Policy comes from SvelteKit
 * (vite.config.ts); these cover what it leaves out and the answers that are not pages.
 */
const secureHeaders: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	const set = (name: string, value: string) => {
		if (!response.headers.has(name)) response.headers.set(name, value);
	};
	try {
		set('x-content-type-options', 'nosniff');
		set('referrer-policy', 'no-referrer');
		// A run's trace viewer shows its snapshots in frames of its own; nothing else is framed.
		set('x-frame-options', event.url.pathname.startsWith('/runs/') ? 'SAMEORIGIN' : 'DENY');
		if (event.url.protocol === 'https:' && namedHost(event.url.hostname))
			set('strict-transport-security', 'max-age=31536000; includeSubDomains');
	} catch {
		// A response whose headers cannot be changed (a redirect made by fetch) goes out as it is.
	}
	return response;
};

/**
 * With sign-in on: every request but the sign-in page and its calls needs a session. Better Auth
 * answers its own paths (/api/auth/...).
 */
const requireSession: Handle = async ({ event, resolve }) => {
	if (mode === 'off') return resolve(event);
	const { auth, store } = await signIn();
	const session = await auth.api.getSession({ headers: event.request.headers });
	if (session) {
		const { id, name, email, role } = session.user;
		event.locals.user = { id, name, email, role: role === 'admin' ? 'admin' : 'member' };
		if (event.url.pathname === '/api/auth/sign-out')
			store.record({ id, name }, { key: 'signedOut' });
	} else if (!isPublicPath(event.url.pathname)) {
		return signedOutResponse(event.request, event.url);
	}
	// Better Auth's own paths, with the connection's address for its rate limit (peer.ts).
	if (building || !isAuthPath(event.url.toString(), auth.options)) return resolve(event);
	return auth.handler(withPeer(event.request, () => event.getClientAddress(), clientIpHeader));
};

/** What the server words for this request is in the language its page shows (request-lang.ts). */
const language: Handle = ({ event, resolve }) =>
	withRequestLang(event.cookies.get(LANGUAGE_COOKIE), () => resolve(event));

/**
 * The language around everything, so the refusals of Better Auth have it too. Then the host check: a request to an unknown name gets no further, not even to sign-in. Then
 * where it came from (the computer, the page), then who sent it.
 */
export const handle: Handle = ({ event, resolve }) =>
	[language, secureHeaders, checkHost, checkPeer, checkOrigin, requireSession].reduceRight<
		Parameters<Handle>[0]['resolve']
	>(
		(next, step) => (checked) => Promise.resolve(step({ event: checked, resolve: next })),
		resolve
	)(event);
