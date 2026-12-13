import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { planTestData } from './test-data.js';

vi.mock('./env-file.js', () => ({ readTestEnv: () => Promise.resolve({}) }));

const file = (text: string) => {
	const path = join(mkdtempSync(join(tmpdir(), 'test-data-')), 'values.json');
	writeFileSync(path, text);
	return path;
};
const customer = {
	customer: 'SECRET-CUSTOMER',
	salesOrganization: '1010',
	distributionChannel: '10',
	division: '00'
};
const PLAN = [
	'Needs `customer-blocked` and `material-no-stock`.',
	'`customer-delivery-blocked` (new): a customer with a delivery block'
].join('\n');

describe('the test data of a plan', () => {
	test('is ready, and reads no file, when the plan names none', async () => {
		const setting = vi.fn<() => string | undefined>();
		expect(await planTestData('a plan', setting)).toEqual({ file: 'none', needs: [], ready: true });
		expect(setting).not.toHaveBeenCalled();
	});

	test('says per key whether the catalog and the values file have it, and no value', async () => {
		const path = file(
			JSON.stringify({ 'customer-blocked': customer, 'material-no-stock': { material: 'M-1' } })
		);
		const data = await planTestData(PLAN, () => path);
		expect(data).toMatchObject({
			// A run refuses the file as a whole for the entry of the wrong shape.
			file: 'invalid',
			ready: false,
			needs: [
				{ key: 'customer-blocked', known: true, values: 'there' },
				{ key: 'material-no-stock', known: true, values: 'wrong' },
				{
					key: 'customer-delivery-blocked',
					known: false,
					values: 'unknown',
					description: 'a customer with a delivery block'
				}
			]
		});
		expect(JSON.stringify(data)).not.toMatch(/SECRET-CUSTOMER|M-1/);
	});

	test('is ready when every key has its values', async () => {
		const path = file(JSON.stringify({ 'customer-blocked': customer }));
		expect(await planTestData('`customer-blocked`', () => path)).toMatchObject({ ready: true });
		const empty = file('{}');
		expect(await planTestData('`customer-blocked`', () => empty)).toMatchObject({
			ready: false,
			needs: [{ values: 'missing' }]
		});
	});

	test('is not ready with a file that a run refuses for an entry the plan does not name', async () => {
		const unknown = file(JSON.stringify({ 'customer-blocked': customer, 'no-such-key': {} }));
		expect(await planTestData('`customer-blocked`', () => unknown)).toMatchObject({
			file: 'invalid',
			ready: false,
			needs: [{ key: 'customer-blocked', values: 'there' }]
		});
	});

	test('says when no file is chosen, or the chosen one cannot be read', async () => {
		expect(await planTestData('`customer-blocked`', () => '')).toMatchObject({
			file: 'none',
			ready: false,
			needs: [{ values: 'unknown' }]
		});
		const settings = [
			file('not json'),
			file('[]'),
			'/nowhere/values.json',
			'Not A Name',
			'example'
		];
		const read = await Promise.all(
			settings.map((setting) => planTestData('`customer-blocked`', () => setting))
		);
		expect(read.map((data) => [data.file, data.ready])).toEqual(
			settings.map(() => ['unreadable', false])
		);
	});
});
