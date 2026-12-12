import type { RequestEvent } from '@sveltejs/kit';
import { expect, test } from 'vitest';
import { requestLang } from '#lib/server/request-lang.js';
import { handle } from './hooks.server.js';

const PAGE = new Response('the app');

/** Sends one request through the hook; `resolve` stands for the rest of the app. */
function request(
	url: string,
	host?: string,
	{
		from = '127.0.0.1',
		headers = {},
		app = () => PAGE.clone(),
		...init
	}: Omit<RequestInit, 'headers'> & {
		from?: string;
		headers?: Record<string, string>;
		app?: () => Response;
	} = {}
) {
	const cookies = new URLSearchParams((headers.cookie ?? '').replaceAll('; ', '&'));
	const event = {
		url: new URL(url),
		request: new Request(url, { ...init, headers: { ...headers, ...(host ? { host } : {}) } }),
		cookies: { get: (name: string) => cookies.get(name) ?? undefined },
		getClientAddress: () => from
	};
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the hook reads only these
	return handle({ event: event as RequestEvent, resolve: () => Promise.resolve(app()) });
}

test('a request to localhost reaches the app', async () => {
	expect(await (await request('http://localhost:4180/', 'localhost:4180')).text()).toBe('the app');
});

/** An app that answers with the language it was asked in. */
const speaksBack = () => new Response(requestLang());

const askIn = (headers: Record<string, string>) =>
	request('http://localhost:4180/', 'localhost:4180', { headers, app: speaksBack });

test('the app answers in the language the page sent', async () => {
	expect(await (await askIn({ cookie: 'sap-test-lab.language=de' })).text()).toBe('de');
	expect(await (await askIn({})).text()).toBe('en');
});

test('a request under another name is refused before it reaches the app', async () => {
	const response = await request('http://localhost:4180/', 'evil.example:4180');
	expect(response.status).toBe(403);
	expect(await response.text()).toContain('TEST_APP_ALLOWED_HOSTS');
});

test('without a Host header (HTTP/2) the host of the URL decides', async () => {
	expect((await request('https://localhost:5180/tests')).status).toBe(200);
	expect((await request('https://evil.example/tests')).status).toBe(403);
});

test('without sign-in, a request from another computer is refused', async () => {
	const response = await request('http://10.1.2.3:3000/', '10.1.2.3:3000', { from: '10.9.9.9' });
	expect(response.status).toBe(403);
	expect(await response.text()).toContain('TEST_APP_AUTH=passkey');
	expect((await request('http://localhost:4180/', 'localhost:4180', { from: '::1' })).status).toBe(
		200
	);
});

test('a command posted by a page of another site is refused, one of the app is not', async () => {
	const command = 'http://localhost:5180/_app/remote/abc/startTestRun';
	const post = (origin: string) =>
		request(command, 'localhost:5180', {
			method: 'POST',
			body: '{}',
			headers: { origin, 'content-type': 'text/plain' }
		});
	expect((await post('https://evil.example')).status).toBe(403);
	expect((await post('http://localhost:9999')).status).toBe(403);
	expect((await post('http://localhost:5180')).status).toBe(200);
});

test('every answer names its type as final and forbids framing by other pages', async () => {
	const page = await request('https://localhost:5180/tests');
	expect(Object.fromEntries(page.headers)).toMatchObject({
		'x-content-type-options': 'nosniff',
		'referrer-policy': 'no-referrer',
		'x-frame-options': 'DENY'
	});
	// A browser keeps this per name for every port: never for localhost or an address.
	expect(page.headers.has('strict-transport-security')).toBe(false);
	const byAddress = await request('https://127.0.0.1:5180/tests');
	expect(byAddress.status).toBe(200);
	expect(byAddress.headers.has('strict-transport-security')).toBe(false);
	// A name of its own gets it, also on the refusal (the name is not configured in this test).
	const named = await request('https://lab.example.com/tests');
	expect(named.headers.get('strict-transport-security')).toBe(
		'max-age=31536000; includeSubDomains'
	);
	expect(
		(await request('http://lab.example.com/tests')).headers.has('strict-transport-security')
	).toBe(false);
	const refused = await request('http://localhost:4180/', 'evil.example:4180');
	expect(refused.headers.get('x-content-type-options')).toBe('nosniff');
	expect(refused.headers.has('strict-transport-security')).toBe(false);
	const report = await request('http://localhost:4180/runs/20260101-120000-ab12/files/report');
	expect(report.headers.get('x-frame-options')).toBe('SAMEORIGIN');
});
