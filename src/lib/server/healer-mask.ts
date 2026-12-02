// Sits between Claude Code and the healer's MCP server and masks what the server answers, before
// the model sees it: every reply, also the ones that end as an error (Claude Code's PostToolUse
// hook does not see those). The test users' passwords come in HEALER_MASK (a JSON list), which the
// server does not get.
//
//
// It also gives the server's wait for a text a time limit (wait-limit.ts).
//
// With `--locator-check` it also offers the tool of locator-check.ts, which the server does not
// have: a call of it goes to the server as code the app wrote.
//
//   bun healer-mask.ts [--locator-check] <command> <arguments…>
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { locatorCheckBridge } from './locator-check.js';
import { redactor } from './redact.js';
import { waitLimit } from './wait-limit.js';

const MASK = '***';
/** The first argument that turns the locator check on (healer.ts, healerOptions). */
export const LOCATOR_CHECK_FLAG = '--locator-check';
/** Header lines that carry a session or a login, as the browser tools print them. */
const SECRET_HEADER =
	/^(\s*(?:cookie|set-cookie|authorization|proxy-authorization|x-csrf-token)\s*:\s*)/i;
/** A line that starts another header (`name: value`). */
const HEADER = /^\s*[\w-]+\s*:\s/;

/**
 * Masks the value of a secret header, and the lines after it that are not another header:
 * Playwright prints several Set-Cookie values one per line under one name.
 */
function maskHeaders(s: string): string {
	let inSecret = false;
	return s
		.split('\n')
		.map((line) => {
			const secret = SECRET_HEADER.exec(line);
			if (secret) {
				inSecret = true;
				return `${secret[1]}${MASK}`;
			}
			if (inSecret && line.trim() !== '' && !HEADER.test(line)) return MASK;
			inSecret = false;
			return line;
		})
		.join('\n');
}
/** SAP's session and single sign-on cookies, wherever they appear (document.cookie, a header). */
const SAP_COOKIE =
	/\b(MYSAPSSO2|SAP_SESSIONID_\w+|sap-usercontext|SAP_SSO\w*|JSESSIONID)=[^;\s"',]+/g;

/**
 * Masks the passwords as they are, as a URL or a form sends them, and the session cookies and
 * login headers, in a string and in the strings of a JSON value.
 */
export function masker(secrets: readonly string[]) {
	const forms = secrets
		.filter(Boolean)
		.flatMap((s) => [s, encodeURIComponent(s), new URLSearchParams({ v: s }).toString().slice(2)]);
	const redact = redactor(forms);
	const text = (s: string) => maskHeaders(redact(s)).replaceAll(SAP_COOKIE, `$1=${MASK}`);
	const deep = (value: unknown): unknown => {
		if (typeof value === 'string') return text(value);
		if (Array.isArray(value)) return value.map((item) => deep(item));
		if (value !== null && typeof value === 'object')
			return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, deep(v)]));
		return value;
	};
	/** One line of the server's output: a JSON-RPC message, or text. */
	const line = (raw: string) => {
		try {
			return JSON.stringify(deep(JSON.parse(raw)));
		} catch {
			return text(raw);
		}
	};
	return { text, deep, line };
}

if (import.meta.main) {
	const { HEALER_MASK, HEALER_CWD, HEALER_ENV_KEYS, ...given } = process.env;
	const secrets = z.array(z.string()).parse(JSON.parse(HEALER_MASK ?? '[]'));
	// Claude Code starts this process with its own environment under the server's: only the names
	// the app chose for the server go on (healer.ts, serverEnv).
	const keys = new Set(z.array(z.string()).parse(JSON.parse(HEALER_ENV_KEYS ?? '[]')));
	const env = Object.fromEntries(Object.entries(given).filter(([name]) => keys.has(name)));
	const words = process.argv.slice(2);
	const bridge = words[0] === LOCATOR_CHECK_FLAG ? locatorCheckBridge() : null;
	const [command, ...args] = bridge ? words.slice(1) : words;
	if (!command)
		throw new Error('Usage: bun healer-mask.ts [--locator-check] <command> <arguments…>');
	const mask = masker(secrets);
	// The folder a run starts Playwright in: its config loads the settings file from there.
	const server = spawn(command, args, {
		stdio: ['pipe', 'pipe', 'pipe'],
		env,
		cwd: HEALER_CWD || process.cwd()
	});
	// A wait for a text that the server leaves unanswered is answered here (wait-limit.ts).
	const limit = waitLimit((answer) => {
		process.stdout.write(`${mask.line(answer)}\n`);
	});
	createInterface({ input: process.stdin })
		.on('line', (l) => {
			limit.fromClient(l);
			const to = bridge ? bridge.fromClient(l) : { toServer: l };
			if ('toServer' in to) server.stdin.write(`${to.toServer}\n`);
			else process.stdout.write(`${mask.line(to.toClient)}\n`);
		})
		.on('close', () => {
			server.stdin.end();
		});
	createInterface({ input: server.stdout }).on('line', (l) => {
		if (!limit.fromServer(l)) return;
		process.stdout.write(`${mask.line(bridge ? bridge.fromServer(l) : l)}\n`);
	});
	createInterface({ input: server.stderr }).on('line', (l) => {
		process.stderr.write(`${mask.text(l)}\n`);
	});
	server.on('exit', (code) => process.exit(code ?? 1));
	for (const signal of ['SIGTERM', 'SIGINT'] as const)
		process.on(signal, () => {
			server.kill(signal);
		});
}
