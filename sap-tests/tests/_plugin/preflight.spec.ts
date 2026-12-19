// KI-generiert, geprüft von: <Name>
// Checks the environment preflight's own rules (sap-plugin/preflight.ts) without a system: what an
// answer's status says, where a sign-in or service check sends its request and when it sends
// none. tests/_odata/preflight.spec.mts runs the checks against the OData mock.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test, expect } from '../../sap-plugin';
import {
	checkService,
	checkSignIn,
	failed,
	fingerprint,
	KEY_SETTING,
	preflight,
	REFUSED_SETTING,
	services,
	signInOfRun,
	statusProblem,
	testDataProblem,
	uncheckedNote
} from '../../sap-plugin/preflight';
import { signInSystems } from '../../sap-plugin/systems';
import {
	API_GROUP,
	NOT_READY,
	notReadyReason,
	PREFLIGHT_PROBLEMS,
	MOCK_VALUES_SETTING,
	RUN_DIR_SETTING
} from '../../sap-plugin/preflight-problems';
import { catalog } from '../../test-data/catalog';
import { checks } from '../../test-data/checks';

const system = {
	id: 'sap',
	env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
	target: { hosts: ['s4.example.com'], client: '100', role: 'test' as const }
};
const login = { name: 'sales-1', user: 'TESTER', password: 'secret' };

/** A fetch that records its requests and answers with `status`, or fails without one. */
function fakeFetch(status: number | Error) {
	const calls: { url: string; init: RequestInit }[] = [];
	const fetchFn = (url: string, init: RequestInit) => {
		calls.push({ url, init });
		return status instanceof Error ? Promise.reject(status) : Promise.resolve({ status });
	};
	return { calls, fetchFn };
}

const authorization = (init: RequestInit) => new Headers(init.headers).get('authorization');

test('an answer status says what is wrong', () => {
	expect(statusProblem(200)).toEqual({});
	expect(statusProblem(401)).toEqual({ problem: 'refused' });
	expect(statusProblem(403)).toEqual({ problem: 'forbidden' });
	expect(statusProblem(404)).toEqual({ problem: 'inactive' });
	expect(statusProblem(302)).toEqual({ problem: 'redirected', status: 302 });
	expect(statusProblem(500)).toEqual({ problem: 'answered', status: 500 });
});

test('a sign-in check asks the start-up service in the target client with the user', async () => {
	const { calls, fetchFn } = fakeFetch(200);
	const env = { SAP_URL: 'https://s4.example.com/sap/bc/ui2/flp' };
	expect(await checkSignIn(system, login, env, fetchFn)).toEqual({ kind: 'user', name: 'sales-1' });
	expect(calls).toHaveLength(1);
	const url = new URL(calls[0]?.url ?? '');
	expect(url.origin + url.pathname).toBe('https://s4.example.com/sap/bc/ui2/start_up');
	expect(url.searchParams.get('sap-client')).toBe('100');
	expect(authorization(calls[0]?.init ?? {})).toBe(
		`Basic ${Buffer.from('TESTER:secret').toString('base64')}`
	);
	// A redirect is an answer to read, not one to follow: it may lead to an identity service.
	expect(calls[0]?.init.redirect).toBe('manual');
});

test('a refused sign-in and no answer are told apart', async () => {
	const env = { SAP_URL: 'https://s4.example.com' };
	expect(await checkSignIn(system, login, env, fakeFetch(401).fetchFn)).toMatchObject({
		problem: 'refused'
	});
	expect(
		await checkSignIn(system, login, env, fakeFetch(new TypeError('fetch failed')).fetchFn)
	).toMatchObject({ problem: 'noAnswer' });
});

test('no password is sent to an address the target does not allow, or over http', async () => {
	const other = fakeFetch(200);
	expect(
		await checkSignIn(system, login, { SAP_URL: 'https://prod.example.com' }, other.fetchFn)
	).toMatchObject({ problem: 'notAllowed' });
	expect(other.calls).toHaveLength(0);
	const plain = fakeFetch(200);
	const open = { ...system, target: { hosts: ['s4.example.com'], role: 'test' as const } };
	expect(
		await checkSignIn(open, login, { SAP_URL: 'http://s4.example.com' }, plain.fetchFn)
	).toMatchObject({ problem: 'insecure' });
	expect(plain.calls).toHaveLength(0);
});

test('a service check asks $metadata after the whole address, in the client', async () => {
	const { calls, fetchFn } = fakeFetch(404);
	const check = await checkService(
		{ url: 'https://gw.example.com/proxy/', username: 'API', password: 'x', sapClient: '100' },
		{ name: 'API_SALES_ORDER_SRV', basePath: '/sap/opu/odata/sap/API_SALES_ORDER_SRV' },
		fetchFn
	);
	expect(check).toEqual({ kind: 'service', name: 'API_SALES_ORDER_SRV', problem: 'inactive' });
	expect(calls[0]?.url).toBe(
		'https://gw.example.com/proxy/sap/opu/odata/sap/API_SALES_ORDER_SRV/$metadata?sap-client=100'
	);
});

test('every service of odata/metadata is checked', () => {
	const files = readdirSync(join(import.meta.dirname, '..', '..', 'odata', 'metadata'))
		.filter((name) => name.endsWith('.edmx'))
		.map((name) => name.replace(/\.edmx$/, ''));
	expect(new Set(services().map((s) => s.name))).toEqual(new Set(files));
});

test('a check exists only for a key of the catalog', () => {
	for (const key of Object.keys(checks)) expect(Object.keys(catalog)).toContain(key);
});

test('the reason of a skip names the key and the code, as the test app reads it', () => {
	const reason = notReadyReason('customer-blocked', 'customerNotBlocked');
	expect(reason).toBe(
		`${NOT_READY}: test data "customer-blocked" (customerNotBlocked): ${PREFLIGHT_PROBLEMS.customerNotBlocked}`
	);
});

test('a value that cannot be checked gets a note that names the key and why, not the value', () => {
	const refused = Object.assign(new Error('request failed'), {
		cause: Object.assign(new Error('403'), { response: { status: 403 } })
	});
	expect(uncheckedNote('material-no-stock', refused)).toBe(
		`material-no-stock: not checked in SAP, ${PREFLIGHT_PROBLEMS.forbidden}`
	);
	expect(uncheckedNote('material-no-stock', new Error('no answer within 30 s'))).toBe(
		`material-no-stock: not checked in SAP, ${PREFLIGHT_PROBLEMS.noAnswer}`
	);
});

/** The check of the system "sap"'s own user. */
const own = (groups: Awaited<ReturnType<typeof preflight>>) =>
	groups.find((g) => g.id === 'sap')?.checks.find((c) => c.kind === 'user' && c.name === '');

test('a refused sign-in is not tried again while its settings stay the same', async () => {
	const sap = signInSystems().find((s) => s.id === 'sap' && s.signIn.method === 'sapLogin');
	test.skip(!sap, 'systems.json has no system "sap" with SAP\'s own login');
	if (!sap) return;
	let requests = 0;
	const server = createServer((_, response) => {
		requests += 1;
		response.writeHead(401).end();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	try {
		const address = server.address();
		if (typeof address !== 'object' || address === null) throw new Error('no port');
		const { port } = address;
		// Only the system's own user is set up; no API, so only the sign-in is checked.
		const env: NodeJS.ProcessEnv = {
			[sap.env.url]: `http://127.0.0.1:${port}`,
			[sap.env.user]: 'TESTER',
			[sap.env.password]: 'wrong',
			[KEY_SETTING]: 'k'.repeat(64)
		};
		const first = own(await preflight(env));
		expect(first).toMatchObject({ problem: 'refused' });
		expect(first?.fingerprint).toMatch(/^[0-9a-f]{32}$/);
		expect(requests).toBe(1);

		const again = own(await preflight({ ...env, [REFUSED_SETTING]: first?.fingerprint }));
		expect(again).toMatchObject({ problem: 'refusedBefore', fingerprint: first?.fingerprint });
		expect(requests).toBe(1);

		// A new password is a new try.
		const changed = { ...env, [sap.env.password]: 'new', [REFUSED_SETTING]: first?.fingerprint };
		expect(own(await preflight(changed))).toMatchObject({ problem: 'refused' });
		expect(requests).toBe(2);
	} finally {
		server.close();
	}
});

/** A server that refuses every request, and how many it got. */
async function refusing() {
	let requests = 0;
	const server = createServer((_, response) => {
		requests += 1;
		response.writeHead(401).end();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (typeof address !== 'object' || address === null) throw new Error('no port');
	return {
		url: `http://127.0.0.1:${address.port}`,
		requests: () => requests,
		close: () => server.close()
	};
}

const apiGroup = (groups: Awaited<ReturnType<typeof preflight>>) =>
	groups.find((g) => g.id === API_GROUP)?.checks;

test('a refused API user signs in once per check, and not again while its settings stay the same', async () => {
	const server = await refusing();
	try {
		const env: NodeJS.ProcessEnv = {
			SAP_API_URL: server.url,
			SAP_API_USERNAME: 'API',
			SAP_API_PASSWORD: 'wrong',
			[KEY_SETTING]: 'k'.repeat(64)
		};
		const first = apiGroup(await preflight(env));
		expect(first).toEqual([
			{
				kind: 'service',
				name: '',
				problem: 'refused',
				fingerprint: expect.stringMatching(/^[0-9a-f]{32}$/)
			}
		]);
		// More services than tries before a lock, but one request: no data check either.
		expect(server.requests()).toBe(1);

		const mark = first?.[0]?.fingerprint;
		const again = apiGroup(await preflight({ ...env, [REFUSED_SETTING]: mark }));
		expect(again).toEqual([
			{ kind: 'service', name: '', problem: 'refusedBefore', fingerprint: mark }
		]);
		expect(server.requests()).toBe(1);

		const changed = { ...env, SAP_API_PASSWORD: 'new', [REFUSED_SETTING]: mark };
		expect(apiGroup(await preflight(changed))).toMatchObject([{ problem: 'refused' }]);
		expect(server.requests()).toBe(2);
	} finally {
		server.close();
	}
});

test('an API address over http:// is said to be insecure, and gets no request', async () => {
	const env = {
		SAP_API_URL: 'http://s4.example.com',
		SAP_API_USERNAME: 'API',
		SAP_API_PASSWORD: 'p'
	};
	expect(apiGroup(await preflight(env))).toEqual([
		{ kind: 'service', name: '', problem: 'insecure' }
	]);
});

test('once the API user was refused, the worker checks no further value in that system', async () => {
	const server = await refusing();
	const names = ['SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD'] as const;
	const before = names.map((name) => process.env[name]);
	Object.assign(process.env, {
		SAP_API_URL: server.url,
		SAP_API_USERNAME: 'API',
		SAP_API_PASSWORD: 'wrong'
	});
	try {
		const area = { salesOrganization: '1010', distributionChannel: '10', division: '00' };
		const first = await testDataProblem('customer-blocked', { customer: '1', ...area }).catch(
			(error: unknown) => error
		);
		expect(uncheckedNote('customer-blocked', first)).toBe(
			`customer-blocked: not checked in SAP, ${PREFLIGHT_PROBLEMS.refused}`
		);
		const tried = server.requests();
		expect(tried).toBeGreaterThan(0);
		const second = await testDataProblem('material-no-stock', {
			material: 'M',
			plant: '1010'
		}).catch((error: unknown) => error);
		expect(uncheckedNote('material-no-stock', second)).toBe(
			`material-no-stock: not checked in SAP, ${PREFLIGHT_PROBLEMS.refused}`
		);
		expect(server.requests()).toBe(tried);
	} finally {
		names.forEach((name, i) => {
			const value = before[i];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		});
		server.close();
	}
});

/** Runs `body` with the API settings pointing at `url`, and puts the machine's own back after. */
async function withApi<T>(url: string, body: () => Promise<T>, more: NodeJS.ProcessEnv = {}) {
	const names = ['SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD', ...Object.keys(more)];
	const before = names.map((name) => process.env[name]);
	Object.assign(process.env, {
		SAP_API_URL: url,
		SAP_API_USERNAME: 'API',
		SAP_API_PASSWORD: 'wrong',
		...more
	});
	try {
		return await body();
	} finally {
		names.forEach((name, i) => {
			const value = before[i];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		});
	}
}

const area = { salesOrganization: '1010', distributionChannel: '10', division: '00' };
const note = (key: string, run: Promise<unknown>) =>
	run.then(
		() => 'checked',
		(error: unknown) => uncheckedNote(key, error)
	);

test('a worker that comes later takes the API sign-in another worker of the run found refused', async () => {
	const server = await refusing();
	const dir = mkdtempSync(join(tmpdir(), 'sap-run-'));
	try {
		// Another worker claimed the question and left its answer for the system's address.
		const base = join(
			dir,
			createHash('sha256').update(`${server.url}|`).digest('hex').slice(0, 32)
		);
		writeFileSync(`${base}.claim0`, '');
		writeFileSync(`${base}.answer`, 'refused');
		const said = await withApi(
			server.url,
			() =>
				note('customer-blocked', testDataProblem('customer-blocked', { customer: '1', ...area })),
			// The answer's file is named by the address and the client: none here.
			{ [RUN_DIR_SETTING]: dir, SAP_CLIENT: '' }
		);
		expect(said).toBe(`customer-blocked: not checked in SAP, ${PREFLIGHT_PROBLEMS.refused}`);
		expect(server.requests()).toBe(0);
	} finally {
		server.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

/** Asking that fails before any request. */
const failing = () => Promise.reject(new Error('cannot read options-per-service.json'));

test('a claim of the API sign-in without an answer is taken over, and an answer is left also when asking failed', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'sap-run-'));
	try {
		// A worker claimed the question and ended before it answered.
		const stale = join(dir, 'stale');
		writeFileSync(`${stale}.claim0`, '');
		let asked = 0;
		const refusedAsk = () => {
			asked += 1;
			return Promise.resolve('refused' as const);
		};
		expect(await signInOfRun(stale, refusedAsk, { waitMs: 50 })).toBe('refused');
		expect(asked).toBe(1);
		expect(readFileSync(`${stale}.answer`, 'utf8')).toBe('refused');
		// The next worker takes that answer without asking.
		expect(await signInOfRun(stale, refusedAsk, { waitMs: 50 })).toBe('refused');
		expect(asked).toBe(1);

		// Two workers waiting on a claim without an answer: one of them asks.
		const twice = join(dir, 'twice');
		writeFileSync(`${twice}.claim0`, '');
		const both = await Promise.all([
			signInOfRun(twice, refusedAsk, { waitMs: 50 }),
			signInOfRun(twice, refusedAsk, { waitMs: 50 })
		]);
		expect(both).toEqual(['refused', 'refused']);
		expect(asked).toBe(2);

		const broken = join(dir, 'broken');
		await expect(signInOfRun(broken, failing)).rejects.toThrow('options-per-service.json');
		// Other workers go on checking: "unexpected" stops no check.
		expect(readFileSync(`${broken}.answer`, 'utf8')).toBe('unexpected');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("against the OData mock, a value of another file than the mock's is not checked", async () => {
	const server = await refusing();
	try {
		const mock = join(import.meta.dirname, '..', '..', 'odata', 'mock', 'test-data.json');
		const said = await withApi(
			server.url,
			() =>
				note(
					'customer-blocked',
					testDataProblem('customer-blocked', { customer: '1', ...area }, '/company/values.json')
				),
			{ [MOCK_VALUES_SETTING]: mock }
		);
		expect(said).toBe(`customer-blocked: not checked in SAP, ${PREFLIGHT_PROBLEMS.mockOtherFile}`);
		expect(server.requests()).toBe(0);
	} finally {
		server.close();
	}
});

test('a value is not checked over http://, and its note says so', async () => {
	const said = await withApi('http://s4.example.com', () =>
		note('customer-blocked', testDataProblem('customer-blocked', { customer: '1', ...area }))
	);
	expect(said).toBe(`customer-blocked: not checked in SAP, ${PREFLIGHT_PROBLEMS.insecure}`);
});

test('a check that failed without an answer is told apart from one that failed otherwise', () => {
	const refusedConnection = Object.assign(new Error('connect ECONNREFUSED'), {
		code: 'ECONNREFUSED'
	});
	expect(failed(new Error('request failed', { cause: refusedConnection }))).toEqual({
		problem: 'noAnswer'
	});
	expect(failed(new TypeError("Cannot read properties of undefined (reading 'results')"))).toEqual({
		problem: 'unexpected'
	});
});

test('a mark tells the settings apart, and there is none without the key', () => {
	const env = { SAP_URL: 'https://s4.example.com', [KEY_SETTING]: 'secret-key' };
	const one = fingerprint(system, login, env);
	expect(fingerprint(system, login, env)).toBe(one);
	expect(fingerprint(system, { ...login, password: 'other' }, env)).not.toBe(one);
	expect(fingerprint(system, login, { ...env, [KEY_SETTING]: 'another-key' })).not.toBe(one);
	expect(fingerprint(system, login, { SAP_URL: env.SAP_URL })).toBeUndefined();
});
