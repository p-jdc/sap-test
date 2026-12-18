import { AsyncLocalStorage } from 'node:async_hooks';
import { basename } from 'node:path';
import { error, isHttpError } from '@sveltejs/kit';
import { vi } from 'vitest';

/**
 * Calls remote functions (src/lib/remote/*.remote.ts) in a unit test, as a member, as an admin, or
 * with sign-in off. SvelteKit has no supported way to call one outside a request, so a test file
 * puts this stand-in in place of `$app/server`:
 *
 *     vi.mock('$app/server', async () => (await import('../../test/remote-call.js')).appServer);
 *
 * Each remote function then runs its own code: its input schema (400 when the input does not pass,
 * as SvelteKit answers), its checks and its body, with `getRequestEvent()` giving the request of
 * the caller `callAs` names. Whether a request is signed in at all is the server hook's check
 * (hooks.server.ts, `requireSession`); here the caller is signed in, or sign-in is off.
 *
 * To check a guard without running what it guards, also put `stopAtGuard` in place of access.ts:
 * `requireAdmin()` then runs the real check and, when it lets the caller through, stops the call
 * with `PassedGuard`. A member's call ends in 403, an admin's in `PassedGuard`, and the function
 * never gets to start an AI session, write a file or call another system.
 *
 * (Not named `remote.ts`: SvelteKit's plugin takes every file ending so for a remote module.)
 */

type Body = (input?: unknown) => unknown;
type Checked = { value: unknown; issues?: undefined } | { issues: readonly unknown[] };
/** A Standard Schema (zod), as SvelteKit takes one; 'unchecked' takes any input. */
type Schema =
	| { '~standard': { validate: (value: unknown) => Checked | Promise<Checked> } }
	| 'unchecked';
/** The kinds SvelteKit's plugin checks every export of a remote module for (`__.type`). */
type Kind = 'command' | 'query' | 'query_live';
type Method = 'GET' | 'POST';

/** Who is calling: an admin, a member (both with sign-in on), or the one user of sign-in off. */
export type Caller = 'admin' | 'member' | 'off';

/** The part of SvelteKit's RequestEvent that the remote functions read. */
type CallerRequest = { url: URL; request: Request; locals: App.Locals };

/** A remote function a module exports, as the stand-in made it. */
export type RemoteFunction = {
	/** `<file>.<name>`, e.g. `people.removePerson`. */
	label: string;
	method: Method;
	/** The code it runs after its schema, for a look at what it calls. */
	body: Body;
	call: (input?: unknown) => Promise<unknown>;
};

export const PEOPLE = {
	admin: { id: 'admin-1', name: 'Ada Admin', email: 'ada@example.test', role: 'admin' },
	member: { id: 'member-1', name: 'Max Member', email: 'max@example.test', role: 'member' }
} as const satisfies Record<'admin' | 'member', NonNullable<App.Locals['user']>>;

const requests = new AsyncLocalStorage<CallerRequest>();

/** What SvelteKit's plugin writes on each export when the module loads: its name and file. */
type Internals = { type: Kind; name?: string; file?: string };
const made: { internals: Internals; method: Method; body: Body; call: RemoteFunction['call'] }[] =
	[];

function remote(type: Kind) {
	const method: Method = type === 'command' ? 'POST' : 'GET';
	return (first: Schema | Body, second?: Body) => {
		const schema = typeof first === 'function' ? undefined : first;
		const body = typeof first === 'function' ? first : second;
		if (!body) throw new Error('A remote function without a body.');
		const call = async (input?: unknown) => {
			const event = requests.getStore();
			if (!event) throw new Error('A remote function was called outside callAs().');
			if (method === 'POST' && event.request.method !== 'POST')
				throw new Error('A command was called with a GET request.');
			if (schema === undefined || schema === 'unchecked') return body(input);
			const checked = await schema['~standard'].validate(input);
			if (checked.issues) error(400, 'Bad Request');
			return body(checked.value);
		};
		const internals: Internals = { type };
		made.push({ internals, method, body, call });
		return Object.assign(call, { __: internals });
	};
}

/** The stand-in for `$app/server`. */
export const appServer = {
	command: remote('command'),
	query: Object.assign(remote('query'), { live: remote('query_live') }),
	getRequestEvent(): CallerRequest {
		const event = requests.getStore();
		if (!event) throw new Error('getRequestEvent() outside callAs().');
		return event;
	}
};

/** Every remote function of the modules loaded so far. */
export function remoteFunctions(): RemoteFunction[] {
	return made.flatMap(({ internals, method, body, call }) =>
		internals.name && internals.file
			? [
					{
						label: `${basename(internals.file, '.remote.ts')}.${internals.name}`,
						method,
						body,
						call
					}
				]
			: []
	);
}

/** The remote function `<file>.<name>` (`people.removePerson`) of the modules loaded so far. */
export function remoteFunction(label: string): RemoteFunction {
	const found = remoteFunctions().find((f) => f.label === label);
	if (!found) throw new Error(`No remote function ${label} is loaded.`);
	return found;
}

function requestOf(caller: Caller, method: Method): CallerRequest {
	const url = new URL('http://127.0.0.1/_app/remote');
	return {
		url,
		request: new Request(url, { method }),
		locals: caller === 'off' ? {} : { user: { ...PEOPLE[caller] } }
	};
}

/**
 * Runs `call` as the caller: with sign-in on for a member or an admin (TEST_APP_AUTH=passkey),
 * off for 'off'. A query is called with a GET request, a command with a POST.
 */
export function callAs<T>(caller: Caller, call: () => T, method: Method = 'POST') {
	vi.stubEnv('TEST_APP_AUTH', caller === 'off' ? 'off' : 'passkey');
	return requests.run(requestOf(caller, method), () => Promise.resolve(call()));
}

/** Thrown by `stopAtGuard`'s `requireAdmin()` when it lets the caller through. */
export class PassedGuard extends Error {
	constructor() {
		super('The caller passed the guard.');
	}
}

/**
 * The stand-in for access.ts: the real module, except that `requireAdmin()` stops the call once
 * the real check has let the caller through.
 *
 *     vi.mock('#lib/server/auth/access.js', async (real) =>
 *       (await import('../../test/remote-call.js')).stopAtGuard(await real()));
 */
export function stopAtGuard<T extends { requireAdmin: () => void }>(real: T): T {
	return {
		...real,
		requireAdmin() {
			real.requireAdmin();
			throw new PassedGuard();
		}
	};
}

/**
 * How a call of the remote function `label` ended for the caller: the HTTP status it was refused
 * with, 'passed' when it got through `stopAtGuard`'s guard, 'done' when it returned. Any other
 * error is thrown again.
 */
export async function outcome(
	caller: Caller,
	label: string,
	input?: unknown
): Promise<number | 'passed' | 'done'> {
	const { call, method } = remoteFunction(label);
	try {
		await callAs(caller, () => call(input), method);
		return 'done';
	} catch (e) {
		if (e instanceof PassedGuard) return 'passed';
		if (isHttpError(e)) return e.status;
		throw e;
	}
}

/** The status and message a call was refused with; throws when it was not refused. */
export async function refusal(
	caller: Caller,
	label: string,
	input?: unknown
): Promise<[number, string]> {
	const { call, method } = remoteFunction(label);
	try {
		await callAs(caller, () => call(input), method);
	} catch (e) {
		if (isHttpError(e)) return [e.status, e.body.message];
		throw e;
	}
	throw new Error(`${label} was not refused.`);
}
