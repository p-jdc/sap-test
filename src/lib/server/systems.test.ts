import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	readSystems,
	secretSettings,
	settingNames,
	signInPasswords,
	systemsOfFiles,
	testDataOfSystem,
	userSettings
} from './systems.js';
import { copySystems } from '../../test/systems.js';

/** This repository's systems.json, in a folder of its own. */
function repoSystems() {
	const dir = mkdtempSync(join(tmpdir(), 'systems-'));
	copySystems(dir);
	return join(dir, 'systems.json');
}

describe('record targets', () => {
	test("each system's folders, with the recorder that fits and where a page without login goes", () => {
		const { systems } = readSystems(repoSystems());
		expect(systems.map((s) => [s.id, s.record])).toEqual([
			[
				'sap',
				[
					{ folder: 'fiori', recorder: 'ui5', noLoginFolder: 'fiori/demokit' },
					{ folder: 'webgui', recorder: 'webgui' }
				]
			],
			['ariba', [{ folder: 'ariba', recorder: 'web' }]]
		]);
	});

	test('a system signing in through IAS or a form records web pages, in every folder of its own', () => {
		const file = join(mkdtempSync(join(tmpdir(), 'systems-')), 'systems.json');
		writeFileSync(
			file,
			JSON.stringify({
				systems: [
					{
						id: 'sf',
						title: 'SuccessFactors',
						signIn: { method: 'ias' },
						env: { url: 'SF_URL', user: 'SF_USER', password: 'SF_PASSWORD' },
						tests: ['successfactors', 'sf/_agents']
					}
				]
			})
		);
		expect(readSystems(file).systems[0]?.record).toEqual([
			{ folder: 'successfactors', recorder: 'web' }
		]);
	});
});

describe('systemsOfFiles', () => {
	test('names the system a spec file starts signed in to', () => {
		const files = [
			'fiori/a.spec.ts',
			'fiori/demokit/b.spec.ts',
			'webgui/c.spec.ts',
			'_reference/d.spec.ts',
			'ariba/e.spec.ts',
			'_demo/f.spec.ts',
			'api/g.spec.ts'
		];
		const ids = [...systemsOfFiles(files, repoSystems())].map(([f, s]) => [f, s?.id]);
		expect(Object.fromEntries(ids)).toEqual({
			'fiori/a.spec.ts': 'sap',
			'fiori/demokit/b.spec.ts': undefined,
			'webgui/c.spec.ts': 'sap',
			'_reference/d.spec.ts': 'sap',
			'ariba/e.spec.ts': 'ariba',
			'_demo/f.spec.ts': undefined,
			'api/g.spec.ts': undefined
		});
	});

	test('a missing or broken systems.json assigns none', () => {
		const dir = mkdtempSync(join(tmpdir(), 'systems-'));
		expect(
			systemsOfFiles(['fiori/a.spec.ts'], join(dir, 'none.json')).get('fiori/a.spec.ts')
		).toBeUndefined();
		writeFileSync(join(dir, 'systems.json'), '{');
		expect(
			systemsOfFiles(['fiori/a.spec.ts'], join(dir, 'systems.json')).get('fiori/a.spec.ts')
		).toBeUndefined();
	});
});

/** The settings of a system, named after it. */
const env = (name: string) => ({
	url: `${name}_URL`,
	user: `${name}_USER`,
	password: `${name}_PASSWORD`
});

describe('test users per role', () => {
	test('their user and password settings are settings of their system, and the passwords are secrets', () => {
		const { systems } = readSystems(repoSystems());
		const sap = systems.find((s) => s.id === 'sap');
		expect(sap?.users.map((u) => [u.id, u.roles, u.language])).toEqual([
			['sales-1', ['sales'], undefined],
			['sales-2', ['sales'], undefined],
			['sales-en', ['sales'], 'EN'],
			['sales-de', ['sales'], 'DE'],
			['no-role', [], undefined]
		]);
		const names = settingNames(systems);
		// Right after the system's own, so the Settings page shows them in its group.
		const own = names.indexOf('SAP_PASSWORD');
		expect(names.slice(own + 1, own + 11)).toEqual([
			'SAP_SALES_1_USERNAME',
			'SAP_SALES_1_PASSWORD',
			'SAP_SALES_2_USERNAME',
			'SAP_SALES_2_PASSWORD',
			'SAP_SALES_EN_USERNAME',
			'SAP_SALES_EN_PASSWORD',
			'SAP_SALES_DE_USERNAME',
			'SAP_SALES_DE_PASSWORD',
			'SAP_NO_ROLE_USERNAME',
			'SAP_NO_ROLE_PASSWORD'
		]);
		// Stored as typed and masked in everything a run records; the user names are not secrets.
		const secrets = secretSettings(systems);
		for (const id of ['SALES_1', 'SALES_2', 'SALES_EN', 'SALES_DE', 'NO_ROLE']) {
			expect(secrets).toContain(`SAP_${id}_PASSWORD`);
			expect(secrets).not.toContain(`SAP_${id}_USERNAME`);
		}
		expect(signInPasswords(systems)).toEqual([
			'SAP_PASSWORD',
			'ARIBA_PASS',
			'SAP_SALES_1_PASSWORD',
			'SAP_SALES_2_PASSWORD',
			'SAP_SALES_EN_PASSWORD',
			'SAP_SALES_DE_PASSWORD',
			'SAP_NO_ROLE_PASSWORD'
		]);
	});

	test('a system without users has none', () => {
		const file = join(mkdtempSync(join(tmpdir(), 'systems-')), 'systems.json');
		writeFileSync(
			file,
			JSON.stringify({
				systems: [
					{
						id: 'sf',
						title: 'SuccessFactors',
						signIn: { method: 'ias' },
						env: { url: 'SF_URL', user: 'SF_USER', password: 'SF_PASSWORD' },
						tests: ['successfactors']
					}
				]
			})
		);
		const { systems } = readSystems(file);
		expect(systems[0]?.users).toEqual([]);
		expect(userSettings(systems[0]!)).toEqual([]);
	});

	test('a system may name its own values file of the test data catalog', () => {
		const file = join(mkdtempSync(join(tmpdir(), 'systems-')), 'systems.json');
		const system = { title: 'A system', signIn: { method: 'ias' } };
		writeFileSync(
			file,
			JSON.stringify({
				systems: [
					{ ...system, id: 'qas', env: env('QAS'), tests: ['qas'], testData: 'qas-100' },
					{ ...system, id: 'dev', env: env('DEV'), tests: ['dev'] }
				]
			})
		);
		expect(testDataOfSystem('qas', file)).toBe('qas-100');
		expect(testDataOfSystem('dev', file)).toBeUndefined();
		expect(testDataOfSystem('none', file)).toBeUndefined();
		expect(testDataOfSystem(undefined, file)).toBeUndefined();
	});
});
