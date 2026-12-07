import { expect, test } from 'vitest';
import { signavioCoverage } from './signavio-coverage.js';
import { parseSpec } from './spec-parser.js';
import type { ProcessOutline, ProcessStep } from '#lib/shared/signavio.js';

const ORDER = 'a0000000000000000000000000000001';

const step = (id: string, name: string): ProcessStep => ({
	id,
	name,
	kind: 'task',
	element: 'userTask',
	next: []
});

const outline: ProcessOutline = {
	pools: [],
	steps: [step('sid-order', 'Create order'), step('sid-delivery', 'Create delivery')]
};

const spec = parseSpec(
	'fiori/order.spec.ts',
	`test.describe('Order to cash', { annotation: { type: 'signavio', description: '${ORDER}' } }, () => {
	test('creates the order', { annotation: { type: 'signavio', description: '${ORDER}#sid-order' } }, async () => {});
	test('bills the order', { annotation: [{ type: 'issue', description: 'X-1' }, { type: 'signavio', description: '${ORDER}#sid-billing' }] }, async () => {});
});
test('elsewhere', { annotation: { type: 'signavio', description: 'b0000000000000000000000000000002#sid-x' } }, async () => {});
test('unlinked', async () => {});`
);

test('sorts the linked tests to the steps of the imported process', () => {
	const result = signavioCoverage(
		[{ id: ORDER, outline }],
		[spec],
		new Map([['fiori/order.spec.ts::Order to cash › creates the order', 'passed']])
	);
	const process = result.processes[ORDER];
	expect(process?.steps).toEqual([
		{
			step: 'sid-order',
			tests: [
				{
					key: 'fiori/order.spec.ts::Order to cash › creates the order',
					file: 'fiori/order.spec.ts',
					title: 'Order to cash › creates the order',
					line: 2,
					status: 'passed'
				}
			]
		}
	]);
	// The describe block's link counts for both of its tests.
	expect(process?.tasks).toBe(1);
	expect(process?.whole.map((t) => t.title)).toEqual([
		'Order to cash › creates the order',
		'Order to cash › bills the order'
	]);
});

test('keeps a link to a step the process does not have, and one to a model that is not imported', () => {
	const result = signavioCoverage([{ id: ORDER, outline }], [spec]);
	expect(result.processes[ORDER]?.lost).toMatchObject([
		{ step: 'sid-billing', tests: [{ title: 'Order to cash › bills the order' }] }
	]);
	expect(result.elsewhere).toMatchObject([
		{ model: 'b0000000000000000000000000000002', tests: [{ title: 'elsewhere' }] }
	]);
});

test('an imported process without a linked test still has an entry', () => {
	expect(signavioCoverage([{ id: ORDER, outline }], []).processes[ORDER]).toEqual({
		steps: [],
		tasks: 0,
		whole: [],
		lost: []
	});
});

test('a test linked twice to the same place is listed there once', () => {
	const twice = parseSpec(
		'fiori/twice.spec.ts',
		`test.describe('block', { annotation: { type: 'signavio', description: '${ORDER}#sid-order' } }, () => {
	test('order', { annotation: [{ type: 'signavio', description: '${ORDER}#sid-order' }, { type: 'signavio', description: '${ORDER}#sid-gone' }, { type: 'signavio', description: '${ORDER}#sid-gone' }] }, async () => {});
});`
	);
	const imported = signavioCoverage([{ id: ORDER, outline }], [twice]).processes[ORDER];
	expect(imported?.steps).toMatchObject([{ step: 'sid-order' }]);
	expect(imported?.steps[0]?.tests).toHaveLength(1);
	expect(imported?.lost).toMatchObject([{ step: 'sid-gone', tests: [{ title: 'block › order' }] }]);
	expect(imported?.lost[0]?.tests).toHaveLength(1);
	// Not imported: both links of the test name the same model.
	expect(signavioCoverage([], [twice]).elsewhere[0]?.tests).toHaveLength(1);
});

test('a step whose BPMN ID is a name every object has is a step like any other', () => {
	const odd: ProcessOutline = {
		pools: [],
		steps: [step('constructor', 'Odd'), step('toString', 'Bare')]
	};
	const linked = parseSpec(
		'fiori/odd.spec.ts',
		`test('odd', { annotation: { type: 'signavio', description: '${ORDER}#constructor' } }, async () => {});`
	);
	const process = signavioCoverage([{ id: ORDER, outline: odd }], [linked]).processes[ORDER];
	expect(process?.steps).toMatchObject([{ step: 'constructor', tests: [{ title: 'odd' }] }]);
	expect(process?.tasks).toBe(1);
});
