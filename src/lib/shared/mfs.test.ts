import { describe, expect, test } from 'vitest';
import { describeFaultRule, MfsFaultRuleSchema, sameFaultRule, type MfsFaultRule } from './mfs.js';

const ok = (rule: unknown) => MfsFaultRuleSchema.safeParse(rule).success;

describe('Mock PLC fault rules', () => {
	test('a rule reads as a sentence, in the singular and the plural', () => {
		expect(describeFaultRule({ type: 'WTCO', action: 'drop' })).toBe(
			'The next WTCO telegram is not sent'
		);
		expect(
			describeFaultRule({ type: 'WTCO', action: 'drop', times: 3, fields: { hu: '300001' } })
		).toBe('The next 3 WTCO telegrams with hu = 300001 are not sent');
		expect(describeFaultRule({ type: 'SCAN', action: 'delay', delayMs: 2500, times: 1 })).toBe(
			'The next SCAN telegram is sent 2.5 s late'
		);
		expect(describeFaultRule({ type: 'WTCO', action: 'duplicate', sameSeq: true })).toBe(
			'The next WTCO telegram is sent twice, as a repeat'
		);
		expect(
			describeFaultRule({ type: 'WTCO', action: 'change', set: { result: 'ERR' }, times: 2 })
		).toBe('The next 2 WTCO telegrams are sent with result = ERR');
	});

	test('two rules are the same whatever is left of them, and differ in anything else', () => {
		const rule: MfsFaultRule = {
			type: 'WTCO',
			action: 'change',
			fields: { hu: '1', src: 'IP' },
			set: { result: 'ERR' },
			times: 3
		};
		expect(sameFaultRule(rule, { ...rule, times: 1 })).toBe(true);
		expect(sameFaultRule(rule, { ...rule, fields: { src: 'IP', hu: '1' } })).toBe(true);
		expect(sameFaultRule(rule, { ...rule, fields: { hu: '2', src: 'IP' } })).toBe(false);
		expect(sameFaultRule(rule, { ...rule, set: { result: 'OK' } })).toBe(false);
		expect(sameFaultRule(rule, { ...rule, type: 'SCAN' })).toBe(false);
		expect(sameFaultRule(rule, { type: 'WTCO', action: 'drop', fields: rule.fields })).toBe(false);
		const delay: MfsFaultRule = { type: 'WTCO', action: 'delay', delayMs: 100 };
		expect(sameFaultRule(delay, { ...delay, delayMs: 200 })).toBe(false);
		const twice: MfsFaultRule = { type: 'WTCO', action: 'duplicate' };
		expect(sameFaultRule(twice, { ...twice, sameSeq: false })).toBe(true);
		expect(sameFaultRule(twice, { ...twice, sameSeq: true })).toBe(false);
	});

	test('a rule that is too large or has no known action is refused before it reaches the Mock PLC', () => {
		expect(ok({ type: 'WTCO', action: 'drop' })).toBe(true);
		expect(ok({ type: 'WTCO', action: 'explode' })).toBe(false);
		expect(ok({ type: 'W'.repeat(41), action: 'drop' })).toBe(false);
		expect(ok({ type: 'WTCO', action: 'drop', times: 0 })).toBe(false);
		expect(ok({ type: 'WTCO', action: 'delay', delayMs: 600_001 })).toBe(false);
		expect(ok({ type: 'WTCO', action: 'change', set: { result: 'x'.repeat(201) } })).toBe(false);
	});
});
