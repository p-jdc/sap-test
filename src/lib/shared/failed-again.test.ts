import { describe, expect, test } from 'vitest';
import { failedEntries } from './failed-again.js';
import type { RunTest } from './types.js';

const ran = (file: string, line: number, status?: RunTest['status'], setup = false) => ({
	file,
	line,
	status,
	...(setup ? { setup } : {})
});

describe('the tests "Run failed again" starts', () => {
	test('those that failed or timed out, once each, not the skipped, interrupted or passed ones', () => {
		expect(
			failedEntries([
				ran('fiori/a.spec.ts', 3, 'failed'),
				ran('fiori/a.spec.ts', 9, 'passed'),
				ran('fiori/b.spec.ts', 4, 'timedOut'),
				ran('fiori/b.spec.ts', 12, 'skipped'),
				ran('fiori/c.spec.ts', 5, 'interrupted'),
				ran('fiori/c.spec.ts', 8),
				// Two tests of one loop share their line.
				ran('webgui/loop.spec.ts', 7, 'failed'),
				ran('webgui/loop.spec.ts', 7, 'failed')
			])
		).toEqual(['fiori/a.spec.ts:3', 'fiori/b.spec.ts:4', 'webgui/loop.spec.ts:7']);
	});

	test('not a failed sign-in: Playwright runs it again for the tests that need it', () => {
		expect(failedEntries([ran('sign-in.setup.ts', 10, 'failed', true)])).toEqual([]);
	});
});
