import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { generatorDecision, MAX_TESTS, testFile, type GeneratorLimits } from './generator-rules.js';
import type { ToolInput } from './healer-rules.js';
import { BLANK_SEED, SIGNED_IN_SEED } from './planner-rules.js';

const MCP = 'mcp__playwright-test__';
const allowed = new Set([
	'Read',
	`${MCP}generator_setup_page`,
	`${MCP}generator_read_log`,
	`${MCP}generator_write_test`,
	`${MCP}test_run`,
	`${MCP}browser_navigate`,
	`${MCP}browser_click`,
	`${MCP}browser_file_upload`,
	`${MCP}browser_run_code_unsafe`
]);
let root = '';
const limits: GeneratorLimits = {
	seed: { file: BLANK_SEED, project: 'chromium' },
	hosts: new Set(['sdk.openui5.org']),
	ownTests: []
};
// As sap-tests/systems.json has it: fiori and webgui sign in to "sap", fiori/demokit does not.
const SYSTEMS = new Map([
	['fiori/demokit', undefined],
	['fiori', 'sap'],
	['webgui', 'sap']
]);
const systemOf = (file: string) => SYSTEMS.get(file.slice(0, file.lastIndexOf('/')));
const decide = (tool: string, input: ToolInput, own: Partial<GeneratorLimits> = {}) =>
	generatorDecision(`${MCP}${tool}`, input, root, allowed, { ...limits, ...own });
const write = (fileName: string, own: Partial<GeneratorLimits> = {}, code = 'test code') =>
	decide('generator_write_test', { fileName, code }, own);

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), 'generator-rules-'));
	for (const dir of ['fiori/demokit', 'webgui', '_agents', '_reference'])
		mkdirSync(join(root, 'sap-tests/tests', dir), { recursive: true });
	mkdirSync(join(root, 'sap-tests/helpers'), { recursive: true });
	writeFileSync(join(root, 'sap-tests/tests/fiori/a-person.spec.ts'), '// theirs');
	writeFileSync(join(root, 'sap-tests/tests/not-a-folder'), '');
});
afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

describe('testFile', () => {
	test('is a .spec.ts in an application folder of sap-tests/tests', () => {
		expect(testFile(root, 'sap-tests/tests/fiori/add-to-cart.spec.ts')).toBe(
			'sap-tests/tests/fiori/add-to-cart.spec.ts'
		);
		expect(testFile(root, 'sap-tests/tests/fiori/demokit/check-out.spec.ts')).toBe(
			'sap-tests/tests/fiori/demokit/check-out.spec.ts'
		);
		expect(testFile(root, join(root, 'sap-tests/tests/webgui/va01.spec.ts'))).toBe(
			'sap-tests/tests/webgui/va01.spec.ts'
		);
	});

	test.each([
		['the seeds', 'sap-tests/tests/_agents/seed.spec.ts'],
		['the reference test', 'sap-tests/tests/_reference/x.spec.ts'],
		['the tests folder itself', 'sap-tests/tests/x.spec.ts'],
		['a folder that does not exist', 'sap-tests/tests/newapp/x.spec.ts'],
		['a file where a folder should be', 'sap-tests/tests/not-a-folder/x.spec.ts'],
		['too deep', 'sap-tests/tests/fiori/a/b/x.spec.ts'],
		['a helper', 'sap-tests/helpers/x.spec.ts'],
		['no test file', 'sap-tests/tests/fiori/x.ts'],
		['a setup file', 'sap-tests/tests/fiori/x.setup.ts'],
		['the config', 'sap-tests/playwright.config.ts'],
		['a way out', 'sap-tests/tests/fiori/../../playwright.config.ts'],
		['a way out and back', 'sap-tests/tests/fiori/../_agents/seed.spec.ts'],
		['outside the repository', '/tmp/x.spec.ts'],
		['capitals', 'sap-tests/tests/fiori/X.spec.ts'],
		['a hidden folder', 'sap-tests/tests/.auth/x.spec.ts']
	])('is not %s', (_what, name) => {
		expect(testFile(root, name)).toBeNull();
	});

	test('is nothing without a name', () => {
		expect(testFile(root)).toBeNull();
		expect(testFile(root, '')).toBeNull();
	});
});

describe('generatorDecision', () => {
	test('starts only the seed test of its session, in its project', () => {
		expect(
			decide('generator_setup_page', { plan: 'p', seedFile: BLANK_SEED, project: 'chromium' })
		).toEqual({ allow: true });
		expect(
			decide('generator_setup_page', { plan: 'p', seedFile: BLANK_SEED, project: 'sap' }).allow
		).toBe(false);
		expect(
			decide('generator_setup_page', {
				plan: 'p',
				seedFile: 'sap-tests/tests/fiori/a-person.spec.ts',
				project: 'chromium'
			}).allow
		).toBe(false);
		// Without a seed the server would write one of its own.
		expect(decide('generator_setup_page', { plan: 'p' }).allow).toBe(false);
	});

	test('runs no test, no code in the server, uploads nothing and stays on its hosts', () => {
		expect(decide('test_run', { locations: ['sap-tests/tests/fiori/x.spec.ts'] })).toHaveProperty(
			'reason',
			expect.stringMatching(/only after a person has read it/)
		);
		expect(decide('browser_run_code_unsafe', { code: 'x' }).allow).toBe(false);
		expect(decide('browser_file_upload', { paths: ['/etc/passwd'] }).allow).toBe(false);
		expect(decide('browser_navigate', { url: 'https://sdk.openui5.org/x' }).allow).toBe(true);
		expect(decide('browser_navigate', { url: 'https://example.org/' }).allow).toBe(false);
		expect(decide('browser_click', { element: 'Save' }).allow).toBe(true);
		expect(decide('generator_read_log', {}).allow).toBe(true);
		expect(generatorDecision('Bash', {}, root, allowed, limits).allow).toBe(false);
	});

	test('writes a new test file, and names it', () => {
		expect(write('sap-tests/tests/fiori/add-to-cart.spec.ts')).toEqual({
			allow: true,
			test: 'sap-tests/tests/fiori/add-to-cart.spec.ts'
		});
		expect(write('sap-tests/tests/_agents/seed.spec.ts').allow).toBe(false);
		expect(write('sap-tests/helpers/fiori.ts').allow).toBe(false);
		expect(decide('generator_write_test', { code: 'x' }).allow).toBe(false);
	});

	test("does not replace a test that is there, unless it is this session's", () => {
		const theirs = 'sap-tests/tests/fiori/a-person.spec.ts';
		expect(write(theirs)).toHaveProperty('reason', expect.stringMatching(/exists already/));
		expect(write(theirs, { ownTests: [theirs] })).toEqual({ allow: true, test: theirs });
	});

	test('writes where tests start as its session did: with its sign-in, or without one', () => {
		const blank = { systemOf, folders: ['fiori/demokit'] };
		expect(write('sap-tests/tests/fiori/demokit/cart.spec.ts', blank).allow).toBe(true);
		expect(write('sap-tests/tests/fiori/cart.spec.ts', blank)).toHaveProperty(
			'reason',
			expect.stringMatching(/has no sign-in.*fiori\/demokit/)
		);
		const signedIn = {
			systemOf,
			folders: ['fiori', 'webgui'],
			seed: { file: SIGNED_IN_SEED, project: 'sap' }
		};
		expect(write('sap-tests/tests/fiori/order.spec.ts', signedIn).allow).toBe(true);
		expect(write('sap-tests/tests/webgui/va01.spec.ts', signedIn).allow).toBe(true);
		expect(write('sap-tests/tests/fiori/demokit/order.spec.ts', signedIn)).toHaveProperty(
			'reason',
			expect.stringMatching(/signed in to "sap".*fiori, webgui/)
		);
	});

	test('counts every write it was allowed, also one that has not ended', () => {
		const asked = Array.from(
			{ length: MAX_TESTS },
			(_, n) => `sap-tests/tests/fiori/t${n}.spec.ts`
		);
		expect(write('sap-tests/tests/fiori/one-more.spec.ts', { asked }).allow).toBe(false);
		// Not its own yet, so not to be written over; the limit does not count it twice.
		expect(write('sap-tests/tests/fiori/t0.spec.ts', { asked }).allow).toBe(true);
	});

	test('writes a limited number of files, of a limited size', () => {
		const ownTests = Array.from(
			{ length: MAX_TESTS },
			(_, n) => `sap-tests/tests/fiori/t${n}.spec.ts`
		);
		expect(write('sap-tests/tests/fiori/one-more.spec.ts', { ownTests }).allow).toBe(false);
		// One of its own may still be corrected.
		expect(write('sap-tests/tests/fiori/t0.spec.ts', { ownTests }).allow).toBe(true);
		expect(write('sap-tests/tests/fiori/big.spec.ts', {}, 'x'.repeat(60_001)).allow).toBe(false);
		expect(write('sap-tests/tests/fiori/empty.spec.ts', {}, '  ').allow).toBe(false);
	});
});
