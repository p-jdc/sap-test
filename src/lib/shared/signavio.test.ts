import { describe, expect, test } from 'vitest';
import { stepFacts, stepKind, stepTitle, type StepDetails } from './signavio.js';

describe('stepTitle', () => {
	test('is the step’s label where the diagram gives one, in every language', () => {
		const step = { name: 'Create sales order', kind: 'task' } as const;
		expect(stepTitle(step)).toBe('Create sales order');
		expect(stepTitle(step, 'de')).toBe('Create sales order');
	});

	test('names what the step is where it has no label', () => {
		expect(stepTitle({ name: '', kind: 'gateway' })).toBe('(decision without a label)');
		expect(stepTitle({ name: '', kind: 'gateway' }, 'de')).toBe('(Entscheidung ohne Bezeichnung)');
		expect(stepTitle({ name: '', kind: 'subprocess' }, 'de')).toBe(
			'(Teilprozess ohne Bezeichnung)'
		);
	});
});

test('stepKind names each kind of step in the language asked for', () => {
	expect(stepKind('subprocess')).toBe('Sub-process');
	expect(stepKind('end', 'de')).toBe('Ende');
});

describe('stepFacts', () => {
	const details: StepDetails = {
		attributes: [{ key: 'transaction', value: 'VA01' }],
		data: [
			{ name: 'S/4HANA', kind: 'system' },
			{ name: 'Customer', kind: 'data', direction: 'in' },
			{ name: 'Order', kind: 'store', direction: 'out' }
		],
		notes: ['Only for domestic customers'],
		calls: 'Billing'
	};

	test('labels what the diagram says, and leaves out what it does not say', () => {
		expect(stepFacts(details)).toEqual([
			{ label: 'transaction', value: 'VA01', technical: true },
			{ label: 'IT system', value: 'S/4HANA' },
			{ label: 'Reads', value: 'Customer' },
			{ label: 'Writes', value: 'Order' },
			{ label: 'Note', value: 'Only for domestic customers' },
			{ label: 'Calls the process', value: 'Billing' }
		]);
	});

	test('in German, with the attribute IDs and the values as the diagram has them', () => {
		expect(stepFacts(details, 'de')).toEqual([
			{ label: 'transaction', value: 'VA01', technical: true },
			{ label: 'IT-System', value: 'S/4HANA' },
			{ label: 'Liest', value: 'Customer' },
			{ label: 'Schreibt', value: 'Order' },
			{ label: 'Notiz', value: 'Only for domestic customers' },
			{ label: 'Ruft den Prozess auf', value: 'Billing' }
		]);
	});
});
