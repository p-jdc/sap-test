import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, test } from 'vitest';
import { masker, sessionCookies } from './healer-mask.js';

const SECRET = 'P!ss w0rd';
const base64 = (s: string) => Buffer.from(s).toString('base64');

describe('masker', () => {
	const { text } = masker([SECRET]);

	test.each([
		['as it is', `typed ${SECRET} into the field`],
		['as a URL sends it', `sap-password=${encodeURIComponent(SECRET)}`],
		['as a form sends it', 'sap-password=P%21ss+w0rd']
	])('masks the password %s', (_how, value) => {
		expect(text(value)).not.toMatch(/P!ss|P%21ss/);
	});

	test('masks login headers and SAP session cookies, and leaves the rest', () => {
		const out = text(
			'cookie: MYSAPSSO2=abc; x=1\nAuthorization: Basic dXNlcjpwYXNz\ncontent-type: text/html\ndocument.cookie = "SAP_SESSIONID_S4H_100=xyz"'
		);
		expect(out).toBe(
			'cookie: ***\nAuthorization: ***\ncontent-type: text/html\ndocument.cookie = "SAP_SESSIONID_S4H_100=***"'
		);
	});

	test('masks every cookie of a Set-Cookie header that Playwright prints on several lines', () => {
		expect(
			text('set-cookie: a=1; Path=/\nIDP_J_COOKIE=secret; Path=/\n\ncontent-length: 12\nbody')
		).toBe('set-cookie: ***\n***\n\ncontent-length: 12\nbody');
	});
});

describe('masker, where a password is escaped or encoded', () => {
	const HARD = 'p"a\\s&s<w0rd';
	const { text, deep } = masker([HARD, SECRET]);

	test.each([
		['as JSON escapes it', JSON.stringify({ value: HARD })],
		['as JSON inside JSON escapes it', JSON.stringify(JSON.stringify({ value: HARD }))],
		['as HTML escapes it', '<input value="p&quot;a\\s&amp;s&lt;w0rd">'],
		['as HTML escapes it, with the other apostrophe', masker(["it's"]).text('value=it&apos;s')],
		['as base64', `token ${base64(SECRET)} sent`],
		['as base64 with its user', `"authz": "${base64(`TESTUSER:${SECRET}`)}"`],
		['as base64 for a URL', Buffer.from(`u:${SECRET}??`).toString('base64url')]
	])('masks the password %s', (_how, value) => {
		const out = text(value);
		expect(out).toContain('***');
		expect(out).not.toMatch(/w0rd|dzByZA|UCFzcyB3MHJk/);
	});

	test('masks a login header printed as a JSON property, also inside a JSON string', () => {
		const headers = {
			authorization: `Basic ${base64('APIUSER:other-password')}`,
			cookie: 'idp_session=0123456789abcdef; lang=en',
			'set-cookie': 'ariba_sid=zyxwvutsrq; Path=/',
			'content-type': 'application/json'
		};
		const printed = JSON.stringify(headers, null, 2);
		for (const out of [text(printed), text(JSON.stringify(printed))]) {
			expect(out).not.toMatch(/0123456789abcdef|zyxwvutsrq|QVBJVVNFUjp/);
			expect(out).toContain('application/json');
		}
		expect(deep({ request: { headers } })).toEqual({
			request: {
				headers: {
					authorization: '***',
					cookie: '***',
					'set-cookie': '***',
					'content-type': 'application/json'
				}
			}
		});
	});

	test('masks a base64 login that follows other characters of the base64 alphabet', () => {
		const strong = masker(['S3cret!Pass']);
		const login = base64('user:S3cret!Pass');
		expect(strong.text(`Authorization: Basic ${login}`)).not.toContain(login);
		expect(strong.text(`https://h.example/login/${login}`)).toBe('https://h.example/login/***');
		expect(strong.text(`x_auth_${login}`)).toBe('x_auth_***');
		expect(strong.text(`?next=/sso/${login}`)).toBe('?next=/sso/***');
		// At each position in a group of three bytes, and in the alphabet of URLs.
		for (const user of ['u', 'us', 'use', 'user'])
			for (const alphabet of ['base64', 'base64url'] as const) {
				const found = Buffer.from(`${user}:S3cret!Pass and more`).toString(alphabet);
				expect(strong.text(`/path/${found}`)).toBe('/path/***');
			}
		// Ordinary words and paths stay.
		const plain = 'https://h.example/login/overview_of-orders/SalesOrderManage';
		expect(strong.text(plain)).toBe(plain);
	});

	test('masks a Basic or Bearer login wherever it is printed, and keeps a screen that only says Basic', () => {
		expect(text(`failed: Basic ${base64('APIUSER:other-password')} was refused`)).toBe(
			'failed: Basic *** was refused'
		);
		expect(text('sent Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc-DEF_123')).toBe(
			'sent Bearer ***'
		);
		const screen = 'Basic information · Basic settings for the bearer of the document';
		expect(text(screen)).toBe(screen);
	});
});

/** A folder of saved sessions, as the sign-in leaves it. */
function sessions() {
	const dir = mkdtempSync(join(tmpdir(), 'healer-auth-'));
	writeFileSync(
		join(dir, 'ariba-session.json'),
		JSON.stringify({
			cookies: [
				{ name: 'ARIBA_SID', value: 'q7Hk2mZp9XvB4nLs', domain: 'x' },
				{ name: 'idp.session', value: 'aaaabbbbccccdddd', httpOnly: true },
				{ name: 'lang', value: 'en', httpOnly: true },
				// Settings, not sessions: masking them would blank addresses and test code.
				{ name: 'sap-usercontext', value: 'sap-client=100', httpOnly: true },
				{ name: 'client', value: 'sap-language=EN&sap-client=100' },
				{ name: 'theme', value: 'sap_horizon_dark' }
			],
			origins: []
		})
	);
	writeFileSync(join(dir, 'broken-session.json'), '{ not json');
	writeFileSync(join(dir, 'notes.txt'), 'ignored');
	return dir;
}

describe('the cookies of the saved sessions', () => {
	test('are read by name and by value, those that hold no session left out', () => {
		expect(sessionCookies(sessions())()).toEqual({
			names: ['ARIBA_SID', 'idp.session'],
			values: ['q7Hk2mZp9XvB4nLs', 'aaaabbbbccccdddd']
		});
		expect(sessionCookies(join(tmpdir(), 'no-such-folder-of-sessions'))()).toEqual({
			names: [],
			values: []
		});
	});

	test('are masked by their value anywhere, and by their name when the value is new', () => {
		const { text } = masker([], sessionCookies(sessions()));
		expect(text('header x-session: q7Hk2mZp9XvB4nLs')).toBe('header x-session: ***');
		// After a new sign-in in the same session: the name is known, the value is not.
		expect(text('document.cookie = "ARIBA_SID=NEWvalue123; idp.session=other; theme=dark"')).toBe(
			'document.cookie = "ARIBA_SID=***; idp.session=***; theme=dark"'
		);
		// A dot in a name is a dot, not any character.
		expect(text('idpXsession=kept')).toBe('idpXsession=kept');
	});

	test('a cookie that holds a setting keeps addresses and test code readable', () => {
		const { text } = masker([], sessionCookies(sessions()));
		const address = 'https://sap.example/sap/bc/ui2/flp?sap-client=100&sap-language=EN&lang=en';
		expect(text(address)).toBe(address);
		const code = "await page.goto('/app?client=100&theme=sap_horizon_dark');";
		expect(text(code)).toBe(code);
	});

	test('are read again after a while: a sign-in during the session saves new ones', () => {
		const dir = sessions();
		const cookies = sessionCookies(dir, 0);
		expect(cookies().names).not.toContain('NEW_SID');
		writeFileSync(
			join(dir, 'sap-session.json'),
			JSON.stringify({ cookies: [{ name: 'NEW_SID', value: 'zzzzyyyyxxxxwwww', httpOnly: true }] })
		);
		expect(cookies().names).toContain('NEW_SID');
		expect(masker([], cookies).text('zzzzyyyyxxxxwwww')).toBe('***');
	});
});

describe('the mask in front of the MCP server', () => {
	test('masks every answer, also an error result, and keeps the password from the server', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'healer-mask-'));
		// A stand-in server: answers each request with an error result that holds the password,
		// and tells whether it got HEALER_MASK.
		const server = `
			const rl = require('node:readline').createInterface({ input: process.stdin });
			rl.on('line', (l) => {
				const { id } = JSON.parse(l);
				const text = 'Error: typed ${SECRET}; got mask: ' + (process.env.HEALER_MASK !== undefined) + '; in ' + process.cwd() + '; keep ' + process.env.KEEP + ', other ' + process.env.OTHER;
				console.log(JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } }));
			});`;
		const child = spawn(
			process.execPath,
			[join(import.meta.dirname, 'healer-mask.ts'), process.execPath, '-e', server],
			{
				env: {
					...process.env,
					HEALER_MASK: JSON.stringify([SECRET]),
					HEALER_CWD: folder,
					// What Claude Code adds of its own environment does not reach the server.
					HEALER_ENV_KEYS: JSON.stringify(['KEEP']),
					KEEP: 'k',
					OTHER: 'model-key'
				}
			}
		);
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call' })}\n`);
		const [answer] = await new Promise<string[]>((resolve) => {
			createInterface({ input: child.stdout }).once('line', (l) => {
				resolve([l]);
			});
		});
		child.kill();
		expect(answer).toContain(`typed ***; got mask: false; in ${realpathSync(folder)}`);
		expect(answer).not.toContain('P!ss');
		expect(answer).toContain('keep k, other undefined');
	});
});
