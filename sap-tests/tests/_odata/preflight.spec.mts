// KI-generiert, geprüft von: <Name>
// The environment preflight (sap-plugin/preflight.ts) against the OData mock: its services answer,
// it has an order to copy with stock, and the values the mock's test data file has still hold. A
// service that fails leaves the data checks out, and a value that changed is named by its code. In
// a test, the testData fixture skips on such a value and hands out one it cannot check.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { test, expect } from '../../sap-plugin';
import { preflight } from '../../sap-plugin/preflight';
import { API_GROUP, notReadyReason, REPORT_MARKER } from '../../sap-plugin/preflight-problems';
import { startOdataMock, type RunningOdataMock } from '../../odata/mock/mock.mts';

const MOCK_TEST_DATA = join(import.meta.dirname, '..', '..', 'odata', 'mock', 'test-data.json');

let running: RunningOdataMock | undefined;
test.afterEach(async () => {
	await running?.close();
	running = undefined;
});

/** Settings that point the API at the mock, and no SAP system to sign in to. */
async function mockEnv(testData = MOCK_TEST_DATA) {
	running = await startOdataMock({ port: 0 });
	return {
		SAP_API_URL: running.odataUrl,
		SAP_API_USERNAME: 'mock',
		SAP_API_PASSWORD: 'mock',
		SAP_TEST_DATA: testData
	};
}

test('the mock is ready: every check passes', async () => {
	const groups = await preflight(await mockEnv());
	expect(groups.map((g) => g.id)).toEqual([API_GROUP]);
	const checks = groups[0]?.checks ?? [];
	expect(checks.filter((c) => c.problem)).toEqual([]);
	expect(checks.map((c) => c.kind)).toEqual(
		expect.arrayContaining(['service', 'order', 'testData'])
	);
	expect(checks.filter((c) => c.kind === 'testData').map((c) => c.name)).toEqual(
		expect.arrayContaining(['material-no-stock', 'order-alternative-unit'])
	);
});

test('the report program writes its answer on a line after the marker', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'preflight-program-'));
	try {
		const { stdout } = await promisify(execFile)(
			'bun',
			['--no-env-file', join('sap-plugin', 'preflight-report.ts')],
			{
				cwd: join(import.meta.dirname, '..', '..'),
				env: {
					PATH: process.env.PATH,
					HOME: process.env.HOME,
					// Not the machine's own settings file: its systems would get sign-ins.
					DOTENV_CONFIG_PATH: join(dir, 'none'),
					...(await mockEnv())
				}
			}
		);
		const at = stdout.lastIndexOf(REPORT_MARKER);
		expect(at).toBeGreaterThanOrEqual(0);
		const answer: unknown = JSON.parse(
			stdout.slice(at + REPORT_MARKER.length).split('\n')[0] ?? ''
		);
		expect(answer).toMatchObject({ groups: [{ id: API_GROUP }] });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('values that no longer hold are named by key and code', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
	try {
		const file = join(dir, 'values.json');
		const area = { salesOrganization: '1010', distributionChannel: '10', division: '00' };
		writeFileSync(
			file,
			JSON.stringify({
				// Not blocked in the mock, and a material with stock.
				'customer-blocked': { customer: '10100001', ...area },
				'material-no-stock': { material: 'TG11', plant: '1010' }
			})
		);
		const [api] = await preflight(await mockEnv(file));
		const data = (api?.checks ?? []).filter((c) => c.kind === 'testData');
		expect(data).toEqual([
			{ kind: 'testData', name: 'customer-blocked', problem: 'customerNotBlocked' },
			{ kind: 'testData', name: 'material-no-stock', problem: 'materialHasStock' }
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("against the mock in place of the system, the values it knows are checked, not the settings' file", async () => {
	const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
	try {
		// The company's file, which the mock does not know.
		const file = join(dir, 'company.json');
		writeFileSync(
			file,
			JSON.stringify({ 'material-no-stock': { material: 'NOT-IN-MOCK', plant: '1010' } })
		);
		const [api] = await preflight({
			...(await mockEnv(file)),
			SAP_API_MOCK_VALUES: MOCK_TEST_DATA
		});
		const data = (api?.checks ?? []).filter((c) => c.kind === 'testData');
		expect(data.length).toBeGreaterThan(0);
		expect(data.filter((c) => c.problem)).toEqual([]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('a service that fails is named, and the data checks are left out', async () => {
	const env = await mockEnv();
	const response = await fetch(`${running?.controlUrl}/answers/API_PRODUCT_SRV`, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ mode: 'fail', status: 503, message: 'Backend down' })
	});
	expect(response.status).toBe(200);
	const [api] = await preflight(env);
	expect(api?.checks.find((c) => c.name === 'API_PRODUCT_SRV')).toEqual({
		kind: 'service',
		name: 'API_PRODUCT_SRV',
		problem: 'answered',
		status: 503
	});
	expect(api?.checks.some((c) => c.kind === 'order' || c.kind === 'testData')).toBe(false);
});

test.describe('the testData fixture against the mock', () => {
	let mock: RunningOdataMock | undefined;
	let dir: string;
	// This worker runs other tests afterwards, which need the machine's own settings back.
	const names = ['SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD', 'SAP_TEST_DATA'] as const;
	const before = names.map((name) => process.env[name]);
	const area = { salesOrganization: '1010', distributionChannel: '10', division: '00' };
	const mockValues = z
		.record(z.string(), z.unknown())
		.parse(JSON.parse(readFileSync(MOCK_TEST_DATA, 'utf8')));
	test.beforeAll(async () => {
		mock = await startOdataMock({ port: 0 });
		dir = mkdtempSync(join(tmpdir(), 'preflight-fixture-'));
		const file = join(dir, 'values.json');
		writeFileSync(
			file,
			JSON.stringify({
				// Not blocked in the mock.
				'customer-blocked': { customer: '10100001', ...area },
				'material-no-stock': mockValues['material-no-stock']
			})
		);
		Object.assign(process.env, {
			SAP_API_URL: mock.odataUrl,
			SAP_API_USERNAME: 'mock',
			SAP_API_PASSWORD: 'mock',
			SAP_TEST_DATA: file
		});
	});
	test.afterAll(async () => {
		names.forEach((name, i) => {
			const value = before[i];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		});
		await mock?.close();
		rmSync(dir, { recursive: true, force: true });
	});
	// A skip can only be seen once the test has ended.
	// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
	test.afterEach(({}, testInfo) => {
		if (!testInfo.title.startsWith('skips')) return;
		expect(testInfo.status).toBe('skipped');
		expect(testInfo.annotations.find((a) => a.type === 'skip')?.description).toBe(
			notReadyReason('customer-blocked', 'customerNotBlocked')
		);
	});

	test('skips a test whose value no longer holds in the system', async ({ testData }) => {
		await testData('customer-blocked');
		throw new Error('testData should have skipped the test');
	});

	test('hands out a value it cannot check, with a note why', async ({ testData }, testInfo) => {
		const fail = await fetch(`${mock?.controlUrl}/answers/API_MATERIAL_STOCK_SRV`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ mode: 'fail', status: 503, message: 'Backend down' })
		});
		expect(fail.status).toBe(200);
		try {
			expect(await testData('material-no-stock')).toEqual(mockValues['material-no-stock']);
			expect(testInfo.annotations).toContainEqual({
				type: 'test-data',
				description: expect.stringMatching(
					/^material-no-stock: not checked in SAP, .+ \(HTTP 503\)$/
				)
			});
		} finally {
			await fetch(`${mock?.controlUrl}/answers/API_MATERIAL_STOCK_SRV`, { method: 'DELETE' });
		}
	});
});
