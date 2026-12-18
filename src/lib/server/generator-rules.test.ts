import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
	assertions,
	generatorDecision,
	MAX_RUNS,
	MAX_TESTS,
	runOutcome,
	testFile,
	unfitToRun,
	type GeneratorLimits
} from './generator-rules.js';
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

	test('runs no test outside the run boundary, no code in the server, uploads nothing and stays on its hosts', () => {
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

describe('running its own tests', () => {
	const own = 'sap-tests/tests/fiori/demokit/own.spec.ts';
	const CODE = [
		"import { test, expect } from '../../../sap-plugin';",
		"import { button } from '../../../helpers/fiori';",
		"test('x', async ({ page }) => {",
		"	await button(page, 'Go').click();",
		"	await expect(page).toHaveTitle('a');",
		'	expect.soft(1).toBe(1);',
		'});'
	].join('\n');
	const bounded = { ownTests: [own], runs: {} };
	const run = (input: ToolInput, more: Partial<GeneratorLimits> = {}) =>
		decide('test_run', input, { ...bounded, ...more });
	const chromium = { projects: ['chromium'] };

	beforeAll(() => {
		writeFileSync(join(root, own), CODE);
		writeFileSync(join(root, 'sap-tests/tests/fiori/demokit/other.spec.ts'), CODE);
	});

	test('inside the run boundary a test of the session runs, alone and in its project', () => {
		expect(run({ locations: [own], ...chromium })).toEqual({ allow: true, runs: own });
		// From the test project, and with a line.
		expect(run({ locations: ['tests/fiori/demokit/own.spec.ts:3'], ...chromium })).toEqual({
			allow: true,
			runs: own
		});
		expect(run({ locations: [join(root, own)], ...chromium })).toEqual({ allow: true, runs: own });
	});

	test('without the boundary it still runs none', () => {
		expect(
			decide('test_run', { locations: [own], ...chromium }, { ownTests: [own] })
		).toHaveProperty('reason', expect.stringMatching(/only after a person has read it/));
	});

	test("not a person's test, a folder, several files, every test or another project", () => {
		const refused = [
			{ locations: ['sap-tests/tests/fiori/a-person.spec.ts'], ...chromium },
			{ locations: ['sap-tests/tests/fiori/demokit/other.spec.ts'], ...chromium },
			{ locations: ['sap-tests/tests/fiori'], ...chromium },
			{ locations: [own, 'sap-tests/tests/fiori/demokit/other.spec.ts'], ...chromium },
			{ locations: ['sap-tests/tests/_agents/seed.spec.ts'], ...chromium },
			// Playwright reads a location as a pattern: these name the own test as a path, and as a
			// pattern every test.
			{ locations: [`s|x/../${own}`], ...chromium },
			{ locations: [`x/../${own}`], ...chromium },
			{ locations: [`./${own}`], ...chromium },
			{ locations: [`/${own}/`], ...chromium },
			{ locations: ['own.spec.ts'], ...chromium },
			{ locations: [`${own}|.*`], ...chromium },
			{ ...chromium },
			{ locations: 'everything', ...chromium }
		];
		expect(refused.map((input) => run(input).allow)).toEqual(refused.map(() => false));
		expect(run({ locations: [own] })).toHaveProperty('reason', expect.stringMatching(/projects/));
		expect(run({ locations: [own], projects: ['sap'] }).allow).toBe(false);
		expect(run({ locations: [own], projects: ['chromium', 'sap'] }).allow).toBe(false);
		// One it was allowed to write and that is not there.
		expect(
			run(
				{ locations: ['sap-tests/tests/fiori/demokit/gone.spec.ts'], ...chromium },
				{
					ownTests: [own, 'sap-tests/tests/fiori/demokit/gone.spec.ts']
				}
			).allow
		).toBe(false);
	});

	test('a test runs a limited number of times', () => {
		expect(run({ locations: [own], ...chromium }, { runs: { [own]: MAX_RUNS - 1 } }).allow).toBe(
			true
		);
		expect(run({ locations: [own], ...chromium }, { runs: { [own]: MAX_RUNS } })).toHaveProperty(
			'reason',
			expect.stringMatching(/has run 3 times/)
		);
	});

	test('a test that reaches for more than a test needs is not run', () => {
		const unfit = 'sap-tests/tests/fiori/demokit/unfit.spec.ts';
		writeFileSync(join(root, unfit), `import { readFileSync } from 'node:fs';\n${CODE}`);
		expect(run({ locations: [unfit], ...chromium }, { ownTests: [unfit] })).toHaveProperty(
			'reason',
			expect.stringMatching(/is not run here: it imports from 'node:fs'/)
		);
	});

	test('a test that has run is not written again with fewer assertions', () => {
		const fewer = CODE.replace("	await expect(page).toHaveTitle('a');\n", '');
		const ran = { ...bounded, runs: { [own]: 1 } };
		expect(write(own, ran, fewer)).toHaveProperty(
			'reason',
			expect.stringMatching(/had 2 assertions when it ran and this version has 1/)
		);
		expect(write(own, ran, CODE.replace("'a'", "'b'"))).toEqual({ allow: true, test: own });
		// Commented out is removed.
		expect(
			write(own, ran, CODE.replace('	await expect(page)', '	// await expect(page)')).allow
		).toBe(false);
		expect(write(own, ran, `${CODE}\nexpect(2).toBe(2);`).allow).toBe(true);
		// Before its first run it is still being written; without the boundary nothing ran.
		expect(write(own, bounded, fewer).allow).toBe(true);
		expect(write(own, { ownTests: [own] }, fewer).allow).toBe(true);
	});
});

describe('unfitToRun', () => {
	const at = 'sap-tests/tests/fiori/demokit/x.spec.ts';
	const plugin = "import { test, expect } from '../../../sap-plugin';\n";

	test('takes a test that imports the plugin, the helpers, the blocks and the test data', () => {
		const code = [
			plugin,
			"import { button } from '../../../helpers/fiori';",
			"import { createSalesOrderInFiori } from '../../../blocks/o2c/sales-order';",
			"import { testData } from '../../../test-data/catalog';",
			'// 3. Process the order and require a text',
			"test('x', async ({ page }) => { await expect(page).toHaveTitle('The process', { timeout: 20_000 }); });"
		].join('\n');
		expect(unfitToRun(code, at)).toBeUndefined();
		// One folder up, the same import leaves the three folders.
		expect(unfitToRun(plugin, 'sap-tests/tests/fiori/x.spec.ts')).toMatch(/imports from/);
	});

	test.each<[string, RegExp]>([
		["import { test } from '@playwright/test';", /imports from '@playwright\/test'/],
		["import fs from 'node:fs';", /imports from 'node:fs'/],
		["import '../../../../src/lib/server/paths';", /imports from/],
		["import { x } from '../../_agents/seed.spec';", /imports from/],
		["import { x } from '../../../blocks-old/x';", /imports from/],
		["export * from 'child_process';", /imports from/],
		["import {readFileSync}from 'node:fs';", /imports from 'node:fs'/],
		[
			"import fs, {\n  // re-export, import-free\n  readFileSync } from 'node:fs';",
			/imports from 'node:fs'/
		],
		["import {/*import*/ readFileSync} from 'node:fs';", /imports from 'node:fs'/],
		["import { a, // import.\n readFileSync } from 'node:fs';", /imports from 'node:fs'/],
		["import fs /*export*/ from 'node:fs';", /imports from 'node:fs'/],
		["import { readFileSync as export$ } from 'node:fs';", /imports from 'node:fs'/],
		["import { readFileSync as importé } from 'node:fs';", /imports from 'node:fs'/],
		["const fs = require('node:fs');", /require/],
		["const m = await import('node:fs');", /dynamic/],
		['const home = process.env.HOME;', /`process`/],
		["const key = process['env'];", /`process`/],
		['const g = globalThis;', /globalThis/],
		["eval('1');", /built from a text/],
		["new Function('return 1')();", /built from a text/],
		['test.setTimeout(600_000);', /time limit/],
		['test.slow();', /time limit/],
		['test.describe.configure({ timeout: 0 });', /time limit/],
		['test.fail();', /without its checks/],
		["test.fixme('x', async () => {});", /without its checks/],
		["test.skip('x', async () => {});", /without its checks/],
		["test.only('x', async () => {});", /without its checks/],
		["test.describe.only('x', () => {});", /without its checks/]
	])('will not run %s', (code, reason) => {
		expect(unfitToRun(`${plugin}${code}`, at)).toMatch(reason);
	});

	test('reads a long file without an import source in one pass', () => {
		// Before, each `import` scanned to the end of the file: 21 s for this one.
		const started = performance.now();
		expect(unfitToRun(`${plugin}${'import '.repeat(100_000)}`, at)).toBeUndefined();
		expect(performance.now() - started).toBeLessThan(1000);
	});
});

/** What a tool of the MCP server answers. */
const answer = (text: string) => ({ content: [{ type: 'text', text }] });

describe('runOutcome', () => {
	test('is passed only when a test passed and none failed or was left out', () => {
		expect(runOutcome(answer('Running 1 test using 1 worker\n  1 passed (3.2s)'))).toBe('passed');
		expect(runOutcome(answer('  1 failed\n    [chromium] › x.spec.ts:5:2 › x'))).toBe('failed');
		expect(runOutcome(answer('  1 flaky\n  1 passed (9s)'))).toBe('failed');
		expect(runOutcome(answer('  1 passed\n  1 did not run'))).toBe('failed');
		expect(runOutcome(answer('  1 interrupted'))).toBe('failed');
		expect(runOutcome(answer('  1 skipped\n  1 passed (2s)'))).toBe('failed');
		expect(runOutcome(answer('Error: No tests found'))).toBe('failed');
		expect(runOutcome(answer('  0 passed'))).toBe('failed');
		expect(runOutcome(null)).toBe('failed');
	});
});

describe('assertions', () => {
	test('counts every form of expect', () => {
		expect(
			assertions(
				'await expect(a).toBeVisible(); expect.soft(b).toBe(1); await expect.poll(() => c).toBe(2); expected(3); const expect2 = 1;'
			)
		).toBe(3);
		expect(assertions('')).toBe(0);
	});

	test('does not count an assertion in a comment', () => {
		expect(
			assertions(
				[
					"await expect(page).toHaveURL('https://example.org/a'); // expect(this) too",
					'// await expect(a).toBeVisible();',
					'/* await expect(b).toBeVisible();',
					'   expect(c).toBe(1); */',
					'expect(d).toBe(2);'
				].join('\n')
			)
		).toBe(2);
	});
});
