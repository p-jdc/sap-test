import { existsSync, statSync } from 'node:fs';
import nodePath from 'node:path';
import { toolDecision, type ToolDecision, type ToolInput } from './healer-rules.js';
import { toPosix, within } from './paths.js';
import { MCP, sessionDecision, TESTS_DIR, text, type PlannerLimits } from './planner-rules.js';

/** The most test files one generator session writes. */
export const MAX_TESTS = 20;
/** The longest a test file may be, in characters: more is not a test a person reads. */
const MAX_CODE = 60_000;

const FOLDER = /^[a-z0-9][a-z0-9-]{0,60}$/;
const TEST_NAME = /^[a-z0-9][a-z0-9-]{0,100}\.spec\.ts$/;

/** What one generator session may do, beyond the rules every agent of the app has. */
export type GeneratorLimits = PlannerLimits & {
	/** The test files this session wrote before, which it may write again. */
	ownTests: readonly string[];
};

export type GeneratorDecision = ToolDecision | { allow: true; test: string };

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
 * hosts, no upload): it runs no test, because what it wrote has not been read, and it writes only
 * new test files (testFile). `test` is the file a write is about to create, from the repository
 * root.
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
			return {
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
			const own = limits.ownTests.includes(rel);
			// A test that is already there is a person's, or another session's.
			if (existsSync(nodePath.join(root, rel)) && !own)
				return { allow: false, reason: `${rel} exists already; choose another file name.` };
			if (!own && limits.ownTests.length >= MAX_TESTS)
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
			return { allow: true, test: rel };
		}
		default:
			return general;
	}
}
