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
