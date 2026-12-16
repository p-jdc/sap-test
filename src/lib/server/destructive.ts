// Tests tagged @destructive (sap-tests/sap-plugin/destructive.ts) never run on a protected
// landscape: playwright.config.ts leaves them out of such a run, whoever starts it. The app names
// them beforehand, from the files as written (spec-parser.ts): in the question before the run, in
// the run's log, and in its refusal of a run that would hold nothing else.
import { isDestructive } from '#lib/shared/destructive.js';
import type { SpecFile, SpecTest } from '#lib/shared/types.js';
import { listSpecs } from './specs.js';
import { landscapes } from './systems.js';

/** Playwright's grep, when it is a pattern at all; an invalid one picks nothing out here. */
function grepPattern(grep: string | undefined): RegExp | undefined {
	if (!grep) return undefined;
	try {
		return new RegExp(grep);
	} catch {
		return undefined;
	}
}

/**
 * The tests a run of these entries holds, as far as the files tell. An entry is relative to tests/:
 * a folder, a file or `file:line`; none means every test. A line that is no test's (a describe
 * block's) counts the whole file, and so does a grep this cannot read: more rather than fewer.
 */
export function testsOfEntries(
	entries: readonly string[],
	specs: readonly SpecFile[],
	grep?: string
): SpecTest[] {
	const picked =
		entries.length === 0
			? specs.flatMap((spec) => spec.tests)
			: entries.flatMap((entry) => {
					const [path = '', line] = entry.split(':');
					const folder = path.replace(/\/+$/, '') + '/';
					return specs
						.filter((spec) => spec.file === path || spec.file.startsWith(folder))
						.flatMap((spec) => {
							const at = spec.tests.filter((test) => String(test.line) === line);
							return at.length > 0 ? at : spec.tests;
						});
				});
	// Tests from a loop share a key; their lines differ.
	const unique = [...new Map(picked.map((test) => [`${test.key}:${test.line}`, test])).values()];
	const pattern = grepPattern(grep);
	if (!pattern) return unique;
	return unique.filter((test) =>
		pattern.test([test.file, ...test.titlePath, ...(test.tags ?? [])].join(' '))
	);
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
	grep?: string,
	specs: readonly SpecFile[] = listSpecs()
): LeftOut | undefined {
	if (target === undefined) return undefined;
	const landscape = landscapes().find((l) => l.id === target && l.protected);
	if (!landscape) return undefined;
	const tests = testsOfEntries(entries, specs, grep);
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
