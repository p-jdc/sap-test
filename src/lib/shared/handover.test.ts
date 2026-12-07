import { describe, expect, it } from 'vitest';
import { plainDuration, problemReport, runTitle, summaryTests } from './handover.js';
import { when } from './format.js';

const startedAt = '2026-12-02T22:32:11.000Z';

describe('runTitle', () => {
	it('is the name a person gave the run', () => {
		expect(runTitle({ name: 'Regression before the December transport', startedAt })).toBe(
			'Regression before the December transport'
		);
	});
	it('says when the run started while it has no name', () => {
		expect(runTitle({ startedAt })).toBe(`Run from ${when(startedAt)}`);
	});
});

const signIn = (status: 'passed' | 'failed' | 'timedOut') => ({
	title: 'sign in to SAP test system',
	setup: true,
	status
});

describe('summaryTests', () => {
	const flow = { title: 'create order', status: 'skipped' as const };

	it('lists the flows and leaves out a sign-in that worked', () => {
		expect(summaryTests([signIn('passed'), flow])).toEqual([flow]);
	});
	it('lists a sign-in that failed or took too long, which is why the flows did not run', () => {
		expect(summaryTests([signIn('failed'), flow])).toHaveLength(2);
		expect(summaryTests([signIn('timedOut'), flow])).toHaveLength(2);
	});
	it('leaves out a sign-out, also one that failed', () => {
		const signOut = {
			title: 'sign out of SAP test system',
			setup: true,
			status: 'failed' as const
		};
		expect(summaryTests([flow, signOut])).toEqual([flow]);
	});
});

describe('plainDuration', () => {
	it('leaves out what took under a second in the plain view', () => {
		expect(plainDuration(170, false)).toBe('');
		expect(plainDuration(170, false, 'under a second')).toBe('under a second');
	});
	it('shows a second and more in the plain view', () => {
		expect(plainDuration(1000, false)).toBe('1.0 s');
		expect(plainDuration(75_000, false)).toBe('1 min 15 s');
	});
	it('shows every duration with technical details', () => {
		expect(plainDuration(170, true)).toBe('170 ms');
	});
	it('says so when there is no duration', () => {
		expect(plainDuration(undefined, false)).toBe('–');
	});
});

describe('problemReport', () => {
	const test = {
		title: 'demo: intentional failure (shows trace)',
		status: 'failed' as const,
		file: '_demo/order-form.spec.ts',
		line: 25,
		error: {
			message:
				'Error: \u001B[2mexpect(\u001B[22mlocator\u001B[2m).toHaveText(\u001B[22mexpected\u001B[2m)\u001B[22m failed\n\nLocator:  getByRole(\'status\')\nExpected: "Sales order 4711 created"\nReceived: "Fill all fields"'
		}
	};

	it('says what a person saw first, then what a developer needs', () => {
		const text = problemReport({
			run: { name: 'Regression', startedAt },
			test,
			why: 'The message should read “Sales order 4711 created”, but it said “Fill all fields”.',
			step: 'Check that the message reads “Sales order 4711 created”',
			system: 'Demo',
			link: 'https://lab.example/runs/20261202-233211-abcd'
		});
		expect(text.split('\n')).toEqual([
			'Problem in the test "demo: intentional failure (shows trace)"',
			'',
			'Result: Failed',
			'What happened: The message should read “Sales order 4711 created”, but it said “Fill all fields”.',
			'Step: Check that the message reads “Sales order 4711 created”',
			'System: Demo',
			`When: ${when(startedAt)}`,
			'Run: Regression',
			'Result page: https://lab.example/runs/20261202-233211-abcd',
			'',
			'For the developer',
			'Test: _demo/order-form.spec.ts:25',
			'Error message:',
			'  Error: expect(locator).toHaveText(expected) failed',
			'  ',
			"  Locator:  getByRole('status')",
			'  Expected: "Sales order 4711 created"',
			'  Received: "Fill all fields"'
		]);
	});

	it('leaves out what is not known and cuts a long error message', () => {
		const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
		const text = problemReport({
			run: { startedAt },
			test: { ...test, error: { message: long } },
			link: 'https://lab.example/runs/x'
		});
		expect(text).not.toContain('What happened');
		expect(text).not.toContain('Step:');
		expect(text).not.toContain('System:');
		expect(text).not.toContain('Run:');
		expect(text).toContain('  line 12\n  …');
		expect(text).not.toContain('line 13');
	});

	it('has no error section for a test without an error message', () => {
		const text = problemReport({
			run: { startedAt },
			test: { ...test, status: 'timedOut', error: undefined },
			link: 'https://lab.example/runs/x'
		});
		expect(text).toContain('Result: Took too long');
		expect(text.endsWith('Test: _demo/order-form.spec.ts:25')).toBe(true);
	});
});
