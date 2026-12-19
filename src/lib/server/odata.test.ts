/**
 * The app's side of the OData mock: it starts the real mock from sap-tests/odata/mock as its own process and
 * drives it only through the control API, like the page does. Plain fetch calls stand in for tests and apps.
 */
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { OdataSnapshot } from '#lib/shared/odata.js';
import { must } from '../../test/must.js';
import {
	allowTestsOnSystem,
	clearOdataRequests,
	odataEntitySets,
	odataMockPid,
	odataRequest,
	odataRows,
	odataStatus,
	odataTestEnv,
	odataTestProblem,
	resetOdataData,
	setOdataAnswer,
	startOdataMock,
	stopOdataMock,
	useOdataMockForTests,
	watchOdata
} from './odata.js';
import { importedPackages, missingPackages } from './mfs.js';
import { PACKAGES_DIR, TESTS_ROOT } from './paths.js';
import { stopAfterTest } from '../../test/stop-after-test.js';

const SERVICE = 'GWSAMPLE_BASIC';
const TEST_TIMEOUT_MS = 60_000;
/** The wait for the mock to stop, plus a start still going on. */
const HOOK_TIMEOUT_MS = 40_000;
const BASE = '/sap/opu/odata/IWBEP/GWSAMPLE_BASIC';

/** Reads the live view until a snapshot passes `check`. Leaving the loop closes the live view. */
async function waitFor(
	check: (snapshot: OdataSnapshot) => boolean,
	timeoutMs = 15_000
): Promise<OdataSnapshot> {
	const deadline = Date.now() + timeoutMs;
	for await (const snapshot of watchOdata()) {
		if (check(snapshot)) return snapshot;
		if (Date.now() > deadline) break;
	}
	throw new Error('timed out waiting for the OData mock');
}

const stopped = (s: OdataSnapshot) => !s.status.running;
const failing = (s: OdataSnapshot) => s.answers[SERVICE]?.mode === 'fail';
const loggedAsFailed = (s: OdataSnapshot) =>
	s.requests.some((r) => r.answer === 'fail' && r.status === 503);
const limiting = (s: OdataSnapshot) => {
	const answer = s.answers[SERVICE];
	return answer?.mode === 'fail' && answer.status === 429;
};

/**
 * A start that may still be going on. A test that times out during one leaves it running: without waiting for it,
 * the next test's start failed with "already starting" and every test after it in turn. Vitest does not stop the
 * body of a test that timed out, so one that starts the mock twice can still interfere with the next test; the
 * time limit below makes a timeout rare enough that this is left.
 */
let starting: Promise<unknown> | undefined;

afterEach(async () => {
	// Settled either way: a start that failed has nothing to stop.
	await Promise.allSettled([starting]);
	starting = undefined;
	if (stopOdataMock()) await waitFor(stopped);
	allowTestsOnSystem();
}, HOOK_TIMEOUT_MS);

/** The address the mock serves at, from the live view. */
async function started(): Promise<string> {
	starting = startOdataMock();
	await starting;
	const snapshot = await waitFor((s) => s.status.running && s.odataUrl !== undefined);
	return snapshot.odataUrl ?? '';
}

// Each test starts the mock as its own process, some twice, and the live view looks once a second: 1 to 2.5 s
// on a quiet computer. Vitest's 5 s were too short while other checks ran on the same one. The app gives a start
// 20 s (START_TIMEOUT_MS in odata.ts); these limits leave room for two starts and the waits around them.
describe('OData mock', { timeout: TEST_TIMEOUT_MS }, () => {
	test('its packages are installed by the setup', () => {
		expect(
			missingPackages(PACKAGES_DIR, [
				...importedPackages(`${TESTS_ROOT}/odata/mock`),
				'@sap-ux/fe-mockserver-core'
			])
		).toEqual([]);
	});

	test('starts, lists its services and the requests it answers, and stops', async () => {
		expect(odataStatus().running).toBe(false);
		const url = await started();
		expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
		await expect(startOdataMock()).rejects.toThrow('already running');

		const response = await fetch(`${url}${BASE}/ProductSet?$format=json`, {
			headers: { authorization: 'Basic bW9jazpzZWNyZXQ=' }
		});
		expect(response.status).toBe(200);
		const snapshot = await waitFor((s) => s.requests.length === 1);
		expect(snapshot.services).toEqual([
			{ name: SERVICE, basePath: BASE },
			{ name: 'API_SALES_ORDER_SRV', basePath: '/sap/opu/odata/sap/API_SALES_ORDER_SRV' },
			{
				name: 'API_OUTBOUND_DELIVERY_SRV',
				basePath: '/sap/opu/odata/sap/API_OUTBOUND_DELIVERY_SRV;v=0002'
			},
			{ name: 'API_BUSINESS_PARTNER', basePath: '/sap/opu/odata/sap/API_BUSINESS_PARTNER' },
			{ name: 'API_PRODUCT_SRV', basePath: '/sap/opu/odata/sap/API_PRODUCT_SRV' },
			{ name: 'API_MATERIAL_STOCK_SRV', basePath: '/sap/opu/odata/sap/API_MATERIAL_STOCK_SRV' }
		]);
		const request = must(snapshot.requests[0]);
		expect(request).toMatchObject({
			method: 'GET',
			service: SERVICE,
			status: 200,
			answer: 'normal'
		});
		const full = await odataRequest(request.seq);
		expect(full.responseBody).toContain('MK-1000');
		// The headers reach the page, the login without its value.
		expect(full.requestHeaders.authorization).toBe('Basic (removed)');
		expect(full.responseHeaders['content-type']).toContain('json');

		await clearOdataRequests();
		await waitFor((s) => s.requests.length === 0);

		expect(stopOdataMock()).toBe(true);
		await waitFor(stopped);
		// Stopped from here, not unexpectedly: no error to show.
		expect(odataStatus()).toEqual({ running: false, error: undefined });
	});

	test('the API tests the app starts call the mock only while the page says so', async () => {
		expect(odataTestEnv()).toEqual({});
		expect(() => {
			useOdataMockForTests(true);
		}).toThrow('not running');
		const url = await started();
		expect(odataTestEnv()).toEqual({});

		useOdataMockForTests(true);
		expect(odataTestEnv()).toEqual({
			SAP_API_URL: url,
			SAP_API_USERNAME: 'mock',
			SAP_API_PASSWORD: 'mock',
			SAP_CLIENT: '',
			SAP_API_MOCK_VALUES: join(TESTS_ROOT, 'odata', 'mock', 'test-data.json')
		});
		expect((await waitFor((s) => s.forTests)).forTests).toBe(true);
		useOdataMockForTests(false);
		expect(odataTestEnv()).toEqual({});
		allowTestsOnSystem();

		// A new start doesn't remember the choice, once an admin confirmed that the tests may call the system.
		useOdataMockForTests(true);
		stopOdataMock();
		await waitFor(stopped);
		expect(odataTestEnv()).toEqual({});
		allowTestsOnSystem();
		await started();
		expect(odataTestEnv()).toEqual({});
		expect(odataTestProblem()).toBeUndefined();
	});

	test('a new start after a stop puts the API tests back on the mock, never on the SAP system', async () => {
		await started();
		useOdataMockForTests(true);
		stopOdataMock();
		await waitFor(stopped);
		expect(odataTestProblem()).toContain('was stopped');

		// Starting is open to everyone, so it must not be a way around the admin's confirmation.
		const url = await started();
		expect(odataTestProblem()).toBeUndefined();
		expect(odataTestEnv().SAP_API_URL).toBe(url);
		expect((await waitFor((s) => s.forTests)).forTests).toBe(true);
	});

	test('a new start after the switch went off unconfirmed puts the API tests back on the mock', async () => {
		await started();
		useOdataMockForTests(true);
		useOdataMockForTests(false);
		stopOdataMock();
		await waitFor(stopped);
		expect(odataTestProblem()).toContain('no run starts until that is confirmed');

		const url = await started();
		expect(odataTestProblem()).toBeUndefined();
		expect(odataTestEnv().SAP_API_URL).toBe(url);
	});

	test('a mock that is stopping cannot be switched on for tests', async () => {
		await started();
		useOdataMockForTests(true);
		stopOdataMock();
		// Still exiting: switching on now would lift the block and leave no mock behind it.
		expect(() => {
			useOdataMockForTests(true);
		}).toThrow('not running');
		expect(odataTestProblem()).toContain('was stopped');
		await waitFor(stopped);
		expect(odataTestProblem()).toContain('was stopped');
	});

	test('switching the mock off for tests keeps runs from starting until that is confirmed', async () => {
		await started();
		// Never on: nothing changes for the tests, so nothing to confirm.
		useOdataMockForTests(false);
		expect(odataTestProblem()).toBeUndefined();

		useOdataMockForTests(true);
		useOdataMockForTests(false);
		expect(odataTestProblem()).toContain('no run starts until that is confirmed');
		// The mock still runs, so the way out is not to start it.
		const { testsBlocked } = await waitFor((s) => !!s.testsBlocked);
		expect(testsBlocked).toContain('Have an admin switch them back to the mock');
		expect(testsBlocked).toContain('stopping the mock and starting it again');
		expect(testsBlocked).not.toContain('Start the mock again');
		// Back on the mock: the tests no longer reach the SAP system.
		useOdataMockForTests(true);
		expect(odataTestProblem()).toBeUndefined();

		useOdataMockForTests(false);
		allowTestsOnSystem();
		expect(odataTestProblem()).toBeUndefined();
	});

	test('stopping the mock while the API tests call it keeps runs from starting', async () => {
		await started();
		useOdataMockForTests(true);
		expect(stopOdataMock()).toBe(true);
		const snapshot = await waitFor(stopped);
		expect(odataTestEnv()).toEqual({});
		expect(odataTestProblem()).toContain('was stopped while the API tests were set to call it');
		expect(snapshot.testsBlocked).toBe(odataTestProblem());
		allowTestsOnSystem();
		expect(odataTestProblem()).toBeUndefined();

		// Not used for tests: stopping it changes nothing for them.
		await started();
		stopOdataMock();
		await waitFor(stopped);
		expect(odataTestProblem()).toBeUndefined();
	});

	test('a mock that stops unexpectedly while the API tests call it keeps runs from starting', async () => {
		await started();
		useOdataMockForTests(true);
		process.kill(must(odataMockPid()), 'SIGKILL');
		const snapshot = await waitFor(stopped);
		expect(snapshot.status.error).toContain('no run starts');
		// The tests would otherwise call the SAP system in the settings.
		expect(odataTestEnv()).toEqual({});
		expect(odataTestProblem()).toContain('Start the mock again');

		// The new start takes the tests back: the block may go because they do not reach the SAP system.
		const url = await started();
		expect(odataTestProblem()).toBeUndefined();
		expect(odataTestEnv().SAP_API_URL).toBe(url);
	});

	test('a module evaluated again knows the mock that runs and the block it left: no second one starts', async () => {
		// A copy of its own, imported after the setup forgot what the process kept: the app's first evaluation.
		vi.resetModules();
		const first = await import('./odata.js');
		stopAfterTest(first.stopOdataMock, () => first.odataStatus().running, HOOK_TIMEOUT_MS);
		await first.startOdataMock();
		first.useOdataMockForTests(true);
		const before = first.odataStatus();
		const env = first.odataTestEnv();
		// What the dev server does when a file this module imports changes.
		vi.resetModules();
		const again = await import('./odata.js');
		expect(again.odataStatus()).toEqual(before);
		expect(again.odataTestEnv()).toEqual(env);
		await expect(again.startOdataMock()).rejects.toThrow('already running');
		// Stopped from the new copy while the API tests call the mock: runs are blocked for the old copy too.
		expect(again.stopOdataMock()).toBe(true);
		await vi.waitFor(
			() => {
				expect(first.odataStatus().running).toBe(false);
			},
			{ timeout: HOOK_TIMEOUT_MS }
		);
		expect(first.odataTestProblem()).toBeDefined();
	});

	test('fails a service as set, until set back', async () => {
		const url = await started();
		await setOdataAnswer(SERVICE, { mode: 'fail', status: 503, message: 'Backend down' });
		await waitFor(failing);
		expect((await fetch(`${url}${BASE}/ProductSet`)).status).toBe(503);
		await waitFor(loggedAsFailed);

		// With Retry-After, and the share and random delay as the page shows them back.
		await setOdataAnswer(SERVICE, {
			mode: 'fail',
			status: 429,
			message: 'Slow down',
			rate: 100,
			retryAfterSeconds: 5
		});
		await waitFor(limiting);
		const limited = await fetch(`${url}${BASE}/ProductSet`);
		expect(limited.status).toBe(429);
		expect(limited.headers.get('retry-after')).toBe('5');
		await setOdataAnswer(SERVICE, { mode: 'slow', delayMs: 1, maxDelayMs: 20 });
		const slow = await waitFor((s) => s.answers[SERVICE]?.mode === 'slow');
		expect(slow.answers[SERVICE]).toEqual({ mode: 'slow', delayMs: 1, maxDelayMs: 20 });

		await setOdataAnswer(SERVICE, null);
		await waitFor((s) => Object.keys(s.answers).length === 0);
		expect((await fetch(`${url}${BASE}/ProductSet`)).status).toBe(200);
	});

	test('shows the data, and a reset brings back the files', async () => {
		const url = await started();
		expect(await odataEntitySets(SERVICE)).toContainEqual({ name: 'ProductSet', count: 3 });
		const created = await fetch(`${url}${BASE}/ProductSet`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				ProductID: 'MKAPP',
				TypeCode: 'PR',
				Category: 'Notebooks',
				Name: 'From the app test',
				SupplierID: '0100000000',
				TaxTarifCode: 1,
				MeasureUnit: 'EA',
				CurrencyCode: 'EUR',
				Price: '1.00'
			})
		});
		expect(created.status).toBe(201);
		const page = await odataRows(SERVICE, 'ProductSet', 10);
		expect(page.count).toBe(4);
		expect(page.rows.map((row) => row.ProductID)).toContain('MKAPP');

		await resetOdataData();
		expect((await odataRows(SERVICE, 'ProductSet', 10)).count).toBe(3);
	});

	test('reports what it cannot do while stopped', async () => {
		await expect(odataEntitySets(SERVICE)).rejects.toThrow('not running');
		await expect(setOdataAnswer(SERVICE, null)).rejects.toThrow('not running');
	});
});
