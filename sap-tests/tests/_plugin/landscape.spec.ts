// A run on one system of a landscape (systems.json, `targets`; sap-plugin/landscape.ts): the
// target's settings under the plain names, nothing of another target in the run.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '../../sap-plugin';
import { DESTRUCTIVE } from '../../sap-plugin/destructive';
import {
	applyTarget,
	destructiveFilter,
	protectedLandscape,
	systemsOnTarget,
	targetMissing,
	TARGET_SETTING
} from '../../sap-plugin/landscape';
import { parseSystems } from '../../sap-plugin/systems';
import { landscapes, systemOnTarget, targetSetting } from '../../sap-plugin/systems-schema';

const DEV = { hosts: ['s4-dev.example.com'], client: '100', role: 'development' };
const QA = { hosts: ['s4-qa.example.com'], client: '200', role: 'test' };

const sap = (targets: unknown, more: Record<string, unknown> = {}) => ({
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
	targets,
	...more
});
const ariba = {
	id: 'ariba',
	title: 'Ariba',
	signIn: { method: 'form', user: 'User', password: 'Password', submit: 'Login' },
	env: { url: 'ARIBA_URL', user: 'ARIBA_USER', password: 'ARIBA_PASS' },
	tests: ['ariba']
};
const file = (...systems: unknown[]) => JSON.stringify({ systems });
const twoTargets = [
	{ id: 'dev', title: 'Development', target: DEV, testData: 'dev-100' },
	{ id: 'pre-prod', title: 'Pre-production', target: QA, testData: 'qas-200', protected: true }
];

test('systems.json: targets, each with its hosts and values file', () => {
	const [system, other] = parseSystems(file(sap(twoTargets), ariba));
	expect(system.targets).toEqual(twoTargets);
	expect(landscapes([system, other])).toEqual([
		{ id: 'dev', title: 'Development', protected: false, systems: ['sap'] },
		{ id: 'pre-prod', title: 'Pre-production', protected: true, systems: ['sap'] }
	]);
	// The first target keeps the names; the others add their id.
	expect(targetSetting(system, 'dev', 'SAP_URL')).toBe('SAP_URL');
	expect(targetSetting(system, 'pre-prod', 'SAP_URL')).toBe('SAP_URL_PRE_PROD');
	const onPreProd = systemOnTarget(system, 'pre-prod');
	expect(onPreProd?.env).toEqual({
		url: 'SAP_URL_PRE_PROD',
		user: 'SAP_USERNAME_PRE_PROD',
		password: 'SAP_PASSWORD_PRE_PROD'
	});
	expect(onPreProd?.users?.[0]?.env.password).toBe('SAP_SALES_1_PASSWORD_PRE_PROD');
	expect(onPreProd?.target).toEqual(QA);
	expect(onPreProd?.testData).toBe('qas-200');
	expect(systemOnTarget(system, 'qa')).toBeUndefined();
	expect(systemOnTarget(other, 'qa')).toBe(other);
});

test('systems.json: refuses targets without a guard, twice the same, or next to a target of the system', () => {
	const bad: [unknown, RegExp][] = [
		[sap([]), /targets must be a list of at least one target/],
		[sap([{ id: 'dev', title: 'Development' }]), /targets\[0\]\.target is missing/],
		[
			sap([{ id: 'Dev', title: 'Development', target: DEV }]),
			/targets\[0\]\.id must be lower case/
		],
		[
			sap([
				{ id: 'dev', title: 'A', target: DEV },
				{ id: 'dev', title: 'B', target: QA }
			]),
			/the id "dev" is used twice/
		],
		[
			sap([{ id: 'dev', title: 'A', target: DEV, protected: 'yes' }]),
			/protected must be true or false/
		],
		[
			sap([{ id: 'dev', title: 'A', target: DEV, testData: 'example' }]),
			/testData must be the name/
		],
		[sap([{ id: 'dev', title: 'A', target: DEV, url: 'X_URL' }]), /unknown key "url"/],
		[sap(twoTargets, { target: DEV }), /has "target" and "testData" in each target/],
		[sap(twoTargets, { testData: 'dev-100' }), /has "target" and "testData" in each target/],
		// Runs without a choice, recordings and the AI assistants go to the first target.
		[sap([twoTargets[1], twoTargets[0]]), /targets\[0\]: the first target cannot be protected/]
	];
	for (const [system, message] of bad)
		expect(() => parseSystems(file(system)), JSON.stringify(system)).toThrow(message);
	// A target's setting must not be another system's: target "url" reads SAP_URL_URL.
	expect(() =>
		parseSystems(
			file(sap([twoTargets[0], { id: 'url', title: 'URL', target: QA }]), {
				...ariba,
				env: { url: 'SAP_URL_URL', user: 'ARIBA_USER', password: 'ARIBA_PASS' }
			})
		)
	).toThrow(/the setting SAP_URL_URL is used twice/);
});

test("applyTarget: the chosen target's values under the plain names, nothing of another target", () => {
	const systems = parseSystems(file(sap(twoTargets), ariba));
	const env: NodeJS.ProcessEnv = {
		[TARGET_SETTING]: 'pre-prod',
		SAP_URL: 'https://s4-dev.example.com',
		SAP_USERNAME: 'DEV_USER',
		SAP_PASSWORD: 'dev-secret',
		SAP_SALES_1_USERNAME: 'DEV_SALES',
		SAP_SALES_1_PASSWORD: 'dev-sales',
		SAP_URL_PRE_PROD: 'https://s4-qa.example.com',
		SAP_USERNAME_PRE_PROD: 'QA_USER',
		SAP_PASSWORD_PRE_PROD: 'qa-secret',
		ARIBA_URL: 'https://ariba.example.com'
	};
	applyTarget(systems, env);
	expect(env.SAP_URL).toBe('https://s4-qa.example.com');
	expect(env.SAP_USERNAME).toBe('QA_USER');
	expect(env.SAP_PASSWORD).toBe('qa-secret');
	// Pre-production has no sales user: the development one never stands in for it.
	expect(env.SAP_SALES_1_USERNAME).toBeUndefined();
	expect(env.SAP_SALES_1_PASSWORD).toBeUndefined();
	expect(Object.keys(env).filter((name) => name.endsWith('_PRE_PROD'))).toEqual([]);
	// A system without targets keeps its one address.
	expect(env.ARIBA_URL).toBe('https://ariba.example.com');

	// A worker inherits the values; the environment file brings the development ones back.
	Object.assign(env, {
		SAP_SALES_1_USERNAME: 'DEV_SALES',
		SAP_SALES_1_PASSWORD: 'dev-sales',
		SAP_PASSWORD_PRE_PROD: 'qa-secret'
	});
	applyTarget(systems, env);
	expect(env.SAP_URL).toBe('https://s4-qa.example.com');
	expect(env.SAP_SALES_1_USERNAME).toBeUndefined();
	expect(env.SAP_SALES_1_PASSWORD).toBeUndefined();
	expect(env.SAP_PASSWORD_PRE_PROD).toBeUndefined();

	// Set up for one target, the run does not switch to another halfway.
	env[TARGET_SETTING] = 'dev';
	expect(() => applyTarget(systems, env)).toThrow(/set up for the target "pre-prod"/);
});

test('applyTarget: without a choice each system runs on its first target', () => {
	const systems = parseSystems(file(sap(twoTargets)));
	const env: NodeJS.ProcessEnv = {
		SAP_URL: 'https://s4-dev.example.com',
		SAP_URL_PRE_PROD: 'https://s4-qa.example.com'
	};
	applyTarget(systems, env);
	expect(env).toEqual({
		SAP_URL: 'https://s4-dev.example.com',
		SAP_TEST_TARGET_APPLIED: ':SAP_USERNAME,SAP_PASSWORD,SAP_SALES_1_USERNAME,SAP_SALES_1_PASSWORD'
	});
	expect(systemsOnTarget(systems, undefined)[0]?.target).toEqual(DEV);
	expect(systemsOnTarget(systems, undefined)[0]?.testData).toBe('dev-100');
});

test('a target no system has stops the run; a system without the chosen target is signed in nowhere', () => {
	const systems = parseSystems(file(sap(twoTargets), ariba));
	expect(() => applyTarget(systems, { [TARGET_SETTING]: 'prod' })).toThrow(
		/SAP_TEST_TARGET is "prod", but no system in systems.json has a target of that id \(dev, pre-prod\)/
	);
	const two = parseSystems(
		file(sap(twoTargets), { ...ariba, targets: [{ id: 'dev', title: 'Development', target: DEV }] })
	);
	const env: NodeJS.ProcessEnv = {
		[TARGET_SETTING]: 'pre-prod',
		ARIBA_URL: 'https://ariba.example.com'
	};
	applyTarget(two, env);
	expect(env.ARIBA_URL).toBeUndefined();
	const [, onPreProd] = systemsOnTarget(two, 'pre-prod');
	expect(onPreProd?.target?.hosts).toEqual([]);
	const [, aribaInFile] = two;
	expect(targetMissing(aribaInFile, 'pre-prod')).toMatch(/Ariba has no target "pre-prod"/);
	expect(targetMissing(aribaInFile, 'dev')).toBeUndefined();
	expect(targetMissing(aribaInFile, undefined)).toBeUndefined();
});

test('a protected landscape leaves out the tests tagged @destructive', () => {
	const systems = parseSystems(file(sap(twoTargets), ariba));
	expect(protectedLandscape(systems, 'pre-prod')).toMatchObject({
		id: 'pre-prod',
		title: 'Pre-production'
	});
	expect(protectedLandscape(systems, 'dev')).toBeUndefined();
	// Without a choice each system runs on its first target, which cannot be protected.
	expect(protectedLandscape(systems, undefined)).toBeUndefined();
	// Playwright's grep sees the title path and the tags, joined by spaces.
	expect(DESTRUCTIVE.test('orders.spec.ts close the period @destructive')).toBe(true);
	expect(DESTRUCTIVE.test('orders.spec.ts close the period @destructive @smoke')).toBe(true);
	expect(DESTRUCTIVE.test('orders.spec.ts close the period @destructive-check')).toBe(false);
	expect(DESTRUCTIVE.test('orders.spec.ts close the period')).toBe(false);
});

test('playwright.config.ts leaves them out for every project', () => {
	const systems = parseSystems(file(sap(twoTargets), ariba));
	expect(destructiveFilter(systems, 'pre-prod')).toEqual({ grepInvert: DESTRUCTIVE });
	expect(destructiveFilter(systems, 'dev')).toEqual({});
	expect(destructiveFilter(systems, undefined)).toEqual({});
	// Read as text: loading the config here would bring the passwords of the environment file
	// back into this worker. The filter sits at the top level, and no project replaces it with a
	// grepInvert of its own.
	const config = readFileSync(
		join(import.meta.dirname, '..', '..', 'playwright.config.ts'),
		'utf8'
	);
	expect(config).toContain('\n\t...destructiveFilter(systemsInFile()),\n');
	expect(config).not.toMatch(/grepInvert/);
});
