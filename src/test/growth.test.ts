import { expect, test } from 'vitest';
import { growth, LINEAR } from './growth.js';

const numbers = (size: number) => Array.from({ length: size }, (_, i) => i % 7);

test('work done once per item counts as linear', { timeout: 20_000 }, () => {
	const ratio = growth(50_000, numbers, (list) => {
		let sum = 0;
		for (const n of list) sum += n;
		return sum;
	});
	expect(ratio).toBeLessThan(LINEAR);
});

test('work done for every pair of items does not', { timeout: 20_000 }, () => {
	const ratio = growth(2000, numbers, (list) => {
		let sum = 0;
		for (const a of list) for (const b of list) sum += a ^ b;
		return sum;
	});
	expect(ratio).toBeGreaterThan(LINEAR);
});

test('fast work is repeated until it can be measured', { timeout: 20_000 }, () => {
	const ratio = growth(10, numbers, (list) => list.length);
	expect(Number.isFinite(ratio)).toBe(true);
	expect(ratio).toBeGreaterThan(0);
});
