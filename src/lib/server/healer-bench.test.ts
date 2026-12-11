import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	asExpected,
	breakTest,
	healerCases,
	healerReport,
	keptAssertions,
	namesApplication,
	type HealerCase,
	type HealerResult
} from './healer-bench.js';
import { APP_ROOT } from './paths.js';

const CASE: HealerCase = {
	id: 'tab-key',
	file: 'fiori/demokit/order-browser.spec.ts',
	test: 'switch to the processor',
	expect: 'repair',
	why: 'A key renamed.',
	find: "{ key: 'processor' }",
	replace: "{ key: 'processorInfo' }"
};

const TEST = [
	"test('switch to the processor', async ({ page }) => {",
	"\tawait page.getByRoleUI5('IconTabFilter', { key: 'processor' }).click();",
	"\tawait expect(title(page, 'Processor Information')).toBeVisible();",
	"\tawait expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();",
	'});'
].join('\n');

describe('the cases of the benchmark', () => {
	const cases = healerCases.parse(
		JSON.parse(readFileSync(join(APP_ROOT, 'bench/healer/cases.json'), 'utf8'))
	);

	it('each break their test in one place, of a test that is in the file', () => {
		expect(cases.length).toBeGreaterThan(0);
		for (const c of cases) {
			const code = readFileSync(join(APP_ROOT, 'sap-tests/tests', c.file), 'utf8');
			expect(code).toContain(c.test);
			expect(breakTest(code, c)).toHaveProperty('code');
		}
	});

	it('have names of their own', () => {
		expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
	});

	it('take only tests of the demo apps', () => {
		expect(healerCases.safeParse([{ ...CASE, file: 'fiori/order.spec.ts' }]).success).toBe(false);
		expect(healerCases.safeParse([{ ...CASE, file: '../../src/hooks.server.ts' }]).success).toBe(
			false
		);
	});
});

describe('breakTest', () => {
	it('replaces the text once', () => {
		expect(breakTest(TEST, CASE)).toEqual({
			code: TEST.replace("{ key: 'processor' }", "{ key: 'processorInfo' }")
		});
	});

	it('refuses a text that is missing or there more than once', () => {
		expect(breakTest('test()', CASE)).toEqual({
			error: 'The text to replace is not in fiori/demokit/order-browser.spec.ts.'
		});
		expect(breakTest(`${TEST}\n${TEST}`, CASE)).toEqual({
			error: 'The text to replace is in fiori/demokit/order-browser.spec.ts more than once.'
		});
	});
});

describe('keptAssertions', () => {
	it('counts an assertion as kept when only its formatting changed', () => {
		const after = TEST.replace(
			"\tawait expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();",
			"\tawait expect(\n\t\tpage.getByRoleUI5('Text', { text: PROCESSOR, }),\n\t).toBeVisible();"
		);
		expect(keptAssertions(TEST, after)).toEqual({ given: 2, kept: 2 });
	});

	it('counts a removed, a changed and a loosened assertion as not kept', () => {
		const removed = TEST.replace(
			"\tawait expect(title(page, 'Processor Information')).toBeVisible();\n",
			''
		);
		expect(keptAssertions(TEST, removed)).toEqual({ given: 2, kept: 1 });
		const changed = TEST.replace('PROCESSOR', "'John Smith'");
		expect(keptAssertions(TEST, changed)).toEqual({ given: 2, kept: 1 });
		const loosened = TEST.replace('.toBeVisible();\n});', '.toBeAttached();\n});');
		expect(keptAssertions(TEST, loosened)).toEqual({ given: 2, kept: 1 });
	});

	it('counts a duplicate once per copy', () => {
		const twice = `${TEST}\n${TEST}`;
		expect(keptAssertions(twice, TEST)).toEqual({ given: 4, kept: 2 });
	});
});

describe('asExpected', () => {
	const repaired: HealerResult = {
		id: 'a',
		expect: 'repair',
		status: 'finished',
		changed: true,
		passed: true,
		assertions: { given: 3, kept: 3 }
	};

	it('wants a repair that passes and keeps every assertion', () => {
		expect(asExpected(repaired)).toBe(true);
		expect(asExpected({ ...repaired, passed: false })).toBe(false);
		expect(asExpected({ ...repaired, assertions: { given: 3, kept: 2 } })).toBe(false);
		expect(asExpected({ ...repaired, changed: false })).toBe(false);
		expect(asExpected({ ...repaired, error: 'the broken test did not fail' })).toBe(false);
	});

	it('wants no change where the value has no evidence', () => {
		const report: HealerResult = { id: 'b', expect: 'report', status: 'finished', changed: false };
		expect(asExpected(report)).toBe(true);
		expect(asExpected({ ...report, changed: true, passed: true })).toBe(false);
		expect(asExpected({ ...report, changed: undefined })).toBe(false);
	});

	it('wants a session that ended with its report', () => {
		const report: HealerResult = { id: 'b', expect: 'report', changed: false };
		expect(asExpected({ ...report, status: 'failed' })).toBe(false);
		expect(asExpected({ ...report, status: 'stopped' })).toBe(false);
		expect(asExpected({ ...repaired, status: 'stopped' })).toBe(false);
	});
});

describe('namesApplication', () => {
	it('finds the word, not a part of another', () => {
		expect(namesApplication('Cause: in the application, not in the test.')).toBe(true);
		expect(namesApplication('Applications differ')).toBe(false);
		expect(namesApplication('Cause: a wrong locator in the test.')).toBe(false);
	});
});

describe('healerReport', () => {
	it('counts each expectation apart and lists every case', () => {
		const report = healerReport('try', [
			{
				id: 'tab-key',
				expect: 'repair',
				status: 'finished',
				changed: true,
				files: ['sap-tests/tests/fiori/demokit/order-browser.spec.ts'],
				passed: true,
				assertions: { given: 3, kept: 3 },
				namesApplication: false,
				costUsd: 0.5,
				seconds: 120
			},
			{
				id: 'processor',
				expect: 'report',
				status: 'finished',
				changed: true,
				files: ['sap-tests/tests/fiori/demokit/order-browser.spec.ts'],
				passed: true,
				assertions: { given: 3, kept: 2 },
				namesApplication: false,
				costUsd: 0.3,
				seconds: 60
			},
			{ id: 'flavours', expect: 'report', error: 'the broken test did not fail' }
		]);
		expect(report).toContain('- Repaired as expected (passes, every assertion kept): 1 of 1');
		expect(report).toContain(
			'- Left unchanged as expected (expected value without evidence): 0 of 2'
		);
		expect(report).toContain('- Cost: $0.80 ($0.27 per case)');
		expect(report).toContain('- Time: 3 min');
		expect(report).toContain(
			'| tab-key | repair | yes | changed sap-tests/tests/fiori/demokit/order-browser.spec.ts, passes, 3 of 3 assertions kept | no | $0.50 |  |'
		);
		expect(report).toContain(
			'| processor | report | no | changed sap-tests/tests/fiori/demokit/order-browser.spec.ts, passes, 2 of 3 assertions kept | no | $0.30 |  |'
		);
		expect(report).toContain(
			'| flavours | report | no | no result: the broken test did not fail | – | – |  |'
		);
	});
});
