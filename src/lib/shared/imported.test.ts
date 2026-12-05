import { describe, expect, it } from 'vitest';
import { planName, specFile } from './imported.js';

describe('files an import names', () => {
	it('names a test by its path under tests', () => {
		expect(specFile('tests/fiori/octane-1001-create-order.spec.ts')).toBe(
			'fiori/octane-1001-create-order.spec.ts'
		);
	});
	it('names a plan by its file in specs', () => {
		expect(planName('specs/octane-1001-create-order.plan.md')).toBe(
			'octane-1001-create-order.plan.md'
		);
	});
	it('leaves a path alone that is not under the folder', () => {
		expect(specFile('fiori/a.spec.ts')).toBe('fiori/a.spec.ts');
		expect(planName('tests/specs/a.plan.md')).toBe('tests/specs/a.plan.md');
	});
});
