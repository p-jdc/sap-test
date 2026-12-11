import { describe, expect, test } from 'vitest';
import { findTest, stepChangeText, stepChanges } from './step-changes.js';
import type { StepWords } from './types.js';

/** A step that reads as its text: a group, whose sentence is its name. */
const step = (text: string): StepWords => ({ kind: 'group', action: 'step', value: text });
const steps = (...names: string[]) => names.map((name) => step(name));
const sentences = (before: StepWords[], after: StepWords[]) =>
	stepChanges(before, after).map((change) => stepChangeText(change));

describe('what a repair did to the steps of a test', () => {
	test('names a changed, a new and a removed step, and leaves the rest out', () => {
		expect(
			sentences(
				steps('Open the cart', 'Click Add', 'Check that Total shows 10', 'Close it'),
				steps('Open the cart', 'Click Add', 'Check that Total shows 12', 'Wait for the list')
			)
		).toEqual([
			'Step 3 now: Check that Total shows 12. It was: Check that Total shows 10',
			'Step 4 now: Wait for the list. It was: Close it'
		]);
		expect(sentences(steps('A', 'B'), steps('A', 'X', 'B'))).toEqual(['New step 2: X']);
		expect(sentences(steps('A', 'B', 'C'), steps('A', 'C'))).toEqual(['Step removed: B']);
		expect(sentences(steps('A'), steps('A'))).toEqual([]);
		expect(sentences([], steps('A', 'B'))).toEqual(['New step 1: A', 'New step 2: B']);
	});

	test('keeps the steps themselves, so that each language writes its own sentence', () => {
		const save: StepWords = {
			kind: 'action',
			action: 'click',
			locator: { kind: 'role', display: "getByRole('button', { name: 'Save' })" }
		};
		const changes = stepChanges([step('A')], [step('A'), save]);
		expect(changes).toEqual([{ change: 'added', n: 2, now: save }]);
		expect(stepChangeText(changes[0]!, 'de')).toBe(
			'Neuer Schritt 2: Klicke auf die Schaltfläche „Save“'
		);
		expect(stepChangeText({ change: 'changed', n: 1, now: step('B'), was: step('A') }, 'de')).toBe(
			'Schritt 1 jetzt: B. Vorher: A'
		);
		expect(stepChangeText({ change: 'removed', was: step('A') }, 'de')).toBe('Schritt entfernt: A');
	});

	test('finds the test by its title, or the only one of a file that was renamed', () => {
		const tests = [{ title: 'adds', steps: [] }];
		expect(findTest(tests, 'adds')).toBe(tests[0]);
		expect(findTest(tests, 'adds a product')).toBe(tests[0]);
		expect(findTest([...tests, { title: 'removes', steps: [] }], 'other')).toBeUndefined();
	});
});
