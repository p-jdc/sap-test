import { describe, expect, test } from 'vitest';
import { parseSpec } from './spec-parser.js';
import { testNames, testsOfEntries } from './destructive.js';

const specs = [
	parseSpec(
		'fiori/close.spec.ts',
		`for (const plant of ['1010', '1710']) {
	test('close ' + plant, { tag: '@destructive' }, async () => {});
}
test('show the period', async () => {});`
	),
	parseSpec('fiori-old/other.spec.ts', `test('other', async () => {});`),
	parseSpec('webgui/report.spec.ts', `test('report', async () => {});`)
];
const titles = (entries: string[], grep?: string) =>
	testsOfEntries(entries, specs, grep).map((t) => t.title);

describe('the tests a run holds, as the files tell', () => {
	test('a folder, a file, a line; none for all', () => {
		expect(titles(['fiori'])).toEqual(['close 1010', 'close 1710', 'show the period']);
		expect(titles(['fiori/'])).toEqual(['close 1010', 'close 1710', 'show the period']);
		expect(titles(['fiori/close.spec.ts:4'])).toEqual(['show the period']);
		// A line that is no test's counts the whole file.
		expect(titles(['fiori/close.spec.ts:1'])).toHaveLength(3);
		expect(titles([])).toHaveLength(5);
		expect(titles(['fiori', 'fiori/close.spec.ts'])).toHaveLength(3);
	});

	test("Playwright's grep sees the file, the titles and the tags; one it cannot read picks out nothing", () => {
		expect(titles([], '@destructive')).toEqual(['close 1010', 'close 1710']);
		expect(titles([], 'webgui/')).toEqual(['report']);
		expect(titles(['fiori'], '(')).toHaveLength(3);
	});

	test('names the first ones and counts the rest', () => {
		const tests = testsOfEntries(['fiori'], specs);
		expect(testNames(tests, 2)).toBe(
			'fiori/close.spec.ts › close 1010; fiori/close.spec.ts › close 1710 (+1)'
		);
	});
});
