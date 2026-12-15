import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { planTestData, testDataChosen } from './test-data.js';

vi.mock('./env-file.js', () => ({
	readTestEnv: () => Promise.resolve({ SAP_TEST_DATA: 'shared' })
}));
vi.mock('./systems.js', () => ({
	testDataOfSystem: (id: string | undefined) => (id === 'qas' ? 'qas-100' : undefined)
}));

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
const noStock = { material: 'SECRET-MATERIAL', plant: '1010' };
/** A values file as a run reads it, with SAP_API_* set: keys with a lookup are looked up. */
const choose = (setting: string) => () => ({ setting, own: false, lookUp: true });
const PLAN = [
	'Needs `customer-blocked` and `material-no-stock`.',
	'`customer-delivery-blocked` (new): a customer with a delivery block'
].join('\n');

describe('the values file', () => {
	test("is the system's own, and the one SAP_TEST_DATA names for a system without one", async () => {
		vi.stubEnv('SAP_TEST_DATA', '');
		vi.stubEnv('SAP_API_URL', '');
		expect(await testDataChosen('qas')).toEqual({ setting: 'qas-100', own: true, lookUp: false });
		expect(await testDataChosen('dev')).toEqual({ setting: 'shared', own: false, lookUp: false });
		expect(await testDataChosen()).toEqual({ setting: 'shared', own: false, lookUp: false });
		// The app's own environment comes before the test project's settings file, as in a run.
		vi.stubEnv('SAP_TEST_DATA', 'from-the-app');
		expect(await testDataChosen('dev')).toEqual({
			setting: 'from-the-app',
			own: false,
			lookUp: false
		});
		vi.unstubAllEnvs();
	});

	test('is looked up in SAP only with the API settings, and never for a system with a file of its own', async () => {
		vi.stubEnv('SAP_API_URL', 'https://sap.example');
		vi.stubEnv('SAP_API_USERNAME', 'user');
		vi.stubEnv('SAP_API_PASSWORD', 'secret');
		expect(await testDataChosen('dev')).toMatchObject({ own: false, lookUp: true });
		// A lookup searches SAP_API_URL, which may be another system than this one.
		expect(await testDataChosen('qas')).toMatchObject({ own: true, lookUp: false });
		vi.stubEnv('SAP_API_PASSWORD', '');
		expect(await testDataChosen('dev')).toMatchObject({ lookUp: false });
		vi.unstubAllEnvs();
	});

	test("is said to be the system's own with what the plan needs", async () => {
		const path = file(JSON.stringify({ 'customer-blocked': customer }));
		expect(
			await planTestData('`customer-blocked`', () => ({ setting: path, own: true }))
		).toMatchObject({ file: 'ok', own: true, ready: true });
	});
});

describe('the test data of a plan', () => {
	test('is ready, and reads no file, when the plan names none', async () => {
		const setting = vi.fn<() => { setting: string; own: boolean }>();
		expect(await planTestData('a plan', setting)).toEqual({ file: 'none', needs: [], ready: true });
		expect(setting).not.toHaveBeenCalled();
	});

	test('says per key whether the catalog and the values file have it, and no value', async () => {
		const path = file(
			JSON.stringify({ 'customer-blocked': customer, 'material-no-stock': { material: 'M-1' } })
		);
		const data = await planTestData(PLAN, () => ({ setting: path, own: false }));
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

	// material-no-stock has no lookup: only the file has its data.
	test('is ready when every key has its values', async () => {
		const path = file(JSON.stringify({ 'material-no-stock': noStock }));
		expect(
			await planTestData('`material-no-stock`', () => ({ setting: path, own: false }))
		).toMatchObject({ ready: true });
		const empty = file('{}');
		expect(
			await planTestData('`material-no-stock`', () => ({ setting: empty, own: false }))
		).toMatchObject({
			ready: false,
			needs: [{ values: 'missing' }]
		});
	});

	test('is not ready with a file that a run refuses for an entry the plan does not name', async () => {
		const unknown = file(JSON.stringify({ 'customer-blocked': customer, 'no-such-key': {} }));
		expect(
			await planTestData('`customer-blocked`', () => ({ setting: unknown, own: false }))
		).toMatchObject({
			file: 'invalid',
			ready: false,
			needs: [{ key: 'customer-blocked', values: 'there' }]
		});
	});

	test('is ready with keys a run looks up in SAP, also without a file, but not with a broken one', async () => {
		// customer-blocked has a lookup (sap-tests/test-data/lookups.ts).
		expect(await planTestData('`customer-blocked`', choose(file('{}')))).toMatchObject({
			file: 'ok',
			ready: true,
			needs: [{ key: 'customer-blocked', values: 'lookup' }]
		});
		expect(await planTestData('`customer-blocked`', choose(''))).toMatchObject({
			file: 'none',
			ready: true,
			needs: [{ values: 'lookup' }]
		});
		// The file's value comes first.
		expect(
			await planTestData(
				'`customer-blocked`',
				choose(file(JSON.stringify({ 'customer-blocked': customer })))
			)
		).toMatchObject({ ready: true, needs: [{ values: 'there' }] });
		// Without a file, a key only the file can have is missing.
		expect(
			await planTestData('`customer-blocked` and `material-no-stock`', choose(''))
		).toMatchObject({
			ready: false,
			needs: [{ values: 'lookup' }, { values: 'unknown' }]
		});
		// A run that cannot look up needs the values like any other key's.
		expect(
			await planTestData('`customer-blocked`', () => ({ setting: '', own: false, lookUp: false }))
		).toMatchObject({ ready: false, needs: [{ values: 'unknown' }] });
		expect(
			await planTestData('`customer-blocked`', () => ({
				setting: file('{}'),
				own: true,
				lookUp: false
			}))
		).toMatchObject({ ready: false, needs: [{ values: 'missing' }] });
		// A file a run refuses fails it before any lookup.
		const refused = file(JSON.stringify({ 'no-such-key': {} }));
		expect(await planTestData('`customer-blocked`', choose(refused))).toMatchObject({
			file: 'invalid',
			ready: false
		});
	});

	test('says when no file is chosen, or the chosen one cannot be read', async () => {
		expect(
			await planTestData('`material-no-stock`', () => ({ setting: '', own: false }))
		).toMatchObject({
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
			settings.map((setting) =>
				planTestData('`customer-blocked`', () => ({ setting: setting, own: false }))
			)
		);
		expect(read.map((data) => [data.file, data.ready])).toEqual(
			settings.map(() => ['unreadable', false])
		);
	});
});

/** A test project of its own: the real loader and report program, and a catalog to change. */
function project() {
	const dir = mkdtempSync(join(tmpdir(), 'test-data-project-'));
	mkdirSync(join(dir, 'sap-plugin'));
	mkdirSync(join(dir, 'test-data'));
	for (const name of ['test-data.ts', 'test-data-report.ts'])
		copyFileSync(resolve('sap-tests/sap-plugin', name), join(dir, 'sap-plugin', name));
	symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
	const catalog = (keys: string[]) => {
		writeFileSync(
			join(dir, 'test-data', 'catalog.ts'),
			[
				"import { z } from 'zod';",
				'const schema = z.strictObject({ customer: z.string().min(1) });',
				`export const catalog = { ${keys.map((key) => `'${key}': { schema, description: 'what ${key} must be' }`).join(', ')} };`
			].join('\n')
		);
	};
	return { program: join(dir, 'sap-plugin', 'test-data-report.ts'), catalog, dir };
}

describe('the catalog', () => {
	const NEW = '`customer-delivery-blocked` (new): a customer with a delivery block';

	test('is read as it is on disk: a proposed key counts once it is added, without a new start', async () => {
		const { program, catalog } = project();
		const path = file(JSON.stringify({ 'customer-delivery-blocked': { customer: 'SECRET' } }));
		const chosen = () => ({ setting: path, own: false });
		catalog(['customer-blocked']);
		expect(await planTestData(NEW, chosen, program)).toMatchObject({
			// The file has a key the catalog does not know: a run refuses it.
			file: 'invalid',
			ready: false,
			needs: [{ key: 'customer-delivery-blocked', known: false, values: 'unknown' }]
		});
		catalog(['customer-blocked', 'customer-delivery-blocked']);
		const now = await planTestData(NEW, chosen, program);
		expect(now).toEqual({
			file: 'ok',
			ready: true,
			needs: [
				{
					key: 'customer-delivery-blocked',
					known: true,
					description: 'what customer-delivery-blocked must be',
					values: 'there'
				}
			]
		});
		expect(JSON.stringify(now)).not.toContain('SECRET');
	});

	test('that cannot be loaded is said, and nothing is ready, also for a plan that names no key', async () => {
		const { program, dir } = project();
		writeFileSync(join(dir, 'test-data', 'catalog.ts'), 'export const catalog = {');
		const broken = { file: 'none', catalog: 'broken', needs: [], ready: false };
		expect(await planTestData(NEW, () => ({ setting: '', own: false }), program)).toEqual(broken);
		expect(await planTestData('a plan', undefined, program)).toEqual(broken);
	});

	test('whose check cannot run is not said to be broken, and the cause is logged', async () => {
		const { dir } = project();
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const unavailable = { file: 'none', catalog: 'unavailable', needs: [], ready: false };
			expect(await planTestData(NEW, undefined, join(dir, 'no-such-program.ts'))).toEqual(
				unavailable
			);
			expect(log).toHaveBeenLastCalledWith(
				expect.stringMatching(/no-such-program\.ts is not there/)
			);
			// A program that answers with something else, as an older test project's might.
			const other = join(dir, 'sap-plugin', 'other.ts');
			writeFileSync(other, "process.stdout.write('{}');");
			expect(await planTestData(NEW, undefined, other)).toEqual(unavailable);
			expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/does not read/));
		} finally {
			log.mockRestore();
		}
	});

	test("is read without the app's settings", async () => {
		const { dir } = project();
		const other = join(dir, 'sap-plugin', 'other.ts');
		writeFileSync(
			other,
			"process.stdout.write(JSON.stringify({ keys: { [`seen-${process.env.APP_ONLY ?? 'nothing'}`]: 'x' }, file: 'none' }));"
		);
		vi.stubEnv('APP_ONLY', 'secret');
		try {
			expect(
				await planTestData('`seen-nothing`', () => ({ setting: '', own: false }), other)
			).toMatchObject({ needs: [{ key: 'seen-nothing', known: true }] });
		} finally {
			vi.unstubAllEnvs();
		}
	});
});
