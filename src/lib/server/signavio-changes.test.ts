import { expect, test } from 'vitest';
import { must } from '../../test/must.js';
import { compareOutlines, hasChanges } from './signavio-changes.js';
import type { ProcessOutline, ProcessStep } from '#lib/shared/signavio.js';

const step = (id: string, name: string, more: Partial<ProcessStep> = {}): ProcessStep => ({
	id,
	name,
	kind: 'task',
	element: 'task',
	next: [],
	...more
});
const outline = (...steps: ProcessStep[]): ProcessOutline => ({ pools: [], steps });

const WAS = outline(
	step('a', 'Create order', { lane: 'Sales', next: [{ to: 'b' }] }),
	step('b', 'Check credit', { lane: 'Sales', next: [{ to: 'c', label: 'OK' }] }),
	step('c', 'Ship', { lane: 'Warehouse' })
);

test('the same diagram has no changes, also when connections are listed in another order', () => {
	const two = step('g', 'Stock?', {
		next: [
			{ to: 'a', label: 'Yes' },
			{ to: 'b', label: 'No' }
		]
	});
	const swapped = { ...two, next: two.next.toReversed() };
	const changes = compareOutlines(outline(two), outline(swapped));
	expect(changes).toEqual({ added: [], removed: [], changed: [] });
	expect(hasChanges(changes)).toBe(false);
});

test('finds steps added and removed by their BPMN ID', () => {
	const now = outline(must(WAS.steps[0]), must(WAS.steps[1]), step('d', 'Ship'));
	const changes = compareOutlines(WAS, now);
	// The same name with a new ID is a step that was deleted and drawn again.
	expect(changes.added.map((s) => s.id)).toEqual(['d']);
	expect(changes.removed.map((s) => s.id)).toEqual(['c']);
	expect(hasChanges(changes)).toBe(true);
});

test('says what differs in a step that stayed: name, kind, lane, flow', () => {
	const now = outline(
		step('a', 'Create sales order', { lane: 'Sales', next: [{ to: 'b' }] }),
		step('b', 'Check credit', {
			lane: 'Finance',
			element: 'serviceTask',
			next: [{ to: 'c', label: 'Approved' }]
		}),
		step('c', 'Ship', { lane: 'Warehouse' })
	);
	const { added, removed, changed } = compareOutlines(WAS, now);
	expect([added, removed]).toEqual([[], []]);
	expect(changed.map((c) => [c.id, c.differs])).toEqual([
		['a', ['name']],
		['b', ['kind', 'lane', 'flow']]
	]);
	expect(changed[0]).toMatchObject({
		was: { name: 'Create order' },
		now: { name: 'Create sales order' }
	});
});

test('what the diagram says about a step counts as a change of its own', () => {
	const described = step('a', 'Create order', {
		details: {
			documentation: 'With VA01.',
			attributes: [{ key: 'meta-transaction', value: 'VA01' }]
		}
	});
	const changes = compareOutlines(outline(step('a', 'Create order')), outline(described));
	expect(changes.changed).toMatchObject([{ id: 'a', differs: ['details'] }]);
	expect(compareOutlines(outline(described), outline({ ...described }))).toEqual({
		added: [],
		removed: [],
		changed: []
	});
});
