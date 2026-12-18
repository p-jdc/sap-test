import { expect, test } from 'vitest';
import { slug } from './slug.js';

test('a slug is plain ASCII and not too long', () => {
	expect(slug('Bestellung ändern – Größe')).toBe('bestellung-andern-grosse');
	expect(slug('***')).toBe('test');
	expect(slug('a'.repeat(80))).toHaveLength(60);
});
