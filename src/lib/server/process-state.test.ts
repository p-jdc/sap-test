import { expect, test, vi } from 'vitest';

test('is the same value for a module evaluated again, and gone once forgotten', async () => {
	const first = await import('./process-state.js');
	const kept = first.processState('example', () => ({ count: 0 }));
	kept.count += 1;
	vi.resetModules();
	const again = await import('./process-state.js');
	expect(again.processState('example', () => ({ count: 0 }))).toBe(kept);
	expect(again.processState('other', () => ({ count: 5 }))).toEqual({ count: 5 });
	again.forgetProcessState();
	expect(again.processState('example', () => ({ count: 0 }))).toEqual({ count: 0 });
});

test('a kept value of another shape is not handed on: the module starts with its own', async () => {
	const first = await import('./process-state.js');
	first.processState('example', () => ({ count: 1 }));
	first.processState('runs', () => new Set(['run-1']));
	vi.resetModules();
	const again = await import('./process-state.js');
	// A newer version of the module keeps one property more, or keeps a Map where it kept a Set.
	expect(again.processState('example', () => ({ count: 0, names: [] }))).toEqual({
		count: 0,
		names: []
	});
	expect(again.processState('runs', () => new Map())).toEqual(new Map());
});
