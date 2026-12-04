import { expect, test } from 'vitest';
import { must } from '../../test/must.js';
import { COLUMN, coverageTally, layoutProcess, ROW, stepState } from './process-view.js';
import type { LinkedTest, ProcessOutline, ProcessStep, ProcessStepKind } from './signavio.js';

const step = (
	id: string,
	next: string[],
	more: Partial<ProcessStep> = {},
	kind: ProcessStepKind = 'task'
): ProcessStep => ({
	id,
	name: id,
	kind,
	element: 'task',
	next: next.map((to) => ({ to })),
	...more
});

const columnsOf = (outline: ProcessOutline) =>
	Object.fromEntries(layoutProcess(outline).steps.map((s) => [s.id, s.column]));

test('steps stand along the flow, a join after its longest way in', () => {
	const outline: ProcessOutline = {
		pools: [],
		steps: [
			step('start', ['order']),
			step('order', ['check']),
			step('check', ['release', 'ship']),
			step('release', ['ship']),
			step('ship', ['end']),
			step('end', [])
		]
	};
	expect(columnsOf(outline)).toEqual({ start: 0, order: 1, check: 2, release: 3, ship: 4, end: 5 });
});

test('a loop back does not move the flow, and a connection to a missing step is ignored', () => {
	const outline: ProcessOutline = {
		pools: [],
		steps: [step('a', ['b']), step('b', ['c', 'gone']), step('c', ['a', 'd']), step('d', [])]
	};
	expect(columnsOf(outline)).toEqual({ a: 0, b: 1, c: 2, d: 3 });
});

test('the steps inside a sub-process stand between it and what follows it', () => {
	const outline: ProcessOutline = {
		pools: [],
		steps: [
			step('order', ['ship']),
			step('ship', ['bill'], {}, 'subprocess'),
			step('pick', ['issue'], { inside: 'ship' }),
			step('issue', [], { inside: 'ship' }),
			step('bill', [])
		]
	};
	expect(columnsOf(outline)).toEqual({ order: 0, ship: 1, pick: 2, issue: 3, bill: 4 });
});

test('each lane is a band in the order of the diagram; steps of one column stand below each other', () => {
	const sales = { pool: 'Order to cash', lane: 'Sales' };
	const warehouse = { pool: 'Order to cash', lane: 'Warehouse' };
	const outline: ProcessOutline = {
		pools: [{ name: 'Order to cash', lanes: ['Warehouse', 'Empty', 'Sales'] }],
		steps: [
			step('order', ['pick', 'pack', 'credit'], sales),
			step('pick', [], warehouse),
			step('pack', [], warehouse),
			step('credit', [], sales),
			step('note', [])
		]
	};
	const layout = layoutProcess(outline);
	expect(layout.lanes.map((l) => l.name)).toEqual(['Warehouse', 'Sales', '']);
	const at = (id: string) => must(layout.steps.find((s) => s.id === id));
	// Two steps of the warehouse in the same column: one row apart.
	expect(at('pick').x).toBe(at('pack').x);
	expect(at('pack').y - at('pick').y).toBe(ROW);
	expect(at('pick').x - at('order').x).toBe(COLUMN);
	// Every step lies inside the band of its lane.
	const [warehouseBand, salesBand, rest] = layout.lanes;
	expect(at('pack').y).toBeLessThan(must(warehouseBand).y + must(warehouseBand).height);
	expect(at('order').y).toBeGreaterThan(must(salesBand).y);
	expect(at('note').y).toBeGreaterThan(must(rest).y);
	expect(layout.height).toBe(must(rest).y + must(rest).height);
});

test('a process without steps has no size', () => {
	expect(layoutProcess({ pools: [], steps: [] })).toMatchObject({
		steps: [],
		lanes: [],
		height: 0
	});
});

const linked = (status?: LinkedTest['status']): LinkedTest => {
	const result: LinkedTest = { key: 'k', file: 'f', title: 't', line: 1 };
	if (status) result.status = status;
	return result;
};

test('a step is as good as its tests: a failure counts first, a test not run leaves it open', () => {
	expect(stepState({ kind: 'task' }, [])).toBe('gap');
	expect(stepState({ kind: 'gateway' }, [])).toBe('plain');
	expect(stepState({ kind: 'task' }, [linked('passed'), linked('passed')])).toBe('passed');
	expect(stepState({ kind: 'task' }, [linked('passed'), linked()])).toBe('open');
	expect(stepState({ kind: 'task' }, [linked('passed'), linked('timedOut'), linked()])).toBe(
		'failed'
	);
	expect(stepState({ kind: 'gateway' }, [linked('failed')])).toBe('failed');
});

test('bands are named so that pools can be told apart', () => {
	const noLanes: ProcessOutline = {
		pools: [],
		steps: [step('a', [], { pool: 'Customer' }), step('b', [], { pool: 'Supplier' })]
	};
	expect(layoutProcess(noLanes).lanes.map((l) => l.name)).toEqual(['Customer', 'Supplier']);
	const sameLane: ProcessOutline = {
		pools: [],
		steps: [
			step('a', [], { pool: 'Customer', lane: 'Sales' }),
			step('b', [], { pool: 'Supplier', lane: 'Sales' })
		]
	};
	expect(layoutProcess(sameLane).lanes.map((l) => l.name)).toEqual([
		'Customer · Sales',
		'Supplier · Sales'
	]);
});

test('the tally of a process counts every linked test once, also those for the whole process', () => {
	const order: LinkedTest = { key: 'order', file: 'f', title: 'order', line: 1, status: 'passed' };
	const chain: LinkedTest = { key: 'chain', file: 'f', title: 'chain', line: 2, status: 'failed' };
	const lost: LinkedTest = { key: 'lost', file: 'f', title: 'lost', line: 3 };
	expect(
		coverageTally({
			steps: [
				{ step: 'a', tests: [order] },
				{ step: 'b', tests: [order] }
			],
			tasks: 2,
			whole: [chain],
			lost: [{ step: 'gone', tests: [lost] }]
		})
	).toEqual({ tests: 3, failed: 1, open: 1 });
	expect(coverageTally({ steps: [], tasks: 0, whole: [chain], lost: [] }).tests).toBe(1);
	expect(coverageTally()).toEqual({ tests: 0, failed: 0, open: 0 });
});
