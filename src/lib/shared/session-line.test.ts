import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
	maskedLine,
	sessionInLanguage,
	sessionLinesSchema,
	sessionLineText,
	sessionProblemOptional,
	sessionProblemText,
	toolCallText,
	type SessionLine
} from './session-line.js';

describe('a session line', () => {
	test('reads in English as before, and in German', () => {
		const lines: SessionLine[] = [
			{ kind: 'tool', does: 'clicks', subject: 'Save' },
			{ kind: 'tool', does: 'reads', subject: 'sap-tests/tests/a.spec.ts' },
			{ kind: 'notAllowed', does: 'changes', subject: 'x.ts', reason: 'Change only test files.' },
			{ kind: 'reaches', hosts: [] },
			{ kind: 'testRan', file: 'a.spec.ts', outcome: 'passed' },
			{ kind: 'locatorChecked', locator: 'getByRoleUI5(…)', matches: 1, visible: 1 },
			{ kind: 'canFail', file: 'a.spec.ts', line: 9 }
		];
		expect(lines.map((line) => sessionLineText(line))).toEqual([
			'Clicks “Save”',
			'Reads sap-tests/tests/a.spec.ts',
			'Not allowed: Changes x.ts (Change only test files.)',
			"The test's browser reaches no host: the test names no address and starts signed in to no system.",
			'  a.spec.ts: passed',
			'  getByRoleUI5(…): 1 match, 1 visible',
			'  a.spec.ts: fails when the expected value in line 9 is changed'
		]);
		expect(lines.map((line) => sessionLineText(line, 'de'))).toEqual([
			'Klickt auf „Save“',
			'Liest sap-tests/tests/a.spec.ts',
			// The reason is what the assistant was told: it stays English.
			'Nicht erlaubt: Ändert x.ts (Change only test files.)',
			'Der Browser des Tests erreicht keinen Host: Der Test nennt keine Adresse und startet bei keinem System angemeldet.',
			'  a.spec.ts: bestanden',
			'  getByRoleUI5(…): 1 Treffer, 1 sichtbar',
			'  a.spec.ts: schlägt fehl, wenn der erwartete Wert in Zeile 9 geändert wird'
		]);
	});

	test('is masked in what it names, not in what it is', async () => {
		const { redactor } = await import('../server/redact.js');
		const mask = redactor(['test', 'Test', 'pass']);
		expect(
			maskedLine({ kind: 'testRan', file: 'sap-tests/tests/a.spec.ts', outcome: 'passed' }, mask)
		).toEqual({ kind: 'testRan', file: 'sap-***s/***s/a.spec.ts', outcome: 'passed' });
		expect(maskedLine({ kind: 'tool', does: 'runsTest', subject: 'Test it' }, mask)).toEqual({
			kind: 'tool',
			does: 'runsTest',
			subject: '*** it'
		});
	});

	test('names a tool without words of its own by its name', () => {
		expect(toolCallText({ does: 'other', subject: 'browser_tabs' }, 'de')).toBe('browser_tabs');
	});

	test('why a session ended, in either language', () => {
		expect(sessionProblemText({ kind: 'appStopped' }, 'planner')).toBe('The app stopped.');
		expect(sessionProblemText({ kind: 'stoppedWithError' }, 'generator', 'de')).toBe(
			'Der Generator hat mit einem Fehler aufgehört.'
		);
		expect(sessionProblemText({ kind: 'budget', usd: 1.5, setting: 'X' }, 'healer', 'de')).toBe(
			'Beim Budget von 1,5 $ angehalten (X).'
		);
	});
});

describe('a saved session', () => {
	const schema = z.object({ lines: sessionLinesSchema, problem: sessionProblemOptional });

	test('without lines or a problem, from before they were kept, reads as it is', () => {
		expect(schema.parse({})).toEqual({});
	});

	test('with a line of a kind this version does not know has no lines, and keeps its English', () => {
		const read = schema.parse({
			lines: [{ kind: 'tool', does: 'reads', subject: 'a' }, { kind: 'flies' }],
			problem: { kind: 'unknown' }
		});
		expect(read.lines).toBeUndefined();
		expect(read.problem).toBeUndefined();
	});

	test('is worded in the language of the reader, without the data it was worded from', () => {
		const state = {
			activity: ['Opens the browser', 'Looks at the page'],
			lines: [
				{ kind: 'tool', does: 'opensBrowser' },
				{ kind: 'tool', does: 'looksAtPage' }
			] satisfies SessionLine[],
			error: 'The app stopped.',
			problem: { kind: 'appStopped' as const },
			status: 'stopped'
		};
		expect(sessionInLanguage(state, 'planner', 'de')).toEqual({
			activity: ['Öffnet den Browser', 'Sieht sich die Seite an'],
			error: 'Die App wurde beendet.',
			status: 'stopped'
		});
	});

	test('whose lines do not match its English ones shows the English', () => {
		const state = {
			activity: ['Opens the browser', 'Looks at the page'],
			lines: [{ kind: 'tool', does: 'looksAtPage' }] satisfies SessionLine[],
			error: 'The model said no.'
		};
		expect(sessionInLanguage(state, 'healer', 'de')).toEqual({
			activity: ['Opens the browser', 'Looks at the page'],
			error: 'The model said no.'
		});
	});
});
