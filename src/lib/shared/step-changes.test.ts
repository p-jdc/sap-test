import { describe, expect, test } from 'vitest';
import { findTest, stepChanges } from './step-changes.js';

describe('what a repair did to the steps of a test', () => {
	test('names a changed, a new and a removed step, and leaves the rest out', () => {
		expect(
			stepChanges(
				['Open the cart', 'Click Add', 'Check that Total shows 10', 'Close it'],
				['Open the cart', 'Click Add', 'Check that Total shows 12', 'Wait for the list']
			)
		).toEqual([
			'Step 3 now: Check that Total shows 12. It was: Check that Total shows 10',
			'Step 4 now: Wait for the list. It was: Close it'
		]);
		expect(stepChanges(['A', 'B'], ['A', 'X', 'B'])).toEqual(['New step 2: X']);
		expect(stepChanges(['A', 'B', 'C'], ['A', 'C'])).toEqual(['Step removed: B']);
		expect(stepChanges(['A'], ['A'])).toEqual([]);
		expect(stepChanges([], ['A', 'B'])).toEqual(['New step 1: A', 'New step 2: B']);
	});

	test('finds the test by its title, or the only one of a file that was renamed', () => {
		const tests = [{ title: 'adds', steps: [] }];
		expect(findTest(tests, 'adds')).toBe(tests[0]);
		expect(findTest(tests, 'adds a product')).toBe(tests[0]);
		expect(findTest([...tests, { title: 'removes', steps: [] }], 'other')).toBeUndefined();
	});
});
