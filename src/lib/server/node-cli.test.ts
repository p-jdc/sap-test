import { describe, expect, test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { delimiter } from 'node:path';
import { IDOC_SAP_SETTINGS } from '#lib/shared/idoc.js';
import { OCTANE_SETTINGS } from '#lib/shared/octane.js';
import { SIGNAVIO_SETTINGS } from '#lib/shared/signavio.js';
import { TESTS_REPOSITORY_SETTINGS } from '#lib/shared/changes.js';
import { UFT_SETTINGS } from '#lib/shared/uft.js';
import {
	APP_SECRETS,
	childEnv,
	extraChildNames,
	nodeWarning,
	playwrightNode,
	REQUIRED_NODE_MAJOR
} from './node-cli.js';
import { TESTS_ROOT } from './paths.js';

describe('childEnv', () => {
	const parent = {
		PATH: ['/tmp/bun-node-123', '/usr/bin'].join(delimiter),
		SAP_URL: 'https://sap.example.com',
		...Object.fromEntries(APP_SECRETS.map((name) => [name, `secret of ${name}`]))
	};

	test("the app's secrets stay in the app", () => {
		const env = childEnv({}, parent);
		for (const name of APP_SECRETS) expect(env).not.toHaveProperty(name);
		expect(JSON.stringify(env)).not.toContain('secret of');
	});

	test("the IDoc receiver's SAP systems are empty unless given, so a run's dotenv can't fill them", () => {
		const env = childEnv({}, { ...parent, IDOC_EWM_PASSWORD: 'ewm-pw', IDOC_S4_URL: 'https://s4' });
		expect(env).toMatchObject({ IDOC_EWM_PASSWORD: '', IDOC_S4_URL: '', IDOC_S4_USER: '' });
		// The receiver gets them as extras.
		expect(childEnv({ IDOC_S4_URL: 'https://s4' }, parent).IDOC_S4_URL).toBe('https://s4');
	});

	test("the Octane importer's settings are empty, so no run or recording gets the API key", () => {
		const env = childEnv({}, { ...parent, OCTANE_CLIENT_SECRET: 'key', OCTANE_URL: 'https://o' });
		expect(env).toMatchObject({ OCTANE_CLIENT_SECRET: '', OCTANE_URL: '', OCTANE_CLIENT_ID: '' });
	});

	test('the repository UFT tests are read from is empty: only the app reads it', () => {
		const env = childEnv({}, { ...parent, UFT_GIT_URL: 'https://git', UFT_GIT_TOKEN: 'token' });
		expect(env).toMatchObject({ UFT_GIT_URL: '', UFT_GIT_TOKEN: '', UFT_GIT_USER: '' });
	});

	test('the Signavio workspace and its technical user are empty: only the app reads them', () => {
		const env = childEnv({}, { ...parent, SIGNAVIO_PASSWORD: 'pw', SIGNAVIO_URL: 'https://s' });
		expect(env).toMatchObject({ SIGNAVIO_PASSWORD: '', SIGNAVIO_URL: '', SIGNAVIO_USER: '' });
	});

	test('a run started outside the app drops them too (sap-tests/playwright.config.ts)', () => {
		// The settings childEnv empties, set as a terminal or the environment file would set them.
		const names = [
			...IDOC_SAP_SETTINGS,
			...OCTANE_SETTINGS,
			...UFT_SETTINGS,
			...TESTS_REPOSITORY_SETTINGS,
			...SIGNAVIO_SETTINGS
		];
		const script = `await import('./playwright.config.ts');
			console.log(JSON.stringify(${JSON.stringify(names)}.filter((n) => n in process.env)));`;
		const run = spawnSync('bun', ['-e', script], {
			cwd: TESTS_ROOT,
			encoding: 'utf8',
			env: { ...process.env, ...Object.fromEntries(names.map((n) => [n, 'secret'])) }
		});
		expect(run.stderr).toBe('');
		// The names still set after the config ran: none.
		expect(run.stdout.trim().split('\n').at(-1)).toBe('[]');
	});

	test('the settings and the system are passed on, without the node shim, plus the extras', () => {
		const env = childEnv(
			{ SYSTEM: 'sap' },
			{
				...parent,
				HOME: '/home/app',
				https_proxy: 'http://proxy:8080',
				LC_ALL: 'de_CH.UTF-8',
				MFS_HOST: '0.0.0.0',
				PLAYWRIGHT_BROWSERS_PATH: '/browsers',
				NODE_EXTRA_CA_CERTS: '/ca.pem'
			}
		);
		expect(env).toMatchObject({
			SAP_URL: 'https://sap.example.com',
			SYSTEM: 'sap',
			PATH: '/usr/bin',
			HOME: '/home/app',
			https_proxy: 'http://proxy:8080',
			LC_ALL: 'de_CH.UTF-8',
			MFS_HOST: '0.0.0.0',
			PLAYWRIGHT_BROWSERS_PATH: '/browsers',
			NODE_EXTRA_CA_CERTS: '/ca.pem'
		});
	});

	test('a variable on no list stays in the app', () => {
		const env = childEnv(
			{},
			{
				...parent,
				AWS_SECRET_ACCESS_KEY: 'cloud',
				KUBERNETES_SERVICE_HOST: '10.0.0.1',
				DATABASE_URL: 'postgres://u:p@db',
				TEST_APP_AUTH: 'passkey',
				GOOGLE_VERTEX_PROJECT: 'company-ai'
			}
		);
		expect(Object.keys(env).toSorted()).toEqual(
			[
				'PATH',
				'SAP_URL',
				...IDOC_SAP_SETTINGS,
				...OCTANE_SETTINGS,
				...UFT_SETTINGS,
				...TESTS_REPOSITORY_SETTINGS,
				...SIGNAVIO_SETTINGS
			].toSorted()
		);
	});

	test('a system of systems.json keeps its settings, whatever they are called', () => {
		// ARIBA_URL matches no prefix: it is passed on because systems.json names it.
		const env = childEnv({}, { ...parent, ARIBA_URL: 'https://ariba.example.com' });
		expect(env.ARIBA_URL).toBe('https://ariba.example.com');
	});

	test('TEST_APP_CHILD_ENV names more variables to pass on, but never a secret of the app', () => {
		const env = childEnv(
			{},
			{ ...parent, MY_FLAG: '1', OTHER: '2', TEST_APP_CHILD_ENV: 'MY_FLAG, BETTER_AUTH_SECRET' }
		);
		expect(env.MY_FLAG).toBe('1');
		expect(env).not.toHaveProperty('OTHER');
		expect(env).not.toHaveProperty('BETTER_AUTH_SECRET');
		expect(extraChildNames({ TEST_APP_CHILD_ENV: 'MY_FLAG, ,OTHER_URL' })).toEqual([
			'MY_FLAG',
			'OTHER_URL'
		]);
		expect(extraChildNames({})).toEqual([]);
	});
});

describe('nodeWarning', () => {
	test('the supported major passes', () => {
		expect(nodeWarning(`v${REQUIRED_NODE_MAJOR}.23.5`, '/usr/bin/node')).toBeNull();
	});

	test('another major names the version, the binary and the fix', () => {
		const warning = nodeWarning('v26.13.1', '/opt/homebrew/bin/node');
		expect(warning).toContain('v26.13.1');
		expect(warning).toContain('/opt/homebrew/bin/node');
		expect(warning).toContain(`only tested on Node ${REQUIRED_NODE_MAJOR}`);
		expect(warning).toContain('PLAYWRIGHT_NODE');
	});

	test('a major that only starts with the right digits is not mistaken for it', () => {
		expect(nodeWarning(`v${REQUIRED_NODE_MAJOR}0.1.0`, 'node')).not.toBeNull();
	});

	test('a node that cannot be run is reported', () => {
		expect(nodeWarning(null, '/missing/node')).toContain('/missing/node --version');
	});
});

test('playwrightNode reports the node it found', () => {
	const node = playwrightNode();
	expect(node.version).toMatch(/^v\d+\./);
	expect(node.warning).toBe(nodeWarning(node.version, node.path));
});
