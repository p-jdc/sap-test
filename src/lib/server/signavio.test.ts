import { describe, expect, test } from 'vitest';
import { FAKE_USER, fakeSignavio, SHARED } from '../../test/fake-signavio.js';
import { must } from '../../test/must.js';
import {
	isoDate,
	signavioConfig,
	signavioLink,
	withSignavio,
	type SignavioConfig
} from './signavio.js';
import { SignavioError } from './signavio-error.js';

const config: SignavioConfig = { url: 'https://editor.signavio.com', ...FAKE_USER };

const SALES = 'd0000000000000000000000000000001';
const FOLDERS = [
	{ id: SALES, name: 'Sales' },
	{ id: 'd0000000000000000000000000000002', name: 'Billing', parent: SALES }
];
const ORDER = 'a0000000000000000000000000000001';
const MODELS = [
	{ id: ORDER, name: 'Order to cash', folder: SALES, xml: '<definitions/>', rev: 7 },
	{ id: 'a0000000000000000000000000000002', name: 'Credit check', folder: SALES },
	{ id: 'a0000000000000000000000000000003', name: 'Sales overview', valueChain: true },
	{ id: 'a0000000000000000000000000000004', name: 'Old order process', deleted: true }
];

const down = () => Promise.reject(new TypeError('connection refused'));
/** A Signavio that signs anyone in and then answers every request with `body`. */
const afterSignIn = (body: () => Response) => (input: string) =>
	Promise.resolve(
		input.endsWith('/p/login')
			? new Response('token1', { headers: { 'Set-Cookie': 'JSESSIONID=s1' } })
			: body()
	);
/** The sign-in page of the browser where the token should be. */
const page = () =>
	Promise.resolve(
		new Response('<html><body>Sign in</body></html>', {
			headers: { 'Set-Cookie': 'JSESSIONID=x' }
		})
	);

describe('signavioConfig', () => {
	test('names the settings missing, and keeps the host of the address only', () => {
		expect(signavioConfig({ SIGNAVIO_URL: 'https://editor.signavio.com' })).toEqual({
			missing: ['SIGNAVIO_TENANT', 'SIGNAVIO_USER', 'SIGNAVIO_PASSWORD']
		});
		expect(
			signavioConfig({
				SIGNAVIO_URL: ' https://editor.signavio.com/p/explorer ',
				SIGNAVIO_TENANT: FAKE_USER.tenant,
				SIGNAVIO_USER: ` ${FAKE_USER.user} `,
				SIGNAVIO_PASSWORD: ' s3cret'
			}).config
		).toEqual({ ...config, password: ' s3cret' });
	});

	test('says what is wrong with an address or a workspace ID from the environment file', () => {
		const set = {
			SIGNAVIO_URL: 'editor.signavio.com',
			SIGNAVIO_TENANT: FAKE_USER.tenant,
			SIGNAVIO_USER: FAKE_USER.user,
			SIGNAVIO_PASSWORD: 's3cret'
		};
		expect(signavioConfig(set)).toEqual({
			missing: [],
			problem: 'SIGNAVIO_URL is not a web address such as https://editor.signavio.com.'
		});
		expect(
			signavioConfig({
				...set,
				SIGNAVIO_URL: 'https://app-us.signavio.com',
				SIGNAVIO_TENANT: 'a/b'
			}).problem
		).toMatch(/^SIGNAVIO_TENANT must be the workspace ID/);
	});

	test('refuses an address from the environment file that would send the password over http', () => {
		const set = {
			SIGNAVIO_URL: 'http://editor.signavio.com',
			SIGNAVIO_TENANT: FAKE_USER.tenant,
			SIGNAVIO_USER: FAKE_USER.user,
			SIGNAVIO_PASSWORD: 's3cret'
		};
		expect(signavioConfig(set).problem).toMatch(/^SIGNAVIO_URL must start with https:\/\//);
		// A stand-in on this computer may use http.
		expect(signavioConfig({ ...set, SIGNAVIO_URL: 'http://127.0.0.1:5292' }).config?.url).toBe(
			'http://127.0.0.1:5292'
		);
	});

	test('links a model to its page in the Collaboration Hub', () => {
		expect(signavioLink(config, ORDER)).toBe(`https://editor.signavio.com/p/hub/model/${ORDER}`);
	});

	test("reads Signavio's date and time", () => {
		expect(isoDate('2026-11-20 16:02:59 +0100')).toBe('2026-11-20T15:02:59.000Z');
		expect(isoDate('yesterday')).toBeUndefined();
		expect(isoDate('')).toBeUndefined();
	});
});

describe('a session', () => {
	test('signs in as the technical user and sends the token and every cookie back', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		const roots = await withSignavio(config, (s) => s.roots(), signavio.fetch);
		// The trash and the dictionary are not folders with processes.
		expect(roots).toEqual([
			{ id: SHARED, name: 'Shared Documents' },
			{ id: 'f0000000000000000000000000000002', name: 'My documents' }
		]);
		const [signIn, read] = signavio.requests;
		expect(must(signIn).method).toBe('POST');
		expect(must(signIn).url.href).toBe('https://editor.signavio.com/p/login');
		expect(Object.fromEntries(new URLSearchParams(must(must(signIn).body)))).toEqual({
			name: FAKE_USER.user,
			password: FAKE_USER.password,
			tenant: FAKE_USER.tenant,
			tokenonly: 'true'
		});
		expect(read?.token).toBe('token1');
		expect(read?.cookie).toBe('JSESSIONID=session1; LBROUTEID=node2');
	});

	test('lists a folder: its folders and its models by name, without deleted ones', async () => {
		const signavio = fakeSignavio(FOLDERS, [
			...MODELS,
			{ id: 'a0000000000000000000000000000005', name: 'Archived', folder: SALES, deleted: true }
		]);
		const content = await withSignavio(config, (s) => s.folder(SALES), signavio.fetch);
		expect(content.folder).toEqual({ id: SALES, name: 'Sales' });
		expect(content.folders).toEqual([{ id: 'd0000000000000000000000000000002', name: 'Billing' }]);
		expect(content.models.map((m) => m.name)).toEqual(['Credit check', 'Order to cash']);
		expect(content.models[1]).toEqual({
			id: ORDER,
			name: 'Order to cash',
			type: 'Business Process Diagram (BPMN 2.0)',
			bpmn: true,
			revision: 7,
			revisionId: 'r0000000000000000000000000000001',
			updated: '2026-11-20T15:02:59.000Z',
			folder: 'Sales',
			link: `https://editor.signavio.com/p/hub/model/${ORDER}`
		});
	});

	test('searches models, and tells a value chain from a BPMN diagram', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		const found = await withSignavio(config, (s) => s.search('sales', 0), signavio.fetch);
		expect(found).toMatchObject({ total: 1, models: [{ name: 'Sales overview', bpmn: false }] });
		const search = must(signavio.requests.at(-1)).url.searchParams;
		expect(Object.fromEntries(search)).toEqual({
			q: 'sales',
			types: 'MODEL',
			limit: '50',
			offset: '0'
		});
	});

	test('reads one model and its BPMN 2.0 XML', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		await withSignavio(
			config,
			async (s) => {
				expect(await s.model(ORDER)).toMatchObject({
					id: ORDER,
					name: 'Order to cash',
					revision: 7
				});
				expect(await s.bpmnXml(ORDER)).toBe('<definitions/>');
				await expect(s.bpmnXml('a0000000000000000000000000000003')).rejects.toThrow(
					'Reading the diagram: Signavio has no BPMN 2.0 export for this model. Only BPMN diagrams have one.'
				);
				await expect(s.model('a000000000000000000000000000ffff')).rejects.toThrow(
					'Reading the model: Signavio does not know it (404).'
				);
			},
			signavio.fetch
		);
	});

	test('keeps a model whose data has a field of another type than expected', async () => {
		const entries = [
			{ rel: 'info', href: `/directory/${SALES}/info`, rep: { name: 'Sales' } },
			{
				rel: 'mod',
				href: `/model/${ORDER}`,
				rep: { name: 'Order to cash', description: null, rev: '7', updated: null, deleted: 'no' }
			}
		];
		const odd = afterSignIn(() => Response.json(entries));
		const content = await withSignavio(config, (s) => s.folder(SALES), odd);
		expect(content.models).toEqual([
			{
				id: ORDER,
				name: 'Order to cash',
				bpmn: false,
				link: `https://editor.signavio.com/p/hub/model/${ORDER}`
			}
		]);
	});

	test('refuses an answer that is too large, and says so when one stops arriving', async () => {
		const huge = afterSignIn(
			() => new Response('<definitions/>', { headers: { 'Content-Length': '20000001' } })
		);
		await expect(withSignavio(config, (s) => s.bpmnXml(ORDER), huge)).rejects.toThrow(
			'Reading the diagram: the answer is larger than the app reads.'
		);
		const broken = afterSignIn(
			() =>
				new Response(
					new ReadableStream({
						pull(controller) {
							controller.error(new Error('The operation timed out.'));
						}
					})
				)
		);
		const run = withSignavio(config, (s) => s.bpmnXml(ORDER), broken);
		await expect(run).rejects.toThrow(
			"Reading the diagram: Signavio's answer did not arrive completely (The operation timed out.)."
		);
		await expect(run).rejects.toBeInstanceOf(SignavioError);
	});

	test('takes IDs with letters and digits only: they are written into the address', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		await withSignavio(
			config,
			async (s) => {
				await expect(s.model('../directory')).rejects.toThrow(/letters and digits only/);
				await expect(s.folder('a/../b')).rejects.toThrow(/letters and digits only/);
				await expect(s.bpmnXml('a?b')).rejects.toThrow(/letters and digits only/);
			},
			signavio.fetch
		);
		expect(signavio.requests).toHaveLength(1);
	});

	test('uses the session again, and signs in once more when Signavio ended it', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		await withSignavio(config, (s) => s.roots(), signavio.fetch);
		await withSignavio(config, (s) => s.folder(SALES), signavio.fetch);
		expect(signavio.requests.map((r) => r.url.pathname)).toEqual([
			'/p/login',
			'/p/directory',
			`/p/directory/${SALES}`
		]);
		signavio.expire();
		const content = await withSignavio(config, (s) => s.folder(SALES), signavio.fetch);
		expect(content.models).toHaveLength(2);
		expect(signavio.requests.slice(3).map((r) => [r.url.pathname, r.token])).toEqual([
			[`/p/directory/${SALES}`, 'token1'],
			['/p/login', null],
			[`/p/directory/${SALES}`, 'token2']
		]);
	});

	test('signs in anew after ten minutes, and for another user', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		let time = 1_000_000;
		const now = () => time;
		await withSignavio(config, (s) => s.roots(), signavio.fetch, now);
		time += 10 * 60_000;
		await withSignavio(config, (s) => s.roots(), signavio.fetch, now);
		expect(signavio.requests.filter((r) => r.url.pathname === '/p/login')).toHaveLength(2);
		const other = withSignavio({ ...config, password: 'wrong' }, (s) => s.roots(), signavio.fetch);
		await expect(other).rejects.toThrow(/did not accept the user and password/);
		await expect(other).rejects.toBeInstanceOf(SignavioError);
	});

	test('says so when sign-in leads to the single sign-on page', async () => {
		const signavio = fakeSignavio(FOLDERS, MODELS);
		signavio.sso = true;
		await expect(withSignavio(config, (s) => s.roots(), signavio.fetch)).rejects.toThrow(
			/sent the request on to login\.example\.com.*API Edition licence/
		);
	});

	test('refuses a page where the token should be, and names the host it could not reach', async () => {
		await expect(withSignavio(config, (s) => s.roots(), page)).rejects.toThrow(
			/the answer is not a session token/
		);
		await expect(withSignavio(config, (s) => s.roots(), down)).rejects.toThrow(
			'Signing in to Signavio: could not reach https://editor.signavio.com (connection refused).'
		);
	});
});
