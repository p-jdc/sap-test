import { describe, expect, test } from 'vitest';
import { issueText } from './finding.js';

describe('issueText', () => {
	test('words a known rule in the reader’s language', () => {
		const issue = { rule: 'has-assertion', message: 'Test has no assertion.' };
		expect(issueText(issue, 'en')).toBe('Test has no assertion.');
		expect(issueText(issue, 'de')).not.toBe('Test has no assertion.');
	});

	test('names the kind of selector', () => {
		const issue = { rule: 'no-css-xpath', message: '…', selector: 'xpath' };
		expect(issueText(issue, 'en')).toMatch(/^XPATH selector on an SAP screen/);
	});

	test('keeps the server’s text for a rule it does not know', () => {
		const issue = { rule: 'new-rule', message: 'Something new.' };
		expect(issueText(issue, 'de')).toBe('Something new.');
		expect(issueText({ rule: 'toString', message: 'x' }, 'de')).toBe('x');
	});
});
