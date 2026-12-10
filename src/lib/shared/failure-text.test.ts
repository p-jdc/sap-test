/**
 * The failure sentence is what a person who does not read code gets instead of Playwright's error.
 * The messages below are Playwright 1.63's own, so a release that words them differently fails
 * here instead of silently falling back to "did not finish successfully".
 */
import { expect, test } from 'vitest';

import { describeFailure, failureOf } from './failure-text.js';
import type { FlowStep, RunTest, SpecTest } from './types.js';

const check = (matcher: string, lines: string[], not = '') =>
	[
		`Error: expect(locator).${not}${matcher}(expected) failed`,
		'',
		...lines,
		'Timeout:  300ms',
		'',
		'Call log:',
		`  - Expect "${matcher}" with timeout 300ms`
	].join('\n');

const STATUS = `Locator:  getByRole('status')`;
const SAVE = `Locator:  getByRole('button', { name: 'Save' })`;

test.each<[string, string, string]>([
	[
		'a text',
		check('toHaveText', [
			STATUS,
			'Expected: "Sales order 4711 created"',
			'Received: "Fill all fields"'
		]),
		'Expected the status to say “Sales order 4711 created”, but it said “Fill all fields”.'
	],
	[
		'a part of a text',
		check('toContainText', [
			STATUS,
			'Expected substring: "Created"',
			'Received string:    "Fill all fields"'
		]),
		'Expected the status to contain “Created”, but it said “Fill all fields”.'
	],
	[
		'a pattern',
		check('toHaveText', [
			STATUS,
			String.raw`Expected pattern: /Order \d+/`,
			'Received string:  "Fill all fields"'
		]),
		String.raw`Expected the status to match the pattern /Order \d+/, but it said “Fill all fields”.`
	],
	[
		'a text that must not be there',
		check(
			'toHaveText',
			[STATUS, 'Expected: not "Fill all fields"', 'Received: "Fill all fields"'],
			'not.'
		),
		'Expected the status not to say “Fill all fields”, but it did.'
	],
	[
		'an empty text',
		check('toHaveText', [STATUS, 'Expected: "Done"', 'Received: ""']),
		'Expected the status to say “Done”, but it was empty.'
	],
	[
		'a value',
		check('toHaveValue', [`Locator:  getByLabel('Material')`, 'Expected: "X"', 'Received: "TG11"']),
		'Expected “Material” to have the value “X”, but it had “TG11”.'
	],
	[
		'a quote inside a value',
		check('toHaveText', [STATUS, String.raw`Expected: "say \"hi\""`, 'Received: "no"']),
		'Expected the status to say “say "hi"”, but it said “no”.'
	],
	[
		'something that never appeared',
		check('toBeVisible', [SAVE, 'Expected: visible']).replace(
			'\n\nCall log',
			'\nError: element(s) not found\n\nCall log'
		),
		'The “Save” button did not appear.'
	],
	[
		'a text of something that never appeared',
		check('toHaveText', [STATUS, 'Expected: "x"']).replace(
			'\n\nCall log',
			'\nError: element(s) not found\n\nCall log'
		),
		'The status did not appear, so it could not be checked.'
	],
	[
		'a state',
		check('toBeHidden', [SAVE, 'Expected: hidden', 'Received: visible']),
		'Expected the “Save” button to be not shown, but it was shown.'
	],
	[
		'a tick',
		check('toBeChecked', [
			`Locator:  getByLabel('Agree')`,
			'Expected: checked',
			'Received: unchecked'
		]),
		'Expected “Agree” to be ticked, but it was not ticked.'
	],
	[
		'a greyed-out button',
		check('toBeEnabled', [SAVE, 'Expected: enabled', 'Received: disabled']),
		'Expected the “Save” button to be ready to use, but it was greyed out.'
	],
	[
		'a count',
		check('toHaveCount', [`Locator:  getByRole('listitem')`, 'Expected: 3', 'Received: 1']),
		'Expected the listitem to appear 3 times, but it appeared once.'
	],
	[
		'the address of the page',
		'Error: expect(page).toHaveURL(expected) failed\n\nExpected pattern: /orders/\nReceived string:  "https://sap.example.com/login"\nTimeout: 300ms',
		'The expected page did not open. The address was “https://sap.example.com/login”.'
	],
	[
		'the title of the page',
		'Error: expect(page).toHaveTitle(expected) failed\n\nExpected: "Hello"\nReceived: ""\nTimeout:  300ms',
		'Expected the page title to be “Hello”, but it was empty.'
	],
	[
		'a value the test read',
		'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 3\nReceived: 2',
		'The test expected 3, but got 2.'
	],
	[
		'a click on something that never appeared',
		`TimeoutError: locator.click: Timeout 300ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Save' })\n`,
		'The “Save” button did not appear, so the step could not be done.'
	],
	[
		'a click on a greyed-out button',
		`TimeoutError: locator.click: Timeout 300ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Save' })\n    - locator resolved to <button disabled>Save</button>\n  - attempting click action\n    2 × waiting for element to be visible, enabled and stable\n      - element is not enabled\n`,
		'The “Save” button was greyed out, so the step could not be done.'
	],
	[
		'two of the same',
		`Error: locator.click: Error: strict mode violation: getByRole('listitem') resolved to 2 elements:\n    1) <li>a</li> aka getByText('a', { exact: true })\n\nCall log:\n  - waiting for getByRole('listitem')\n`,
		'The listitem is on the screen 2 times, so the test could not tell which one is meant.'
	],
	[
		'an address that does not exist',
		'Error: page.goto: net::ERR_NAME_NOT_RESOLVED at https://sap.example.com/ui\nCall log:\n  - navigating to "https://sap.example.com/ui", waiting until "load"\n',
		'The page on sap.example.com could not be opened: the address was not found.'
	],
	[
		'a system that does not answer',
		'TimeoutError: page.goto: Timeout 500ms exceeded.\nCall log:\n  - navigating to "https://sap.example.com/ui", waiting until "load"\n',
		'The page on sap.example.com took too long to open.'
	],
	[
		'a click that waited until the time of the test ran out',
		`Error: locator.click: Test timeout of 120000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Save' })\n`,
		'The “Save” button did not appear, so the step could not be done.'
	],
	[
		'a page that did not open before the time of the test ran out',
		'Error: page.goto: Test timeout of 120000ms exceeded.\nCall log:\n  - navigating to "https://sap.example.com/ui", waiting until "load"\n',
		'The page on sap.example.com took too long to open.'
	],
	[
		'a test that ran out of time',
		'Test timeout of 30000ms exceeded.',
		'The test took longer than the 30 seconds it is allowed and was stopped.'
	]
])('%s', (_, message, expected) => {
	expect(describeFailure(message)).toBe(expected);
});

test.each<[string, string | undefined]>([
	['no error', undefined],
	['an error the test threw itself', 'Error: Material TG11 not found'],
	[
		'a difference between two objects',
		'Error: expect(received).toEqual(expected) // deep equality\n\n- Expected  - 1\n+ Received  + 1\n\n  Object {\n-   "a": 2,\n+   "a": 1,\n  }'
	],
	['a broken test', `TypeError: Cannot read properties of undefined (reading 'click')`]
])('%s gets no sentence, so the page keeps its general text', (_, message) => {
	expect(describeFailure(message)).toBeUndefined();
});

test('colour codes in the message do not hide it', () => {
	const esc = String.fromCodePoint(27);
	const message = check('toHaveText', [
		STATUS,
		`Expected: ${esc}[32m"Done"${esc}[39m`,
		`Received: ${esc}[31m"Open"${esc}[39m`
	]);
	expect(describeFailure(message)).toBe('Expected the status to say “Done”, but it said “Open”.');
});

test('a long value is cut', () => {
	const message = check('toHaveText', [STATUS, 'Expected: "x"', `Received: "${'a'.repeat(500)}"`]);
	expect(describeFailure(message)?.length).toBeLessThan(250);
});

function step(partial: Partial<FlowStep> & Pick<FlowStep, 'kind' | 'action' | 'line'>): FlowStep {
	return { id: `s${partial.line}`, endLine: partial.line, code: '', issues: [], ...partial };
}

test('the failed step names the control where the message only has code for it', () => {
	const failed = step({
		kind: 'assert',
		action: 'toHaveText',
		line: 5,
		locator: { kind: 'css', display: `locator('#msg')`, shown: 'the "Message" text' }
	});
	const message = check('toHaveText', [
		`Locator:  locator('#msg')`,
		'Expected: "A"',
		'Received: "B"'
	]);
	expect(describeFailure(message, failed)).toBe(
		'Expected the “Message” text to say “A”, but it said “B”.'
	);
	// Without the step, a selector is not shown as if it were a name.
	expect(describeFailure(message)).toBe('Expected the element to say “A”, but it said “B”.');
});

test('failureOf finds the failed step of a run and says why', () => {
	const steps = [
		step({
			kind: 'action',
			action: 'click',
			line: 4,
			locator: { kind: 'role', display: `getByRole('button', { name: 'Save' })` }
		}),
		step({
			kind: 'assert',
			action: 'toHaveText',
			line: 5,
			value: 'Done',
			locator: { kind: 'role', display: `getByRole('status')` }
		})
	];
	const spec: SpecTest = {
		key: 'a.spec.ts::t',
		file: 'a.spec.ts',
		title: 't',
		titlePath: ['t'],
		line: 3,
		surface: 'demo',
		steps,
		issues: []
	};
	const message = check('toHaveText', [STATUS, 'Expected: "Done"', 'Received: "Open"']);
	const run: RunTest = {
		testId: '1',
		key: spec.key,
		file: spec.file,
		title: 't',
		line: 3,
		status: 'failed',
		error: { message, line: 5, file: 'a.spec.ts' },
		steps: [
			{
				stepId: 'a',
				title: 'click',
				category: 'pw:api',
				line: 4,
				file: 'a.spec.ts',
				startTime: '',
				duration: 5
			},
			{
				stepId: 'b',
				title: 'expect',
				category: 'expect',
				line: 5,
				file: 'a.spec.ts',
				startTime: '',
				duration: 300,
				error: message
			}
		],
		attachments: []
	};
	expect(failureOf(spec, run)).toEqual({
		stepId: 's5',
		step: 'Check that the status says “Done”',
		why: 'Expected the status to say “Done”, but it said “Open”.'
	});
	expect(failureOf(undefined, run)).toEqual({
		why: 'Expected the status to say “Done”, but it said “Open”.'
	});
	expect(failureOf(spec, { ...run, status: 'passed', error: undefined })).toEqual({});
});

const save = step({
	kind: 'action',
	action: 'click',
	line: 4,
	locator: { kind: 'role', display: `getByRole('button', { name: 'Save' })` }
});
const next = step({
	kind: 'action',
	action: 'click',
	line: 5,
	locator: { kind: 'role', display: `getByRole('button', { name: 'Next' })` }
});
const clicks: SpecTest = {
	key: 'b.spec.ts::t',
	file: 'b.spec.ts',
	title: 't',
	titlePath: ['t'],
	line: 3,
	surface: 'demo',
	steps: [save, next],
	issues: []
};
const ran = (line: number, error?: string, duration: number | undefined = 5) => ({
	stepId: `r${line}`,
	title: 'click',
	category: 'pw:api',
	line,
	file: 'b.spec.ts',
	startTime: '',
	duration,
	error
});
const clickRun = (partial: Partial<RunTest>): RunTest => ({
	testId: '1',
	key: clicks.key,
	file: clicks.file,
	title: 't',
	line: 3,
	status: 'failed',
	steps: [],
	attachments: [],
	...partial
});
const waitingFor = (name: string, limit = 'Timeout 300ms') =>
	`TimeoutError: locator.click: ${limit} exceeded.\nCall log:\n  - waiting for getByRole('button', { name: '${name}' })\n`;

test('a step that waited until the test ran out of time still gets its sentence', () => {
	const stepError = waitingFor('Next', 'Test timeout of 120000ms');
	const run = clickRun({
		status: 'timedOut',
		error: { message: 'Test timeout of 120000ms exceeded.' },
		steps: [ran(4), ran(5, stepError)]
	});
	expect(failureOf(clicks, run)).toEqual({
		stepId: 's5',
		step: 'Click the “Next” button',
		why: 'The “Next” button did not appear, so the step could not be done.'
	});
});

test('an error nothing ties to a step names no step, and the control as the message has it', () => {
	// Thrown after both steps passed, from a hook: the overlay marks the last step it saw.
	const run = clickRun({ error: { message: waitingFor('Post') }, steps: [ran(4), ran(5)] });
	expect(failureOf(clicks, run)).toEqual({
		stepId: undefined,
		step: undefined,
		why: 'The “Post” button did not appear, so the step could not be done.'
	});
});

test('a live run whose steps have not arrived names no step', () => {
	const run = clickRun({
		status: 'timedOut',
		error: { message: 'Test timeout of 30000ms exceeded.' },
		stepsOmitted: true
	});
	expect(failureOf(clicks, run)).toEqual({
		stepId: undefined,
		step: undefined,
		why: 'The test took longer than the 30 seconds it is allowed and was stopped.'
	});
});

test('a run of an older version of the test file does not borrow the step now on that line', () => {
	// The run failed on line 5 when that line held a check; today it holds the click on Next.
	const message = check('toHaveText', [STATUS, 'Expected: "Done"', 'Received: "Open"']);
	const run = clickRun({
		error: { message, line: 5, file: 'b.spec.ts' },
		steps: [ran(4), ran(5, message)]
	});
	expect(failureOf(clicks, run)).toEqual({
		stepId: undefined,
		step: undefined,
		why: 'Expected the status to say “Done”, but it said “Open”.'
	});
	// The same kind of step on that line, but another control.
	const other = waitingFor('Post');
	expect(
		failureOf(clicks, clickRun({ error: { message: other, line: 5, file: 'b.spec.ts' } })).why
	).toBe('The “Post” button did not appear, so the step could not be done.');
});

test('says why in German', () => {
	const said = check('toHaveText', [STATUS, 'Expected: "Done"', 'Received: "Open"']);
	expect(describeFailure(said, undefined, 'de')).toBe(
		'Die Statusanzeige sollte „Done“ anzeigen, aber angezeigt wurde „Open“.'
	);
	const hidden = check('toBeVisible', [SAVE, 'Expected: visible', 'Received: hidden']);
	expect(describeFailure(hidden, undefined, 'de')).toBe(
		'Die Schaltfläche „Save“ sollte sichtbar sein, war aber nicht sichtbar.'
	);
	expect(describeFailure('Test timeout of 30000ms exceeded.', undefined, 'de')).toBe(
		'Der Test dauerte länger als die erlaubten 30 Sekunden und wurde gestoppt.'
	);
});
