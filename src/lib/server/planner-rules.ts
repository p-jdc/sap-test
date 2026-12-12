import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { endpointOf, type MayBeInternal } from './agent-proxy.js';
import { toolDecision, type ToolDecision, type ToolInput } from './healer-rules.js';
import { toPosix, within } from './paths.js';
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { toolCallText, type ToolCall } from '#lib/shared/session-line.js';

/** What a session is refused with, in the language of the person asking (request-lang.ts). */
const say = () => texts(requestLang()).server.assistant;

/** The seed tests the planner starts from (sap-tests/tests/_agents), from the repository root. */
export const BLANK_SEED = 'sap-tests/tests/_agents/seed.spec.ts';
export const SIGNED_IN_SEED = 'sap-tests/tests/_agents/seed-signed-in.spec.ts';
/** Where plans go, from the repository root. */
export const PLANS_DIR = 'sap-tests/specs';
/** Where tests go, from the repository root. */
export const TESTS_DIR = 'sap-tests/tests';

export const MCP = 'mcp__playwright-test__';
export const PLAN_NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.plan\.md$/;

/** What one planner session may do, beyond the rules every agent of the app has. */
export type PlannerLimits = {
	/** The seed test and its project, as the session was started: blank, or signed in to a system. */
	seed: { file: string; project: string };
	/** The hosts the planner may open itself: the address it was given, the system's address. */
	hosts: ReadonlySet<string>;
	/**
	 * The same as `host:port` (agent-proxy.ts, endpoint): an address on the host with another
	 * scheme or port is not the session's.
	 */
	endpoints?: ReadonlySet<string>;
	/** The plan this session saved before, or started from, which it may save again. */
	ownPlan?: string;
	/**
	 * With `ownPlan`, for a session that started from that plan and has not saved yet: the SHA-256
	 * of the plan as the person read it. A file with another text is not replaced.
	 */
	givenHash?: string;
	/** The results folder of the seed test it starts. */
	outputDir?: string;
};

/** Whether a file holds the text with this SHA-256. */
function holds(file: string, hash: string): boolean {
	try {
		return createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex') === hash;
	} catch {
		return false;
	}
}

export type PlannerDecision = ToolDecision | { allow: true; plan: string };

export const text = (input: ToolInput, key: string) =>
	typeof input[key] === 'string' ? input[key] : undefined;

/**
 * The host of an http(s) address, or null for anything else (a file, a script, an address with a
 * user name or password, no address).
 */
export function webHost(address?: string): string | null {
	if (!address) return null;
	try {
		const url = new URL(address);
		// An address with a login in it would carry that login into the session's texts.
		if (url.username || url.password) return null;
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.host : null;
	} catch {
		return null;
	}
}

/**
 * The rules the planner and the generator share, for a tool that passed the general ones: the seed
 * of the session only (`setup` is the tool that starts it), `browser_navigate` on the session's
 * hosts, no upload. Null when the tool is none of these.
 */
export function sessionDecision(
	tool: string,
	input: ToolInput,
	root: string,
	limits: PlannerLimits,
	setup: string
): ToolDecision | null {
	switch (tool) {
		case `${MCP}${setup}`: {
			// The seed is test code that runs with the test users' passwords: only the one of this
			// session, in its project.
			const seed = text(input, 'seedFile');
			const file = seed ? within(root, seed) : null;
			if (
				!file ||
				toPosix(nodePath.relative(root, file)) !== limits.seed.file ||
				input.project !== limits.seed.project
			)
				return {
					allow: false,
					reason: `Set up the page with seedFile "${limits.seed.file}" and project "${limits.seed.project}".`
				};
			return { allow: true };
		}
		case `${MCP}browser_navigate`: {
			const url = text(input, 'url');
			const host = webHost(url);
			const at = endpointOf(url);
			if (
				!host ||
				!limits.hosts.has(host) ||
				(limits.endpoints && !(at && limits.endpoints.has(at)))
			)
				return {
					allow: false,
					reason: `Open only addresses on ${[...limits.hosts].join(', ')}; reach other pages through the application's own links.`
				};
			return { allow: true };
		}
		// Sends a file of this computer to the application.
		case `${MCP}browser_file_upload`:
			return { allow: false, reason: 'Uploading files is not available in this app.' };
		default:
			return null;
	}
}

/**
 * Whether the planner may make this tool call. On top of the rules of healer-rules.ts (only the
 * tools its agent file lists, no `browser_run_code_unsafe`, no file given to a browser tool, reads
 * only inside the test code): it starts only the seed test of its session, uploads no file, and
 * saves one plan, as a new `<name>.plan.md` in sap-tests/specs. `browser_navigate` to another host
 * is refused here with a reason the model can act on; what keeps the browser on the session's hosts,
 * whatever a page or a script in it does, is the seed test (sap-tests/sap-plugin/agent-hosts.ts).
 * `plan` is the plan file a save is about to write, from the repository root.
 */
export function plannerDecision(
	tool: string,
	input: ToolInput,
	root: string,
	allowed: ReadonlySet<string>,
	limits: PlannerLimits
): PlannerDecision {
	const general = toolDecision(tool, input, root, allowed, limits.outputDir);
	if (!general.allow) return general;
	const shared = sessionDecision(tool, input, root, limits, 'planner_setup_page');
	if (shared) return shared;
	switch (tool) {
		case `${MCP}planner_save_plan`: {
			const name = text(input, 'fileName');
			const file = name ? within(root, name) : null;
			const rel = file ? toPosix(nodePath.relative(root, file)) : '';
			if (
				!file ||
				nodePath.posix.dirname(rel) !== PLANS_DIR ||
				!PLAN_NAME.test(nodePath.posix.basename(rel))
			)
				return {
					allow: false,
					reason: `Save the plan as ${PLANS_DIR}/<process>.plan.md (lower-case letters, digits and hyphens).`
				};
			// One plan per session: a second save replaces the first.
			if (limits.ownPlan && rel !== limits.ownPlan)
				return { allow: false, reason: `Save your plan again as ${limits.ownPlan}.` };
			// A plan that is already there is a person's, or another session's.
			if (existsSync(file) && rel !== limits.ownPlan)
				return {
					allow: false,
					reason: `${rel} exists already; choose another file name.`
				};
			// A plan it started from is replaced as the person read it, or not at all: what someone
			// wrote into it since is not the planner's to overwrite.
			if (limits.givenHash && rel === limits.ownPlan && !holds(file, limits.givenHash))
				return {
					allow: false,
					reason: `${rel} was changed while you worked, so it is not replaced. Finish with your report, and put the completed plan into it.`
				};
			return { allow: true, plan: rel };
		}
		default:
			return general;
	}
}

/**
 * The further hosts of TEST_APP_PLANNER_HOSTS, separated by commas: `host` or `host:port` for
 * https, `http://host` or `http://host:port` for plain http. `hosts` holds them as the browser
 * names them (URL.host, without the port of the scheme), `endpoints` as the proxy does. An entry
 * that is no host is left out.
 */
export function extraHosts(setting?: string): { hosts: string[]; endpoints: string[] } {
	const hosts = new Set<string>();
	const endpoints = new Set<string>();
	for (const entry of (setting ?? '').split(',')) {
		const name = entry.trim().toLowerCase();
		if (!name) continue;
		// A host with or without a port, and nothing after it.
		if (!/^(https?:\/\/)?(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/.test(name)) continue;
		const address = /^https?:\/\//.test(name) ? name : `https://${name}`;
		const host = webHost(address);
		const at = endpointOf(address);
		if (!host || !at) continue;
		hosts.add(host);
		endpoints.add(at);
	}
	return { hosts: [...hosts], endpoints: [...endpoints] };
}

/** The host of an endpoint (`host:port`). */
export const hostOf = (at: string) => at.slice(0, at.lastIndexOf(':'));

/**
 * Which hosts a session's proxy may reach at an address on this computer or in the network the
 * app runs in (agent-proxy.ts). A local app, which only its own user reaches: any. An app on a
 * server: a host the deployer named in TEST_APP_PLANNER_HOSTS at any such address, and a system
 * of systems.json at a private one (a RISE system behind a VPN), but not on the server itself nor
 * on the link, where a cloud's metadata service answers. An address a person typed into the page
 * is none of these: it must be a public one. Each holds for the port that was named, not for the
 * host: another service of the same host is not reached with it.
 */
export function internalHosts(o: {
	local: boolean;
	/** The endpoints of TEST_APP_PLANNER_HOSTS. */
	named: Iterable<string>;
	/** The endpoints of the session's system, from its setting. */
	system?: Iterable<string>;
}): MayBeInternal {
	const named = new Set(o.named);
	const system = new Set(o.system ?? []);
	return (at, kind) => o.local || named.has(at) || (kind === 'private' && system.has(at));
}

/**
 * A test file's code without its comments. Strings are kept as they are, so the `//` of an address
 * in one is no comment; a template's `${…}` is read as part of the string, which is enough here.
 */
function withoutComments(source: string): string {
	let code = '';
	let i = 0;
	while (i < source.length) {
		const two = source.slice(i, i + 2);
		const char = source.charAt(i);
		if (two === '//') {
			const end = source.indexOf('\n', i);
			i = end === -1 ? source.length : end;
		} else if (two === '/*') {
			const end = source.indexOf('*/', i + 2);
			code += ' ';
			i = end === -1 ? source.length : end + 2;
		} else if (char === "'" || char === '"' || char === '`') {
			let end = i + 1;
			while (end < source.length && source.charAt(end) !== char) {
				// A plain string ends with its line at the latest.
				if (char !== '`' && source.charAt(end) === '\n') break;
				end += source.charAt(end) === '\\' ? 2 : 1;
			}
			code += source.slice(i, end + 1);
			i = end + 1;
		} else {
			code += char;
			i += 1;
		}
	}
	return code;
}

/** What to tell the person when the proxy refused hosts for their address (HostProxy.internal). */
export const internalRefusal = (hosts: readonly string[]) => say().internalHosts(hosts.join(', '));

/**
 * The hosts a test's browser needs, as far as the app can know them before the test runs: the
 * address of the system it starts signed in to (its setting), and the http(s) addresses its code
 * spells out. `hosts` holds them as the browser names them, `endpoints` as the proxy does. An
 * address in a comment is not one the test opens: a link to an issue or a wiki must not become a
 * host the session can send to. An address built at run time (a template, a setting read in the
 * test) is not found: an operator names such hosts in TEST_APP_PLANNER_HOSTS.
 */
export function testHosts(
	source: string,
	systemAddress?: string
): { hosts: string[]; endpoints: string[]; system: string[] } {
	const hosts = new Set<string>();
	const endpoints = new Set<string>();
	const add = (address: string | undefined) => {
		const host = webHost(address);
		const at = endpointOf(address);
		// A name with other characters is a placeholder of a template, not a host.
		if (!host || !at || !/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d+)?$/.test(host)) return null;
		hosts.add(host);
		endpoints.add(at);
		return at;
	};
	const system = add(systemAddress);
	for (const [literal] of withoutComments(source).matchAll(/https?:\/\/[^\s'"`<>\\)]+/g))
		add(literal);
	return { hosts: [...hosts], endpoints: [...endpoints], system: system ? [system] : [] };
}

/** Where a session starts and what its planner may open. */
export type SessionTarget = {
	/** For the page: the system's title, or the address. */
	target: string;
	limits: Pick<PlannerLimits, 'seed' | 'hosts' | 'endpoints'>;
	/** What the session's proxy connects to: the host on the port of the address. */
	endpoints: ReadonlySet<string>;
	/** Whether the address is a system's setting, not one a person typed into the page. */
	ofSystem: boolean;
	/** The part of the planner's task that says where to start. */
	start: string;
};

/**
 * Where a session starts, or what is wrong with the input. Without a system: the address, with no
 * sign-in. With one: signed in at the system's address (`systemAddress`, its setting's value); an
 * address given besides must be on that host, so that the session of one system is never used on
 * another host.
 */
export function sessionTarget(
	input: { address?: string },
	system?: { id: string; title: string; setting: string; address: string | undefined }
): SessionTarget | string {
	const address = input.address?.trim() || undefined;
	const addressHost = webHost(address);
	if (address && !addressHost) return say().badAddress;
	if (!system) {
		const at = endpointOf(address);
		if (!address || !addressHost || !at) return say().giveAddress;
		const endpoints = new Set([at]);
		return {
			target: address,
			endpoints,
			ofSystem: false,
			limits: {
				seed: { file: BLANK_SEED, project: 'chromium' },
				hosts: new Set([addressHost]),
				endpoints
			},
			start: `The application needs no sign-in. Set up the page with seedFile "${BLANK_SEED}" and project "chromium", then open ${address}.`
		};
	}
	const systemHost = webHost(system.address);
	const systemAt = endpointOf(system.address);
	if (!systemHost || !systemAt) return say().noAddressYet(system.title, system.setting);
	if (addressHost && addressHost !== systemHost) return say().onHost(systemHost, system.title);
	// The same host over http when the system is https would send its session unencrypted.
	if (address && endpointOf(address) !== systemAt)
		return say().startsWith(new URL(system.address ?? '').origin, system.title);
	const endpoints = new Set([systemAt]);
	return {
		target: address ? `${system.title} · ${address}` : system.title,
		endpoints,
		ofSystem: true,
		limits: {
			seed: { file: SIGNED_IN_SEED, project: system.id },
			hosts: new Set([systemHost]),
			endpoints
		},
		start:
			`The application is behind the sign-in of ${system.title}. Set up the page with seedFile "${SIGNED_IN_SEED}" and project "${system.id}": the page then starts signed in at the system's address.` +
			(address ? ` Start the process at ${address}.` : '')
	};
}

/** A value the line names, cut short; nothing when it is no text. */
const named = (value: unknown) =>
	typeof value === 'string' && value ? { subject: value.slice(0, 80) } : {};

/** A tool call of the planner or the generator, as data for its progress line. */
export function plannerToolCall(tool: string, input: ToolInput): ToolCall {
	const name = tool.replace(MCP, '');
	switch (name) {
		case 'planner_setup_page':
		case 'generator_setup_page':
			return { does: 'opensBrowser' };
		case 'generator_read_log':
			return { does: 'readsBrowserLog' };
		case 'generator_write_test':
			return { does: 'writesTest', ...named(input.fileName) };
		case 'sap_locator_check':
			return { does: 'checksLocator', ...named(input.controlType) };
		case 'test_run':
			return {
				does: 'runsTest',
				...named(Array.isArray(input.locations) ? input.locations[0] : undefined)
			};
		case 'planner_save_plan':
			return { does: 'savesPlan', ...named(input.fileName) };
		case 'browser_navigate':
			return { does: 'opens', ...named(input.url) };
		case 'browser_navigate_back':
			return { does: 'goesBack' };
		case 'browser_snapshot':
			return { does: 'looksAtPage' };
		case 'browser_take_screenshot':
			return { does: 'takesScreenshot' };
		case 'browser_click':
			return { does: 'clicks', ...named(input.element ?? input.intent) };
		case 'browser_hover':
			return { does: 'pointsAt', ...named(input.element ?? input.intent) };
		case 'browser_type':
			return { does: 'typesInto', ...named(input.element ?? input.intent) };
		case 'browser_select_option':
			return { does: 'choosesIn', ...named(input.element ?? input.intent) };
		case 'browser_press_key':
			return { does: 'presses', ...named(input.key) };
		case 'browser_drag':
			return { does: 'drags' };
		case 'browser_handle_dialog':
			return { does: 'answersDialog' };
		case 'browser_wait_for':
			return { does: 'waitsForPage' };
		case 'browser_evaluate':
			return { does: 'inspectsControl' };
		case 'browser_console_messages':
			return { does: 'readsConsole' };
		case 'browser_network_requests':
		case 'browser_network_request':
			return { does: 'readsNetwork' };
		case 'browser_close':
			return { does: 'closesBrowser' };
		case 'Read':
		case 'Glob':
		case 'Grep':
		case 'LS':
			return { does: 'readsTestCode' };
		default:
			return { does: 'other', subject: name };
	}
}

/** One line of the planner's progress, for a tool call, in English. */
export function describePlannerTool(tool: string, input: ToolInput): string {
	return toolCallText(plannerToolCall(tool, input));
}
