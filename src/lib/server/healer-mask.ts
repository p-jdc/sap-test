// Sits between Claude Code and the healer's MCP server and masks what the server answers, before
// the model sees it: every reply, also the ones that end as an error (Claude Code's PostToolUse
// hook does not see those). The test users' passwords come in HEALER_MASK (a JSON list), which the
// server does not get.
//
//
// It also gives the server's wait for a text a time limit (wait-limit.ts), and for a session
// inside the run boundary (HEALER_WRITE_ROOT and HEALER_WRITE_DIR) it writes the generator's
// tests itself, which the server there cannot (test-writer.ts).
//
// With `--locator-check` it also offers the tool of locator-check.ts, which the server does not
// have: a call of it goes to the server as code the app wrote.
//
//   bun healer-mask.ts [--locator-check] <command> <arguments…>
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { locatorCheckBridge } from './locator-check.js';
import { redactor } from './redact.js';
import { testWriter } from './test-writer.js';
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
/** `Basic` and `Bearer` credentials wherever they are printed, also inside JSON. */
const AUTH_SCHEME = /\b(Basic|Bearer)(\s+)([\w+/.~-]{8,}={0,2})/gi;
const SECRET_NAMES = 'authorization|proxy-authorization|cookie|set-cookie|x-csrf-token';
/**
 * A header that carries a session or a login as a JSON property, as a network log or an error of
 * an HTTP client prints it: `"authorization": "…"`.
 */
const SECRET_PROPERTY = new RegExp(
	`("(?:${SECRET_NAMES})"\\s*:\\s*")(?:[^"\\\\]|\\\\.)*(?=")`,
	'gi'
);
/** The same inside a string that is JSON itself: `\"cookie\":\"…\"`. */
const SECRET_PROPERTY_ESCAPED = new RegExp(
	`(\\\\"(?:${SECRET_NAMES})\\\\"\\s*:\\s*\\\\")(?:[^"\\\\]|\\\\[^"])*(?=\\\\")`,
	'gi'
);
const SECRET_KEY = new RegExp(`^(?:${SECRET_NAMES})$`, 'i');
/** Text that may be base64: long enough to hold a password, with or without padding. */
const BASE64 = /[A-Za-z0-9+/_-]{8,}={0,2}/g;
/** A cookie value shorter than this is a flag or a language, not a session. */
const MIN_COOKIE_VALUE = 8;
/** A value this long that mixes letters and digits is taken for a session without `HttpOnly`. */
const MIN_RANDOM_VALUE = 16;

/** The cookies of the saved sign-in sessions that hold a session: their names and values. */
export type SessionCookies = { names: readonly string[]; values: readonly string[] };

const storedSession = z.object({
	cookies: z.array(
		z.object({ name: z.string(), value: z.string(), httpOnly: z.boolean().optional() })
	)
});

/**
 * Whether a saved cookie holds a session and not a setting. A value with `=` or `&` is a list of
 * parameters (`sap-usercontext=sap-client=100`), a short one a flag or a language, and a word
 * like `sap_horizon_dark` a theme: masking those would blank every `sap-client=100` and
 * `?lang=en` the agent reads, in addresses and in test code. A session is a cookie the page's
 * scripts cannot read (`HttpOnly`), or a long value of letters and digits mixed.
 */
function holdsSession(cookie: { value: string; httpOnly?: boolean | undefined }): boolean {
	const { value } = cookie;
	if (value.length < MIN_COOKIE_VALUE || /[=&]/.test(value.replace(/=+$/, ''))) return false;
	if (cookie.httpOnly) return true;
	return value.length >= MIN_RANDOM_VALUE && /\d/.test(value) && /[a-z]/i.test(value);
}

/**
 * Reads the cookies of the sessions the sign-in saved (sap-tests/.auth, sap-plugin/session.ts):
 * those of Ariba, IBP, GTS or an identity provider have names no fixed list knows. Asked again
 * every few seconds: a sign-in during the session saves new ones.
 */
export function sessionCookies(dir: string, maxAgeMs = 5000): () => SessionCookies {
	let read: SessionCookies = { names: [], values: [] };
	let at = Number.NEGATIVE_INFINITY;
	return () => {
		if (Date.now() - at < maxAgeMs) return read;
		at = Date.now();
		const names = new Set<string>();
		const values = new Set<string>();
		let files: string[] = [];
		try {
			files = readdirSync(dir).filter((name) => name.endsWith('.json'));
		} catch {
			// No session was saved yet.
		}
		for (const file of files) {
			try {
				const session = storedSession.safeParse(JSON.parse(readFileSync(join(dir, file), 'utf8')));
				for (const cookie of session.success ? session.data.cookies : []) {
					if (!holdsSession(cookie)) continue;
					if (cookie.name) names.add(cookie.name);
					values.add(cookie.value);
				}
			} catch {
				// Being written, or not a session: the next read takes it.
			}
		}
		read = { names: [...names], values: [...values] };
		return read;
	};
}

const HTML = new Map([
	['&', '&amp;'],
	['<', '&lt;'],
	['>', '&gt;'],
	['"', '&quot;'],
	["'", '&#39;']
]);
const htmlEscaped = (s: string) => s.replaceAll(/[&<>"']/g, (c) => HTML.get(c) ?? c);
const regExpEscaped = (s: string) => s.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What base64 text holds, in either alphabet. */
const decoded = (found: string) =>
	Buffer.from(found, /[-_]/.test(found) ? 'base64url' : 'base64').toString('utf8');

/** Shorter than this, a piece of base64 text is found in ordinary words too. */
const MIN_BASE64_CORE = 8;

/**
 * The base64 text of a secret wherever it stands in what was encoded (after `user:`, in a token),
 * in both alphabets: at each of the three positions a byte can take in a group of three, the
 * characters that depend on the secret alone. Finding one of them needs no start of the base64
 * text, which a `/`, `_` or `-` before it hides (a path, `x_auth_…`).
 */
function base64Cores(secret: string): string[] {
	const bytes = Buffer.from(secret, 'utf8');
	const cores = new Set<string>();
	for (const before of [0, 1, 2]) {
		const all = Buffer.concat([Buffer.alloc(before), bytes]);
		for (const alphabet of ['base64', 'base64url'] as const) {
			const text = all.toString(alphabet).replace(/=+$/, '');
			// The first characters also hold the bytes before, the last one those after.
			const core = text.slice([0, 2, 3][before], all.length % 3 === 0 ? undefined : -1);
			if (core.length >= MIN_BASE64_CORE) cores.add(core);
		}
	}
	return [...cores];
}

/**
 * The forms a password is shown in: as it is, as a URL or a form sends it, and as JSON or HTML
 * escape it (a password with a quote, a backslash, `&` or `<`).
 */
function passwordForms(secret: string): string[] {
	return [
		secret,
		encodeURIComponent(secret),
		new URLSearchParams({ v: secret }).toString().slice(2),
		JSON.stringify(secret).slice(1, -1),
		// JSON inside a JSON string, as a log line that holds a request does.
		JSON.stringify(JSON.stringify(secret)).slice(3, -3),
		htmlEscaped(secret),
		htmlEscaped(secret).replaceAll('&#39;', '&apos;')
	];
}

/** `user:password`: printable ASCII only, with a colon after at least one character. */
const userAndPassword = (text: string) => /^[\u0020-\u007E]*$/.test(text) && text.includes(':', 1);

/**
 * A login after its scheme. `Basic` only when the text is base64 of `user:password`, `Bearer`
 * only when it is long: a screen that says "Basic settings" keeps its words.
 */
const schemes = (s: string) =>
	s.replaceAll(AUTH_SCHEME, (found, scheme: string, gap: string, value: string) => {
		const login =
			scheme.toLowerCase() === 'basic'
				? value.length >= 12 && userAndPassword(decoded(value))
				: value.length >= 20;
		return login ? `${scheme}${gap}${MASK}` : found;
	});

/**
 * Masks the passwords as they are, as a URL or a form sends them, as JSON or HTML escape them and
 * as base64 holds them (alone or as `user:password`), and the session cookies and login headers,
 * in a string and in the strings of a JSON value. `cookies` are those of the saved sessions.
 */
export function masker(
	secrets: readonly string[],
	cookies: () => SessionCookies = () => ({ names: [], values: [] })
) {
	const plain = secrets.filter(Boolean);
	const redact = redactor(plain.flatMap((s) => passwordForms(s)));
	const cores = plain.flatMap((s) => base64Cores(s));
	/**
	 * Base64 text that holds a password: the login of an Authorization header, wherever it is.
	 * Where the text follows other characters of the alphabet (`/login/…`, `x_auth_…`), it is
	 * masked from the last `/`, `_` or `-` before the password's part.
	 */
	const base64 = (s: string) =>
		plain.length === 0
			? s
			: s.replaceAll(BASE64, (found) => {
					if (plain.some((secret) => decoded(found).includes(secret))) return MASK;
					const at = cores
						.map((core) => found.indexOf(core))
						.filter((index) => index !== -1)
						.toSorted((a, b) => a - b)[0];
					if (at === undefined) return found;
					const start = Math.max(
						found.lastIndexOf('/', at - 1),
						found.lastIndexOf('_', at - 1),
						found.lastIndexOf('-', at - 1)
					);
					return `${found.slice(0, start + 1)}${MASK}`;
				});
	const sessions = (s: string) => {
		const { names, values } = cookies();
		const masked = redactor(values)(s);
		if (names.length === 0) return masked;
		const named = new RegExp(
			`\\b(${names.map((n) => regExpEscaped(n)).join('|')})=[^;\\s"',]+`,
			'g'
		);
		return masked.replaceAll(named, `$1=${MASK}`);
	};
	const text = (s: string) =>
		sessions(
			schemes(base64(maskHeaders(redact(s))))
				.replaceAll(SECRET_PROPERTY_ESCAPED, `$1${MASK}`)
				.replaceAll(SECRET_PROPERTY, `$1${MASK}`)
				.replaceAll(SAP_COOKIE, `$1=${MASK}`)
		);
	const deep = (value: unknown): unknown => {
		if (typeof value === 'string') return text(value);
		if (Array.isArray(value)) return value.map((item) => deep(item));
		if (value !== null && typeof value === 'object')
			return Object.fromEntries(
				Object.entries(value).map(([key, v]) => [
					key,
					// The headers of a request as an object: the value is the login or the session.
					SECRET_KEY.test(key) && (typeof v === 'string' || Array.isArray(v)) ? MASK : deep(v)
				])
			);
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
	const {
		HEALER_MASK,
		HEALER_CWD,
		HEALER_ENV_KEYS,
		HEALER_WRITE_ROOT,
		HEALER_WRITE_DIR,
		...given
	} = process.env;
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
	// The sessions are saved in the folder the server runs in (the test project).
	const mask = masker(secrets, sessionCookies(join(HEALER_CWD || process.cwd(), '.auth')));
	// The folder a run starts Playwright in: its config loads the settings file from there.
	const server = spawn(command, args, {
		stdio: ['pipe', 'pipe', 'pipe'],
		env,
		cwd: HEALER_CWD || process.cwd()
	});
	// A wait for a text or a script in the page that the server leaves unanswered is answered here
	// (wait-limit.ts).
	const limit = waitLimit((answer) => {
		process.stdout.write(`${mask.line(answer)}\n`);
	});
	const writer =
		HEALER_WRITE_ROOT && HEALER_WRITE_DIR ? testWriter(HEALER_WRITE_ROOT, HEALER_WRITE_DIR) : null;
	createInterface({ input: process.stdin })
		.on('line', (l) => {
			const written = writer?.(l);
			if (written) {
				process.stdout.write(`${mask.line(written)}\n`);
				return;
			}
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
