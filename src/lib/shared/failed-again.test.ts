import { describe, expect, test } from 'vitest';
import { failedAgain } from './failed-again.js';
import type { RunTest, TestStatus } from './types.js';

const result = (
	title: string,
	status: TestStatus | undefined,
	more: Partial<RunTest> = {}
): RunTest => ({
	testId: title,
	key: `fiori/a.spec.ts::${title}`,
	file: 'fiori/a.spec.ts',
	title,
	line: title.length,
	...(status ? { status } : {}),
	steps: [],
	attachments: [],
	...more
});

describe('failedAgain', () => {
	test('names each failed or timed-out test once, by file and line, in the order of the run', () => {
		expect(
			failedAgain([
				result('passes', 'passed'),
				result('times out', 'timedOut'),
				result('skipped', 'skipped'),
				result('fails', 'failed'),
				result('was stopped', 'interrupted'),
				// The same test in a second project of the config.
				result('fails', 'failed', { testId: 'fails-2' })
			])
		).toEqual(['fiori/a.spec.ts:9', 'fiori/a.spec.ts:5']);
	});

	test('leaves out a failed sign-in and a test that still runs', () => {
		expect(
			failedAgain([
				result('sign in', 'failed', { setup: true, file: '../setup/sign-in.setup.ts' }),
				result('running', 'failed', { running: true })
			])
		).toEqual([]);
	});
});
