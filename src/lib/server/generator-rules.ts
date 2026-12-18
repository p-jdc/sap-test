import { existsSync, readFileSync, statSync } from 'node:fs';
import nodePath from 'node:path';
import { toolDecision, type ToolDecision, type ToolInput } from './healer-rules.js';
import { toPosix, within } from './paths.js';
import {
	MCP,
	sessionDecision,
	SIGNED_IN_SEED,
	TESTS_DIR,
	text,
	type PlannerLimits
} from './planner-rules.js';

/** The most test files one generator session writes. */
export const MAX_TESTS = 20;
/** The longest a test file may be, in characters: more is not a test a person reads. */
const MAX_CODE = 60_000;

/** How often one generator session runs one of its tests: the first run and two repairs. */
export const MAX_RUNS = 3;

const FOLDER = /^[a-z0-9][a-z0-9-]{0,60}$/;
const TEST_NAME = /^[a-z0-9][a-z0-9-]{0,100}\.spec\.ts$/;

/** What one generator session may do, beyond the rules every agent of the app has. */
export type GeneratorLimits = PlannerLimits & {
	/** The test files this session wrote before, which it may write again. */
	ownTests: readonly string[];
	/** Every file a write was allowed for, written or not: what the limit counts. */
	asked?: readonly string[];
	/**
	 * The system a test file would start signed in to (file relative to sap-tests/tests), and the
	 * folders that fit this session: a test must start as the session it was written in did.
	 */
	systemOf?: (test: string) => string | undefined;
	folders?: readonly string[];
	/**
	 * How often each test of this session has run in it, by file. Set only where the session works
	 * inside the run boundary (run-boundary.ts): elsewhere the generator runs no test.
	 */
	runs?: Readonly<Record<string, number>>;
};

export type GeneratorDecision =
	| ToolDecision
	| { allow: true; test: string }
	| { allow: true; runs: string };

/** Where a test may import from, from the repository root: code a person has read. */
const IMPORT_FROM = [
	'sap-tests/sap-plugin',
	'sap-tests/helpers',
	'sap-tests/blocks',
	'sap-tests/test-data'
];
// The clause before `from` stops where the next match could start (import or export and a space),
// so no text is scanned twice; an import or export word inside the clause does not end it.
const IMPORTS =
	// oxlint-disable-next-line secure-coding/no-redos-vulnerable-regex -- linear: the clause stops where the next match could start
	/\b(?:import|export)\s+(?:(?:(?!\b(?:import|export)\s)[^'";])*?\bfrom\s+)?['"]([^'"]+)['"]/g;
/** What a test of the generator does not need, and what would take it out of its limits. */
const NOT_IN_A_TEST: readonly (readonly [RegExp, string])[] = [
	[/\brequire\s*\(/, '`require(...)`'],
	[/\bimport\s*\(/, 'a dynamic `import(...)`'],
	[/\bprocess\s*[.[]/, '`process`'],
	[/\bglobalThis\b/, '`globalThis`'],
	[/\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/, 'code built from a text'],
	[/\btest\s*\.\s*(?:setTimeout|slow)\b|\.configure\s*\(/, 'a longer time limit for the test'],
	// A run of such a test passes without its checks having held.
	[
		/\b(?:test|describe)\s*\.\s*(?:fail|fixme|skip|only)\b/,
		'`test.fail`, `test.fixme`, `test.skip` or `.only`, which let a test pass without its checks'
	]
];

/**
 * Why the generator may not run this test of its own, or undefined. A filter, not the limit: the
 * run boundary holds whatever a test does. This keeps out what a test of a plan has no use for:
 * code from anywhere but the SAP plugin, the helpers, the blocks and the test data, Node's own modules, the
 * process and its environment, and a time limit other than the project's.
 */
export function unfitToRun(code: string, rel: string): string | undefined {
	const folder = nodePath.posix.dirname(rel);
	for (const [, from = ''] of code.matchAll(IMPORTS)) {
		const target = from.startsWith('.') ? nodePath.posix.join(folder, from) : null;
		if (!target || !IMPORT_FROM.some((dir) => target === dir || target.startsWith(`${dir}/`)))
			return `it imports from '${from.slice(0, 80)}'; a test imports only from the SAP plugin, sap-tests/helpers, sap-tests/blocks and sap-tests/test-data`;
	}
	const found = NOT_IN_A_TEST.find(([pattern]) => pattern.test(code));
	return found ? `it uses ${found[1]}` : undefined;
}

/**
 * How a run of one test ended, from what `test_run` answered: passed only when a test passed and
 * none failed, was flaky, was skipped, was interrupted or did not run.
 */
export function runOutcome(response: unknown): 'passed' | 'failed' {
	const output = JSON.stringify(response ?? null);
	const passed = Number(/\b(\d+) passed\b/.exec(output)?.[1] ?? 0);
	return passed > 0 && !/\b\d+ (?:failed|flaky|skipped|interrupted|did not run)\b/.test(output)
		? 'passed'
		: 'failed';
}

/** The code without its comments (`//` after a colon is an address, and stays). */
const uncommented = (code: string) =>
	code.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/(^|[^:])\/\/.*$/gm, '$1');

/** How many assertions a test's code holds, not counting those in comments. */
export const assertions = (code: string) =>
	uncommented(code).match(/\bexpect\s*(?:\.\s*\w+\s*)*\(/g)?.length ?? 0;

const strings = (value: unknown): string[] | null =>
	Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null;

/**
 * The test of the session that a call of `test_run` names, from the repository root, or undefined.
 * Playwright reads a location as a pattern that may match anywhere in a path, so only the file's
 * own name counts, letter for letter: from the repository root, from sap-tests, or absolute, with
 * or without a line. A name of testFile holds nothing a pattern reads as more than itself, but
 * for the dot.
 */
export function runTarget(
	input: ToolInput,
	root: string,
	ownTests: readonly string[]
): string | undefined {
	const locations = strings(input.locations) ?? [];
	const [location = ''] = locations;
	if (locations.length !== 1) return undefined;
	const [, file = location] = /^(.*?):\d+(?::\d+)?$/.exec(location) ?? [];
	return ownTests.find((rel) =>
		[rel, rel.slice('sap-tests/'.length), nodePath.join(root, rel)].includes(file)
	);
}

/** Whether one of the generator's own tests may run now (`limits.runs` is set). */
function runDecision(
	input: ToolInput,
	root: string,
	limits: GeneratorLimits,
	runs: Readonly<Record<string, number>>
): GeneratorDecision {
	const projects = strings(input.projects) ?? [];
	const rel = runTarget(input, root, limits.ownTests);
	if (!rel || !testFile(root, rel) || !existsSync(nodePath.join(root, rel)))
		return {
			allow: false,
			reason: `Run one test you wrote in this session at a time: give test_run its file as the only location, written exactly like this (${limits.ownTests.join(', ') || 'you have written none yet'}) and projects ["${limits.seed.project}"].`
		};
	if (projects.length !== 1 || projects[0] !== limits.seed.project)
		return {
			allow: false,
			reason: `Run the test in the project of this session: projects ["${limits.seed.project}"].`
		};
	if ((runs[rel] ?? 0) >= MAX_RUNS)
		return {
			allow: false,
			reason: `${rel} has run ${MAX_RUNS} times, the most a test runs in one session. Leave it as it is and say in your report how its last run ended.`
		};
	const unfit = unfitToRun(readFileSync(nodePath.join(root, rel), 'utf8'), rel);
	if (unfit)
		return {
			allow: false,
			reason: `${rel} is not run here: ${unfit}. Write it without that, or leave it and say in your report that it has not been run.`
		};
	return { allow: true, runs: rel };
}

/**
 * Where a generator may write a test, from the repository root: a `.spec.ts` in a folder of
 * sap-tests/tests that exists and is an application's (`fiori`, `webgui`, `ariba`, ..., at most
 * two levels deep), not one whose name starts with `_`: those hold the seeds, the reference test
 * and the tests of the plugin itself. Null for any other path.
 */
export function testFile(root: string, name?: string): string | null {
	const file = name ? within(root, name) : null;
	if (!file) return null;
	const rel = toPosix(nodePath.relative(root, file));
	if (!rel.startsWith(`${TESTS_DIR}/`)) return null;
	const parts = rel.slice(TESTS_DIR.length + 1).split('/');
	const base = parts.pop() ?? '';
	if (parts.length === 0 || parts.length > 2 || !TEST_NAME.test(base)) return null;
	if (!parts.every((part) => FOLDER.test(part))) return null;
	// The application's folder decides the project a test runs in: a new one would be in none.
	const top = nodePath.join(root, TESTS_DIR, parts[0] ?? '');
	if (!existsSync(top) || !statSync(top).isDirectory()) return null;
	return rel;
}

/**
 * Whether the generator may make this tool call. On top of the rules of healer-rules.ts (only the
 * tools its agent file lists, no `browser_run_code_unsafe`, no file given to a browser tool, reads
 * only inside the test code) and those it shares with the planner (the seed of its session, its
 * hosts, no upload): it writes only new test files (testFile), and it runs only tests of its own,
 * only inside the run boundary (`limits.runs`), each at most MAX_RUNS times and never with fewer
 * assertions than it ran with before. Without the boundary it runs no test, because what it wrote
 * has not been read. `test` is the file a write is about to create and `runs` the test a run is
 * about to start, both from the repository root.
 */
export function generatorDecision(
	tool: string,
	input: ToolInput,
	root: string,
	allowed: ReadonlySet<string>,
	limits: GeneratorLimits
): GeneratorDecision {
	const general = toolDecision(tool, input, root, allowed, limits.outputDir);
	if (!general.allow) return general;
	const shared = sessionDecision(tool, input, root, limits, 'generator_setup_page');
	if (shared) return shared;
	switch (tool) {
		case `${MCP}test_run`:
			return limits.runs
				? runDecision(input, root, limits, limits.runs)
				: {
						allow: false,
						reason:
							'In this app a test you wrote runs only after a person has read it. Do not run it: say in your report that the tests have not been run.'
					};
		case `${MCP}generator_write_test`: {
			const rel = testFile(root, text(input, 'fileName'));
			if (!rel)
				return {
					allow: false,
					reason: `Write the test as ${TESTS_DIR}/<application folder>/<scenario>.spec.ts: an existing folder such as fiori, webgui or ariba (none that starts with "_"), lower-case letters, digits and hyphens.`
				};
			// The folder decides the project a test runs in, and with it the sign-in: a test of a
			// session without sign-in must not land behind one, nor the other way round.
			const signedIn = limits.seed.file === SIGNED_IN_SEED ? limits.seed.project : undefined;
			if (limits.systemOf && limits.systemOf(rel.slice(TESTS_DIR.length + 1)) !== signedIn)
				return {
					allow: false,
					reason: signedIn
						? `This session is signed in to "${signedIn}": write the test into one of its folders under ${TESTS_DIR} (${(limits.folders ?? []).join(', ')}), where tests start with that sign-in.`
						: `This session has no sign-in: write the test into a folder under ${TESTS_DIR} whose tests start without one (${(limits.folders ?? []).join(', ') || 'none is set up in sap-tests/systems.json'}).`
				};
			const own = limits.ownTests.includes(rel);
			// A test that is already there is a person's, or another session's.
			if (existsSync(nodePath.join(root, rel)) && !own)
				return { allow: false, reason: `${rel} exists already; choose another file name.` };
			const asked = new Set([...limits.ownTests, ...(limits.asked ?? [])]);
			if (!asked.has(rel) && asked.size >= MAX_TESTS)
				return {
					allow: false,
					reason: `This session has written ${MAX_TESTS} test files, the most it may. Finish with your report.`
				};
			const code = text(input, 'code') ?? '';
			if (!code.trim() || code.length > MAX_CODE)
				return {
					allow: false,
					reason: `Give the whole test as code, at most ${MAX_CODE} characters.`
				};
			// A test that has run is repaired, not emptied: the same assertions, or more.
			if (own && (limits.runs?.[rel] ?? 0) > 0 && existsSync(nodePath.join(root, rel))) {
				const before = assertions(readFileSync(nodePath.join(root, rel), 'utf8'));
				const now = assertions(code);
				if (now < before)
					return {
						allow: false,
						reason: `${rel} had ${before} assertions when it ran and this version has ${now}. Do not remove an assertion to make the test pass: keep every one, or leave the test failing and give the error in your report.`
					};
			}
			return { allow: true, test: rel };
		}
		default:
			return general;
	}
}
