import { didFail } from './handover.js';
import type { RunTest } from './types.js';

/**
 * The tests of a run that "Run the failed tests again" starts (GitHub issue #318): those that
 * failed or timed out, each once as `file:line` like "Run this test again". A sign-in is no test
 * of its own: it runs again with the tests that need it. Skipped and interrupted tests did not
 * fail, and a test still running has no result yet.
 */
export function failedAgain(tests: readonly RunTest[]): string[] {
	const files = new Set<string>();
	for (const t of tests) {
		if (t.setup || t.running) continue;
		if (didFail(t)) files.add(`${t.file}:${t.line}`);
	}
	return [...files];
}
