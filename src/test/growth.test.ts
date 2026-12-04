import { expect, test } from 'vitest';
import { growth, LINEAR } from './growth.js';

const numbers = (size: number) => Array.from({ length: size }, (_, i) => i % 7);
const sum = (list: number[]) => {
	let total = 0;
	for (const n of list) total += n;
	return total;
};

test('work done once per item counts as linear', { timeout: 60_000 }, () => {
	expect(growth(50_000, numbers, sum)).toBeLessThan(LINEAR);
});

test('work done for every pair of items does not', { timeout: 60_000 }, () => {
	const ratio = growth(500, numbers, (list) => {
		let total = 0;
		for (const a of list) for (const b of list) total += a ^ b;
		return total;
	});
	expect(ratio).toBeGreaterThan(LINEAR);
});

test('fast work is repeated until it can be measured', { timeout: 60_000 }, () => {
	// One run takes well under a microsecond per item: only many runs together give a time.
	const ratio = growth(200, numbers, sum);
	expect(ratio).toBeGreaterThan(2);
	expect(ratio).toBeLessThan(8);
});

test('work too fast to measure is an error, not a ratio', () => {
	expect(() => growth(10, numbers, sum, { maxRepeats: 1 })).toThrow(/too small to measure/);
});
