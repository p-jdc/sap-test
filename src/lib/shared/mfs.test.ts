import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	describeFaultRule,
	eventTone,
	MfsEventSchema,
	MfsStateSchema,
	NewFaultRuleSchema,
	PROBLEM_EVENTS,
	telegramChoices,
	troubleSummary,
	WARNING_EVENTS
} from './mfs.js';

const ok = (rule: unknown) => NewFaultRuleSchema.safeParse(rule).success;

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

	test('a rule set elsewhere that is larger than the app allows is still read with the state', () => {
		// The Mock PLC has no limit on these texts. A rule the app refused to read would fail the whole state.
		const large = {
			type: 'T'.repeat(60),
			action: 'drop',
			fields: { ['f'.repeat(60)]: 'v'.repeat(500) },
			times: 10_000,
			id: 7
		};
		expect(NewFaultRuleSchema.safeParse(large).success).toBe(false);
		const state = MfsStateSchema.parse({
			setup: 'sap-example',
			plcs: [{ id: 'CONS', port: 1, connected: true, lastLifeAt: 0, faults: { rules: [large] } }],
			devices: [],
			hus: []
		});
		expect(state.plcs[0]?.faults.rules).toEqual([large]);
	});

	test('a rule that is too large or has no known action is refused before it reaches the Mock PLC', () => {
		expect(ok({ type: 'WTCO', action: 'drop' })).toBe(true);
		expect(ok({ type: 'WTCO', action: 'explode' })).toBe(false);
		expect(ok({ type: 'W'.repeat(41), action: 'drop' })).toBe(false);
		expect(ok({ type: 'WTCO', action: 'drop', times: 0 })).toBe(false);
		expect(ok({ type: 'WTCO', action: 'delay', delayMs: 600_001 })).toBe(false);
		expect(ok({ type: 'WTCO', action: 'change', set: { result: 'x'.repeat(201) } })).toBe(false);
	});

	test('telegram types are offered once each, with every kind of message sent with them', () => {
		// A rule names a type, so two kinds on one type are one choice; their codes stay with their fields.
		expect(
			telegramChoices([
				{
					kind: 'confirmation',
					type: 'WTCO',
					fields: ['hu', 'result'],
					codeField: 'result',
					codes: ['OK', 'ERR']
				},
				{
					kind: 'scan',
					type: 'WTCO',
					fields: ['hu', 'result'],
					codeField: 'result',
					codes: ['OK', 'NORD']
				},
				{ kind: 'status', type: 'STAT', fields: ['device', 'status'], codes: ['UP'] }
			])
		).toEqual([
			{
				type: 'WTCO',
				kinds: ['confirmation', 'scan'],
				fields: ['hu', 'result'],
				codes: { result: ['OK', 'ERR', 'NORD'] }
			},
			{ type: 'STAT', kinds: ['status'], fields: ['device', 'status'], codes: {} }
		]);
	});

	test('a code field named like a property of every object is a field like any other', () => {
		const [choice] = telegramChoices([
			{
				kind: 'confirmation',
				type: 'WTCO',
				fields: ['__proto__'],
				codeField: '__proto__',
				codes: ['OK']
			},
			{ kind: 'scan', type: 'WTCO', fields: ['__proto__'], codeField: '__proto__', codes: ['NORD'] }
		]);
		expect(Object.getPrototypeOf(choice?.codes)).toBe(Object.prototype);
		expect(choice?.codes).toEqual({ ['__proto__']: ['OK', 'NORD'] });
	});
});

/** The event kinds the Mock PLC reports. The app does not load its code, so they are read from the file. */
function mockPlcEventKinds(): Set<string> {
	const source = readFileSync(
		new URL('../../../sap-tests/mfs/emulator.mts', import.meta.url),
		'utf8'
	);
	const list =
		source.split('export const EventKindSchema = z.enum([').at(1)?.split(']);').at(0) ?? '';
	return new Set([...list.matchAll(/'([a-z-]+)'/g)].map((match) => match[1] ?? ''));
}

describe('Mock PLC events', () => {
	test('problems and warnings are marked, everything else is not', () => {
		expect(eventTone({ kind: 'task-refused' })).toBe('Negative');
		expect(eventTone({ kind: 'telegram-given-up' })).toBe('Negative');
		expect(eventTone({ kind: 'ewm-disconnected' })).toBe('Critical');
		expect(eventTone({ kind: 'device-status', status: 'DOWN' })).toBe('Critical');
		expect(eventTone({ kind: 'device-status', status: 'UP' })).toBeUndefined();
		expect(eventTone({ kind: 'delivered' })).toBeUndefined();
		// A Mock PLC older than the app sends no kind: its events are shown as before.
		expect(eventTone({})).toBeUndefined();
		expect(
			MfsEventSchema.parse({ n: 1, at: 0, text: 'x', kind: 'task-refused', plc: 'CONS' })
		).toEqual({ n: 1, at: 0, text: 'x', kind: 'task-refused' });
	});

	test('the header counts problems and warnings from the last reset on', () => {
		const given = { kind: 'telegram-given-up' };
		const lost = { kind: 'ewm-disconnected' };
		const fine = { kind: 'delivered' };
		expect(troubleSummary([])).toBe('');
		expect(troubleSummary([fine, given, lost, lost])).toBe(' · 1 problem, 2 warnings');
		// A faulty run, then a reset: the clean run after it reports nothing.
		expect(troubleSummary([given, given, lost, { kind: 'reset' }, fine])).toBe('');
		expect(troubleSummary([given, { kind: 'reset' }, fine, lost])).toBe(
			' · 1 warning since the last reset'
		);
		expect(troubleSummary([{ kind: 'reset' }, given, { kind: 'reset' }, given, given])).toBe(
			' · 2 problems since the last reset'
		);
	});

	test('every kind marked is one the Mock PLC reports', () => {
		const kinds = mockPlcEventKinds();
		expect(kinds.size).toBeGreaterThan(10);
		expect([...PROBLEM_EVENTS, ...WARNING_EVENTS].filter((kind) => !kinds.has(kind))).toEqual([]);
	});
});
