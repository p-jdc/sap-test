import { expect, test } from 'vitest';
import { nextName, slugOf } from './recording.js';

test('the next name for recording a test again counts up', () => {
	expect(nextName('create order')).toBe('create order 2');
	expect(nextName(' Create order 2 ')).toBe('Create order 3');
	expect(nextName('ME21N')).toBe('ME21N 2');
	expect(nextName('')).toBe('');
});

test('a number that belongs to the name is no counter', () => {
	expect(nextName('Create PO 4500000123')).toBe('Create PO 4500000123 2');
	expect(nextName('Close period 2026')).toBe('Close period 2026 2');
});

test('the next name skips the names of tests that exist', () => {
	const files = new Set(['create-order-2', 'create-order-3']);
	expect(nextName('Create order', (slug) => files.has(slug))).toBe('Create order 4');
	expect(nextName('create order 2', (slug) => files.has(slug))).toBe('create order 4');
	expect(slugOf(' Create Order! ')).toBe('create-order');
});
