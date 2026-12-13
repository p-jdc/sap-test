// Where the tests may run. systems.json names, per system, the hosts and the client its tests are
// meant for (`target`); the sign-in checks the address in the system's URL setting against it
// before it types a password, and the OData fixture checks SAP_API_URL. A setting that points at
// another system, a productive one above all, then stops the run instead of changing data there.
// A system on this computer (a mock or stand-in) is always allowed.
import { isLoopback } from './secure-url';
import type { SignInSystem } from './systems-schema';

type Targeted = Pick<SignInSystem, 'id' | 'env' | 'target'>;

const CLIENT_PARAM = 'sap-client';
const LANGUAGE_PARAM = 'sap-language';

/**
 * Why no password may be typed at `address`, the value of the system's URL setting, or undefined
 * when the sign-in may go on.
 */
export function targetProblem(system: Targeted, address: string | undefined): string | undefined {
	const { target, env, id } = system;
	if (!address) return undefined;
	if (!URL.canParse(address)) return `${env.url} is not an address (https://…).`;
	const url = new URL(address);
	if (isLoopback(url.hostname) || !target) return undefined;
	if (!target.hosts.includes(url.hostname.toLowerCase()))
		return `${env.url} points at ${url.hostname}, which is not a host systems.json allows for "${id}" (${target.hosts.join(', ')}). Nothing was typed there. If this is the right ${target.role} system, add the host to "target.hosts" of "${id}" in systems.json.`;
	const client = url.searchParams.get(CLIENT_PARAM);
	if (target.client && client && client !== target.client)
		return `${env.url} names client ${client}, but systems.json allows only client ${target.client} for "${id}". Nothing was typed there.`;
	return undefined;
}

/** What to tell the person when nothing checks where a system's tests run, or undefined. */
export function targetWarning(system: Targeted, address: string | undefined): string | undefined {
	if (system.target || !address || !URL.canParse(address)) return undefined;
	if (isLoopback(new URL(address).hostname)) return undefined;
	return `systems.json: "${system.id}" has no "target" (hosts, client, role), so nothing checks that ${system.env.url} is a test system. Add for example "target": { "hosts": ["${new URL(address).hostname}"], "client": "100", "role": "test" }.`;
}

/**
 * `address` with the target's client as sap-client, when it is on one of the target's hosts: the
 * session then belongs to that client, not to the system's default client. An address without a
 * host (`/sap/bc/ui2/flp`) is read against `base`, the system's own address, and comes back whole:
 * a base address cannot carry the client, since a path resolved against it loses its query.
 */
export function withClient(address: string, system: Targeted, base?: string): string {
	const { target } = system;
	if (!target?.client) return address;
	const absolute = URL.canParse(address);
	if (!absolute && !(base && URL.canParse(address, base))) return address;
	const url = absolute ? new URL(address) : new URL(address, base);
	if (!target.hosts.includes(url.hostname.toLowerCase())) return address;
	url.searchParams.set(CLIENT_PARAM, target.client);
	return url.href;
}

/**
 * `address` with `language` as sap-language, SAP's logon language, when it is on the host of `base`,
 * the system's own address: a login page then signs in in that language, and a page of the
 * signed-in session opens in it. An address without a host is read against `base` and comes back
 * whole, as in `withClient`. Without a language, or on another host (an identity service), the
 * address stays as it is.
 */
export function withLanguage(
	address: string,
	language: string | undefined,
	base: string | undefined
) {
	if (!language || !base || !URL.canParse(base)) return address;
	if (!URL.canParse(address, base)) return address;
	const url = new URL(address, base);
	if (url.host !== new URL(base).host) return address;
	url.searchParams.set(LANGUAGE_PARAM, language);
	return url.href;
}

/**
 * The same check for the OData tests, which have settings of their own (SAP_API_URL, SAP_CLIENT)
 * and write data: the address must be on a host some system's target allows, in that target's
 * client. `client` is the one to call with.
 */
export function apiTarget(
	systems: readonly Targeted[],
	address: string,
	client: string | undefined
): { problem?: string; warning?: string; client?: string } {
	if (!URL.canParse(address)) return { problem: 'SAP_API_URL is not an address (https://…).' };
	const host = new URL(address).hostname.toLowerCase();
	if (isLoopback(host)) return { client };
	const targets = systems.flatMap((s) => (s.target ? [s.target] : []));
	if (targets.length === 0)
		return {
			client,
			warning: `systems.json: no system has a "target" (hosts, client, role), so nothing checks that SAP_API_URL (${host}) is a test system. The API tests create and change data there.`
		};
	const allowed = targets.filter((t) => t.hosts.includes(host));
	if (allowed.length === 0)
		return {
			problem: `SAP_API_URL points at ${host}, which is not a host systems.json allows (${targets.flatMap((t) => t.hosts).join(', ')}). No request was sent. The API tests must call the same system the UI tests sign in to.`
		};
	const clients = allowed.flatMap((t) => (t.client ? [t.client] : []));
	if (clients.length === 0) return { client };
	if (!client) {
		// One client to choose from: use it. More than one: the person has to say which.
		if (clients.length === 1) return { client: clients[0] };
		return {
			problem: `SAP_CLIENT is not set, and systems.json allows the clients ${clients.join(', ')} on ${host}. No request was sent.`
		};
	}
	if (!clients.includes(client))
		return {
			problem: `SAP_CLIENT is ${client}, but systems.json allows only client ${clients.join(', ')} on ${host}. No request was sent.`
		};
	return { client };
}
