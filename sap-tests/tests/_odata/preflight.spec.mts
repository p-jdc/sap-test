// KI-generiert, geprüft von: <Name>
// The environment preflight (sap-plugin/preflight.ts) against the OData mock: its services answer,
// it has an order to copy with stock, and the values the mock's test data file has still hold. A
// service that fails leaves the data checks out, and a value that changed is named by its code.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '../../sap-plugin';
import { preflight } from '../../sap-plugin/preflight';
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
	expect(groups.map((g) => g.id)).toEqual(['api']);
	const checks = groups[0]?.checks ?? [];
	expect(checks.filter((c) => c.problem)).toEqual([]);
	expect(checks.map((c) => c.kind)).toEqual(
		expect.arrayContaining(['service', 'order', 'testData'])
	);
	expect(checks.filter((c) => c.kind === 'testData').map((c) => c.name)).toEqual(
		expect.arrayContaining(['material-no-stock', 'order-alternative-unit'])
	);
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
