// Tests tagged @destructive (sap-tests/sap-plugin/destructive.ts) never run on a protected
// landscape: playwright.config.ts leaves them out of such a run, whoever starts it. The app names
// them beforehand, from the files as written (spec-parser.ts): in the question before the run, in
// the run's log, and in its refusal of a run that would hold nothing else.
import { isDestructive } from '#lib/shared/destructive.js';
import type { SpecFile, SpecTest } from '#lib/shared/types.js';
import { listSpecs } from './specs.js';
import { TESTS_DIR } from './paths.js';
import { landscapes } from './systems.js';

const isNumber = (part: string | undefined) => part !== undefined && /^\d+$/.test(part);

/** A location argument as Playwright reads it: `file`, `file:line` or `file:line:column`. */
function locationOf(entry: string): { file: string; line?: number } {
	const parts = entry.split(':');
	// The file comes first, so at most all parts but one are numbers.
	const numbers = Math.min(
		isNumber(parts.at(-1)) ? (isNumber(parts.at(-2)) ? 2 : 1) : 0,
		parts.length - 1
	);
	if (numbers === 0) return { file: entry };
	return { file: parts.slice(0, -numbers).join(':'), line: Number(parts.at(-numbers)) };
}

/**
 * The tests a run of these entries holds, as far as the files tell: never fewer than Playwright
 * runs, so that a run is not refused for tests it would not hold. An entry is relative to tests/:
 * a folder, a file or `file:line`; none means every test. Playwright reads `tests/<entry>` as a
 * regular expression, case ignored, anywhere in a file's absolute path (so `fiori` also runs
 * fiori-old/). Here it is read as plain text, so that no pattern from a caller runs in the server;
 * that differs only for paths with special characters. A line that is no test's (a describe
 * block's) counts the whole file. The run's grep is not applied: it can only run fewer.
 */
export function testsOfEntries(
	entries: readonly string[],
	specs: readonly SpecFile[],
	root: string = TESTS_DIR
): SpecTest[] {
	const pathOf = (spec: SpecFile) => `${root}/${spec.file}`.replaceAll('\\', '/').toLowerCase();
	const picked =
		entries.length === 0
			? specs.flatMap((spec) => spec.tests)
			: entries.flatMap((entry) => {
					const { file, line } = locationOf(entry);
					const needle = `tests/${file}`.toLowerCase();
					return specs
						.filter((spec) => pathOf(spec).includes(needle))
						.flatMap((spec) => {
							const at = spec.tests.filter((test) => test.line === line);
							return at.length > 0 ? at : spec.tests;
						});
				});
	// Tests from a loop share a key; their lines differ.
	return [...new Map(picked.map((test) => [`${test.key}:${test.line}`, test])).values()];
}

/** What a run on a protected landscape leaves out: the landscape's title, the tests, and whether that is all of them. */
export type LeftOut = { landscape: string; tests: SpecTest[]; all: boolean };

/**
 * The tests tagged @destructive that a run of these entries on `target` leaves out. Undefined when
 * the target is not protected or the run holds none of them.
 */
export function leftOutOn(
	target: string | undefined,
	entries: readonly string[],
	specs: readonly SpecFile[] = listSpecs()
): LeftOut | undefined {
	if (target === undefined) return undefined;
	const landscape = landscapes().find((l) => l.id === target && l.protected);
	if (!landscape) return undefined;
	const tests = testsOfEntries(entries, specs);
	const out = tests.filter((test) => isDestructive(test));
	if (out.length === 0) return undefined;
	return { landscape: landscape.title, tests: out, all: out.length === tests.length };
}

/** The tests by file and title, the first `max` of them and how many more. */
export function testNames(tests: readonly SpecTest[], max = 10): string {
	const names = tests.slice(0, max).map((t) => `${t.file} › ${t.titlePath.join(' › ')}`);
	const more = tests.length - names.length;
	return names.join('; ') + (more > 0 ? ` (+${more})` : '');
}
