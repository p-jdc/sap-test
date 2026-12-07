import { expect, test } from 'vitest';
import { processPaths } from './process-paths.js';
import type { ProcessOutline, ProcessStep } from './signavio.js';

const step = (
	id: string,
	next: (string | [to: string, label: string])[],
	more: Partial<ProcessStep> = {}
): ProcessStep => ({
	id,
	name: id,
	kind: 'task',
	element: 'task',
	next: next.map((n) => (typeof n === 'string' ? { to: n } : { to: n[0], label: n[1] })),
	...more
});
const start = (id: string, next: string[]) =>
	step(id, next, { kind: 'start', element: 'startEvent' });
const end = (id: string) => step(id, [], { kind: 'end', element: 'endEvent' });
const decision = (id: string, next: (string | [string, string])[]) =>
	step(id, next, { kind: 'gateway', element: 'exclusiveGateway' });
const parallel = (id: string, next: string[]) =>
	step(id, next, { kind: 'gateway', element: 'parallelGateway' });

/** Each path as its name and the IDs it passes, a taken branch behind its decision. */
const told = (steps: ProcessStep[], limit?: number) => {
	const outline: ProcessOutline = { pools: [], steps };
	const { paths, more } = processPaths(outline, limit);
	return {
		more,
		paths: paths.map((p) => [
			p.name,
			p.steps.map((i) => (i.taken ? `${i.step.id}[${i.taken}]` : i.step.id)).join(' '),
			p.back ? `${p.ends} ${p.back.id}` : p.ends
		])
	};
};

test('a flow without a decision is one path', () => {
	expect(told([start('s', ['a']), step('a', ['b']), step('b', ['e']), end('e')])).toEqual({
		more: 0,
		paths: [['Main path', 's a b e', 'end']]
	});
});

test('each branch of a decision gets one path, named by its condition or by where it leads', () => {
	const steps = [
		start('s', ['ok']),
		decision('ok', [['ship', 'yes'], 'block']),
		step('ship', ['e']),
		step('block', ['e']),
		end('e')
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's ok[yes] ship e', 'end'],
		['ok: to "block"', 's ok[to "block"] block e', 'end']
	]);
});

test('decisions in a row give one path per branch, not one per combination', () => {
	const steps = [
		start('s', ['d1']),
		decision('d1', [
			['a', 'a'],
			['b', 'b']
		]),
		step('a', ['d2']),
		step('b', ['d2']),
		decision('d2', [
			['c', 'c'],
			['d', 'd']
		]),
		step('c', ['e']),
		step('d', ['e']),
		end('e')
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's d1[a] a d2[c] c e', 'end'],
		['d1: b', 's d1[b] b d2[c] c e', 'end'],
		['d2: d', 's d1[a] a d2[d] d e', 'end']
	]);
});

test('a decision behind another branch is reached by that branch', () => {
	const steps = [
		start('s', ['d1']),
		decision('d1', [
			['a', 'usual'],
			['b', 'special']
		]),
		step('a', ['e']),
		step('b', ['d2']),
		decision('d2', [
			['c', 'left'],
			['d', 'right']
		]),
		step('c', ['e']),
		step('d', ['e']),
		end('e')
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's d1[usual] a e', 'end'],
		['d1: special', 's d1[special] b d2[left] c e', 'end'],
		['d2: right', 's d1[special] b d2[right] d e', 'end']
	]);
});

test('a branch that leads back ends where the flow has been before', () => {
	const steps = [
		start('s', ['fill']),
		step('fill', ['ok']),
		decision('ok', [
			['e', 'complete'],
			['fill', 'incomplete']
		]),
		end('e')
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's fill ok[complete] e', 'end'],
		['ok: incomplete', 's fill ok[incomplete]', 'loop fill']
	]);
});

test('the branches of a parallel split are all in the path, and the join comes after them', () => {
	const steps = [
		start('s', ['split']),
		parallel('split', ['pick', 'bill']),
		step('pick', ['pack']),
		step('pack', ['join']),
		step('bill', ['join']),
		parallel('join', ['e']),
		end('e')
	];
	expect(told(steps).paths).toEqual([['Main path', 's split pick pack bill join e', 'end']]);
});

test('parallel branches that meet at an end, a task or a decision are no loop', () => {
	const split = [start('s', ['split']), parallel('split', ['pick', 'bill'])];
	expect(told([...split, step('pick', ['e']), step('bill', ['e']), end('e')]).paths).toEqual([
		['Main path', 's split pick bill e', 'end']
	]);
	expect(
		told([...split, step('pick', ['x']), step('bill', ['x']), step('x', ['e']), end('e')]).paths
	).toEqual([['Main path', 's split pick bill x e', 'end']]);
	const merged = [
		...split,
		step('pick', ['m']),
		step('bill', ['m']),
		decision('m', [['e', 'done'], 'more']),
		step('more', ['e']),
		end('e')
	];
	expect(told(merged).paths).toEqual([
		['Main path', 's split pick bill m[done] e', 'end'],
		['m: to "more"', 's split pick bill m[to "more"] more e', 'end']
	]);
});

test('a way back inside a parallel branch is still a loop', () => {
	const steps = [
		start('s', ['split']),
		parallel('split', ['pick', 'bill']),
		step('pick', ['ok']),
		decision('ok', [
			['join', 'yes'],
			['pick', 'again']
		]),
		step('bill', ['join']),
		parallel('join', ['e']),
		end('e')
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's split pick ok[yes] bill join e', 'end'],
		['ok: again', 's split pick ok[again] bill join e', 'loop pick']
	]);
});

test('the steps inside a sub-process are part of the path, and a decision in it gives a path', () => {
	const steps = [
		start('s', ['ship']),
		step('ship', ['bill'], { kind: 'subprocess', element: 'subProcess' }),
		step('pick', ['full'], { inside: 'ship' }),
		{ ...decision('full', [['issue', 'yes'], 'rest']), inside: 'ship' },
		step('issue', [], { inside: 'ship' }),
		step('rest', ['issue'], { inside: 'ship' }),
		step('bill', ['e']),
		end('e')
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's ship pick full[yes] issue bill e', 'end'],
		['full: to "rest"', 's ship pick full[to "rest"] rest issue bill e', 'end']
	]);
});

test('a second beginning (another pool, an attached event) is a path of its own', () => {
	const steps = [
		start('s', ['a']),
		step('a', ['e']),
		end('e'),
		step('late', ['remind'], { kind: 'event', element: 'boundaryEvent' }),
		step('remind', [])
	];
	expect(told(steps).paths).toEqual([
		['Main path', 's a e', 'end'],
		['From "late"', 'late remind', 'open']
	]);
});

test('beyond the limit the branches are counted, not written', () => {
	const steps = [
		start('s', ['d']),
		decision('d', ['a', 'b', 'c', 'e']),
		step('a', ['e']),
		step('b', ['e']),
		step('c', ['e']),
		end('e')
	];
	const { paths, more } = told(steps, 2);
	expect(paths.map((p) => p[0])).toEqual(['Main path', 'd: to "b"']);
	expect(more).toBe(2);
});

test('a flow that is one circle, or empty, still ends', () => {
	expect(told([step('a', ['b']), step('b', ['a'])]).paths).toEqual([
		['Main path', 'a b', 'loop a']
	]);
	expect(told([])).toEqual({ more: 0, paths: [] });
});
