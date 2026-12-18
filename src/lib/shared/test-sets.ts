// Saved test sets (#317): a name, and the rules that pick its tests. They are kept in the test
// project (sap-tests/test-sets.json), so they are reviewed and versioned with the tests. A rule
// that names tests by tag, name or process picks them up as they are added; one that names a test
// keeps it by its key (file and title), so it still finds it when lines move.
import { isInternal } from './internal.js';
import type { SpecFile, SpecTest } from './types.js';

/** One rule of a set. A set takes the tests any of its include rules match, less the excluded. */
export type SetRule =
	| { test: string }
	| { file: string }
	| { folder: string }
	| { tag: string }
	| { process: string; step?: string }
	| { name: string };

export type RuleKind = 'test' | 'file' | 'folder' | 'tag' | 'process' | 'name';

export const RULE_KINDS: readonly RuleKind[] = ['test', 'file', 'folder', 'tag', 'process', 'name'];

export interface TestSet {
	/** Lower case letters, digits and dashes; the set's address, kept when it is renamed. */
	id: string;
	name: string;
	description?: string;
	include: SetRule[];
	exclude?: SetRule[];
}

/** How a set is named in a run: kept with the run, so a set renamed or deleted later still reads. */
export interface RunTestSet {
	id: string;
	name: string;
}

export const SET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function ruleKind(rule: SetRule): RuleKind {
	if ('test' in rule) return 'test';
	if ('file' in rule) return 'file';
	if ('folder' in rule) return 'folder';
	if ('tag' in rule) return 'tag';
	if ('process' in rule) return 'process';
	return 'name';
}

/** The text a rule holds: the test's key, the path, the tag, the process model or the name text. */
export function ruleValue(rule: SetRule): string {
	if ('test' in rule) return rule.test;
	if ('file' in rule) return rule.file;
	if ('folder' in rule) return rule.folder;
	if ('tag' in rule) return rule.tag;
	if ('process' in rule) return rule.process;
	return rule.name;
}

/** A rule of a kind with its text; a process rule takes its step apart. */
export function makeRule(kind: RuleKind, value: string, step?: string): SetRule {
	if (kind === 'test') return { test: value };
	if (kind === 'file') return { file: value };
	if (kind === 'folder') return { folder: value.replace(/\/+$/, '') };
	if (kind === 'tag') return { tag: value.startsWith('@') ? value : `@${value}` };
	if (kind === 'process') return step ? { process: value, step } : { process: value };
	return { name: value };
}

/**
 * Whether a rule names a test. To take tests in, tags, names and processes pick from the business
 * tests only: the tests of the project's own tools (folders starting with "_", except the demo)
 * come into a set only by naming them, their file or their folder. To leave tests out, every rule
 * applies to every test.
 */
function ruleMatches(rule: SetRule, test: SpecTest, taking: boolean): boolean {
	if ('test' in rule) return test.key === rule.test;
	if ('file' in rule) return test.file === rule.file;
	if ('folder' in rule) return test.file.startsWith(`${rule.folder}/`);
	if (taking && isInternal(test.file)) return false;
	if ('tag' in rule) return test.tags?.includes(rule.tag) ?? false;
	if ('process' in rule)
		return (test.covers ?? []).some(
			(link) => link.model === rule.process && (rule.step === undefined || link.step === rule.step)
		);
	const needle = rule.name.trim().toLowerCase();
	return (
		needle !== '' &&
		(test.title.toLowerCase().includes(needle) || test.file.toLowerCase().includes(needle))
	);
}

export interface SetSelection {
	/** The tests of the set, in the order of the files and of the tests in them. */
	tests: SpecTest[];
	/**
	 * What a run of them is given: a file whose tests are all in the set as the file, the others
	 * each once as `file:line`.
	 */
	entries: string[];
	/** Include rules that match no test: a test renamed or deleted, a tag no test has any more. */
	unmatched: SetRule[];
}

/** The tests a set picks from the specs as they are now. */
export function selectTests(
	set: Pick<TestSet, 'include' | 'exclude'>,
	specs: readonly SpecFile[]
): SetSelection {
	const all = specs.flatMap((f) => f.tests);
	const exclude = set.exclude ?? [];
	const tests = all.filter(
		(t) =>
			set.include.some((r) => ruleMatches(r, t, true)) &&
			!exclude.some((r) => ruleMatches(r, t, false))
	);
	const chosen = new Set(tests);
	const entries = specs.flatMap((f) => {
		const inSet = f.tests.filter((t) => chosen.has(t));
		if (inSet.length === 0) return [];
		if (inSet.length === f.tests.length) return [f.file];
		return [...new Set(inSet.map((t) => `${f.file}:${t.line}`))];
	});
	const unmatched = set.include.filter((r) => !all.some((t) => ruleMatches(r, t, true)));
	return { tests, entries, unmatched };
}

/** An id for a new set from its name: "O2C regression" → "o2c-regression". */
export function setIdFrom(name: string, taken: readonly string[] = []): string {
	const base =
		name
			.normalize('NFKD')
			.replaceAll(/\p{M}/gu, '')
			.replaceAll('ß', 'ss')
			.toLowerCase()
			.replaceAll(/[^a-z0-9]+/g, '-')
			.replaceAll(/^-+|-+$/g, '')
			.slice(0, 56)
			.replace(/-+$/, '') || 'set';
	if (!taken.includes(base)) return base;
	for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/** The tags, folders and files of the specs, for the choices of a rule. */
export function ruleChoices(specs: readonly SpecFile[]): {
	tags: string[];
	folders: string[];
	files: string[];
} {
	const tags = new Set<string>();
	const folders = new Set<string>();
	for (const f of specs) {
		for (const t of f.tests) for (const tag of t.tags ?? []) tags.add(tag);
		const parts = f.file.split('/').slice(0, -1);
		for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join('/'));
	}
	return {
		tags: [...tags].toSorted(),
		folders: [...folders].toSorted(),
		files: specs.map((f) => f.file).toSorted()
	};
}
