import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	landscapes,
	protectedRefusal,
	readSystems,
	secretSettings,
	settingNames,
	signInPasswords,
	systemsOfFiles,
	systemsOfRun,
	systemTitle,
	targetProblem,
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

describe('systemsOfRun', () => {
	test('every system for a run of every test', () => {
		expect(systemsOfRun([], repoSystems())).toEqual(['sap', 'ariba']);
	});

	test("a file, a test at a line and a folder count for their system, not for another's", () => {
		const file = repoSystems();
		expect(systemsOfRun(['fiori/a.spec.ts:12'], file)).toEqual(['sap']);
		expect(systemsOfRun(['webgui'], file)).toEqual(['sap']);
		expect(systemsOfRun(['ariba/order.spec.ts'], file)).toEqual(['ariba']);
		expect(systemsOfRun(['fiori/a.spec.ts', 'ariba/b.spec.ts'], file)).toEqual(['sap', 'ariba']);
	});

	test('a folder a system leaves out, and tests of no system, sign in to none', () => {
		const file = repoSystems();
		expect(systemsOfRun(['fiori/demokit/cart.spec.ts'], file)).toEqual([]);
		expect(systemsOfRun(['fiori/demokit'], file)).toEqual([]);
		expect(systemsOfRun(['_demo', 'api/order.spec.ts'], file)).toEqual([]);
	});

	test('counted wide: Playwright takes an entry as the start of a path', () => {
		const file = repoSystems();
		// "fi" matches fiori/…, and a folder above a system's holds its tests.
		expect(systemsOfRun(['fi'], file)).toEqual(['sap']);
		expect(systemsOfRun(['./'], file)).toEqual(['sap', 'ariba']);
		// The agents' seed test runs signed in to every system.
		expect(systemsOfRun(['_agents/seed-signed-in.spec.ts'], file)).toEqual(['sap', 'ariba']);
	});

	test("a system's title, or its id when systems.json no longer has it", () => {
		const file = repoSystems();
		expect(systemTitle('sap', file)).toBe('SAP test system');
		expect(systemTitle('gone', file)).toBe('gone');
	});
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

describe('targets of a landscape', () => {
	const DEV = { hosts: ['s4-dev.example.com'], client: '100', role: 'development' };
	const QA = { hosts: ['s4-qa.example.com'], client: '200', role: 'test' };
	function landscapeFile() {
		const file = join(mkdtempSync(join(tmpdir(), 'systems-')), 'systems.json');
		writeFileSync(
			file,
			JSON.stringify({
				systems: [
					{
						id: 'sap',
						title: 'SAP',
						signIn: { method: 'sapLogin' },
						env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
						tests: ['fiori'],
						users: [
							{
								id: 'sales-1',
								roles: ['sales'],
								env: { user: 'SAP_SALES_1_USERNAME', password: 'SAP_SALES_1_PASSWORD' }
							}
						],
						targets: [
							{ id: 'dev', title: 'Development', target: DEV },
							{ id: 'qa', title: 'Quality', target: QA, protected: true }
						]
					},
					{
						id: 'ewm',
						title: 'EWM',
						signIn: { method: 'sapLogin' },
						env: { url: 'EWM_URL', user: 'EWM_USER', password: 'EWM_PASSWORD' },
						tests: ['ewm'],
						targets: [{ id: 'dev', title: 'Development', target: DEV }]
					},
					{
						id: 'ariba',
						title: 'Ariba',
						signIn: { method: 'form', user: 'User', password: 'Password', submit: 'Login' },
						env: { url: 'ARIBA_URL', user: 'ARIBA_USER', password: 'ARIBA_PASS' },
						tests: ['ariba']
					}
				]
			})
		);
		return file;
	}

	test('each target has its settings: the first the plain names, the others with its id', () => {
		const file = landscapeFile();
		const { systems } = readSystems(file);
		expect(systems[0]?.targets?.map((t) => [t.id, t.env.url, t.users[0]?.env.password])).toEqual([
			['dev', 'SAP_URL', 'SAP_SALES_1_PASSWORD'],
			['qa', 'SAP_URL_QA', 'SAP_SALES_1_PASSWORD_QA']
		]);
		expect(systems[0]?.targets?.[1]?.protected).toBe(true);
		const names = settingNames(systems);
		for (const name of ['SAP_URL', 'SAP_URL_QA', 'SAP_USERNAME_QA', 'SAP_SALES_1_USERNAME_QA'])
			expect(names).toContain(name);
		// Every target's passwords are masked in what a run records.
		const secrets = secretSettings(systems);
		for (const name of ['SAP_PASSWORD', 'SAP_PASSWORD_QA', 'SAP_SALES_1_PASSWORD_QA'])
			expect(secrets).toContain(name);
		expect(secrets).not.toContain('SAP_URL_QA');
		expect(landscapes(file)).toEqual([
			{ id: 'dev', title: 'Development', protected: false, systems: ['sap', 'ewm'] },
			{ id: 'qa', title: 'Quality', protected: true, systems: ['sap'] }
		]);
	});

	test("the values file of a system with targets is its first target's, never SAP_TEST_DATA", () => {
		const file = landscapeFile();
		// Development names no file: no other one stands in.
		expect(testDataOfSystem('sap', file)).toBeNull();
		expect(testDataOfSystem('ariba', file)).toBeUndefined();
	});

	test('a run goes to a landscape only when each system it signs in to with targets has it', () => {
		const file = landscapeFile();
		expect(targetProblem(['fiori/a.spec.ts'], 'qa', file)).toBeUndefined();
		expect(targetProblem(['ariba/a.spec.ts'], 'qa', file)).toBeUndefined();
		expect(targetProblem(['ewm/a.spec.ts'], 'qa', file)).toEqual({
			kind: 'missing',
			systems: ['EWM']
		});
		// Without files a run runs every test, and signs in to every system.
		expect(targetProblem([], 'qa', file)).toEqual({ kind: 'missing', systems: ['EWM'] });
		expect(targetProblem([], 'dev', file)).toBeUndefined();
		expect(targetProblem([], 'prod', file)).toEqual({ kind: 'unknown' });
		expect(targetProblem([], undefined, file)).toBeUndefined();
	});

	test('a protected landscape: an admin who confirmed it, nobody else', () => {
		const file = landscapeFile();
		const admin = { admin: true, confirmed: true };
		expect(protectedRefusal('qa', admin, file)).toBeUndefined();
		expect(protectedRefusal('qa', { ...admin, confirmed: false }, file)).toEqual({
			kind: 'confirm',
			title: 'Quality'
		});
		expect(protectedRefusal('qa', { ...admin, admin: false }, file)).toEqual({ kind: 'admin' });
		expect(protectedRefusal('dev', { admin: false, confirmed: false }, file)).toBeUndefined();
		expect(protectedRefusal(undefined, { admin: false, confirmed: false }, file)).toBeUndefined();
	});
});
