import { describe, expect, test } from 'vitest';
import { QUALITY_LEVELS, qualityHint, qualityLead, qualitySummary } from './quality.js';

describe('the quality check in words', () => {
	test('every level says whether to ignore it or to pass it on', () => {
		expect(QUALITY_LEVELS.map((l) => l.level)).toEqual(['error', 'warning', 'info']);
		expect(qualityHint('error')).toContain('Pass it on');
		expect(qualityHint('warning')).toContain('You can run it');
		expect(qualityHint('info')).toContain('You can ignore it');
		expect(qualityLead('info')).toContain('you can ignore it');
	});

	test('counts a test’s findings, the most serious first', () => {
		const issues = [{ severity: 'info' }, { severity: 'error' }, { severity: 'info' }] as const;
		expect(qualitySummary([...issues])).toEqual({
			counts: '1 problem, 2 tips',
			worst: 'error',
			what: qualityHint('error')
		});
		expect(qualitySummary([{ severity: 'warning' }])?.counts).toBe('1 warning');
		expect(qualitySummary([])).toBeUndefined();
	});
});
