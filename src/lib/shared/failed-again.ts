// "Run failed again": a new run of the tests of a run that failed, after the data or the system
// was fixed. The new run notes the run it repeats (RunMeta.repeats), and that run lists it.
import { didFail } from './handover.js';
import type { RunTest } from './types.js';

/** The most files or tests one start of a run names (startTestRun). */
export const MAX_RUN_FILES = 200;

/**
 * What a run of the failures of these tests starts: `file:line` of each test that failed or timed
 * out (didFail; not one that was skipped or interrupted), once each. A sign-in from sap-tests/setup
 * is not among them: Playwright runs it again by itself for the tests that need it. Tests from one
 * loop share their line, so all of them run.
 */
export function failedEntries(
	tests: readonly Pick<RunTest, 'file' | 'line' | 'status' | 'setup'>[]
): string[] {
	const failed = tests.filter((t) => !t.setup && didFail(t));
	return [...new Set(failed.map((t) => `${t.file}:${t.line}`))];
}
