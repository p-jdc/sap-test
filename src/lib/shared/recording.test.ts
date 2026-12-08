import { expect, test } from 'vitest';
import { nextName } from './recording.js';

test('the next name for recording a test again counts up', () => {
	expect(nextName('create order')).toBe('create order 2');
	expect(nextName(' Create order 2 ')).toBe('Create order 3');
	expect(nextName('ME21N')).toBe('ME21N 2');
	expect(nextName('')).toBe('');
});
