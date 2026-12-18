import { describe, expect, test } from 'vitest';
import { makeRule, ruleChoices, selectTests, setIdFrom } from './test-sets.js';
import type { SpecFile, SpecTest } from './types.js';

function spec(file: string, tests: Partial<SpecTest>[]): SpecFile {
	return {
		file,
		surface: 'fiori',
		issues: [],
		tests: tests.map((t, i) => ({
			title: `test ${i + 1}`,
			titlePath: [t.title ?? `test ${i + 1}`],
			line: (i + 1) * 10,
			surface: 'fiori',
			steps: [],
			issues: [],
			...t,
			file,
			key: `${file}::${t.title ?? `test ${i + 1}`}`
		}))
	};
}

const specs = [
	spec('fiori/order.spec.ts', [
		{ title: 'create order', tags: ['@o2c', '@smoke'] },
		{ title: 'change order', tags: ['@o2c', '@slow'] },
		{ title: 'cancel order', tags: ['@o2c'], covers: [{ model: 'abc', step: 'task1' }] }
	]),
	spec('fiori/billing.spec.ts', [
		{ title: 'bill an order', tags: ['@o2c'] },
		{ title: 'reverse a bill', covers: [{ model: 'abc' }] }
	]),
	spec('webgui/stock.spec.ts', [{ title: 'post stock', tags: ['@smoke'] }]),
	spec('_plugin/plugin.spec.ts', [{ title: 'plugin order', tags: ['@smoke'] }]),
	spec('_demo/demo.spec.ts', [{ title: 'demo order', tags: ['@smoke'] }])
];

const titles = (s: ReturnType<typeof selectTests>) => s.tests.map((t) => t.title);

describe('the tests a set picks', () => {
	test('a tag less another tag: "@o2c and not @slow", a whole file named as the file', () => {
		const chosen = selectTests({ include: [{ tag: '@o2c' }], exclude: [{ tag: '@slow' }] }, specs);
		expect(titles(chosen)).toEqual(['create order', 'cancel order', 'bill an order']);
		expect(chosen.entries).toEqual([
			'fiori/order.spec.ts:10',
			'fiori/order.spec.ts:30',
			'fiori/billing.spec.ts:10'
		]);
		expect(chosen.unmatched).toEqual([]);
	});

	test('a file whose tests are all in the set is given as the file', () => {
		const chosen = selectTests({ include: [{ folder: 'fiori' }] }, specs);
		expect(chosen.entries).toEqual(['fiori/order.spec.ts', 'fiori/billing.spec.ts']);
	});

	test('tags, names and processes leave out the tests of the tools, but not the demo', () => {
		expect(titles(selectTests({ include: [{ tag: '@smoke' }] }, specs))).toEqual([
			'create order',
			'post stock',
			'demo order'
		]);
		expect(titles(selectTests({ include: [{ name: 'ORDER' }] }, specs))).toEqual([
			'create order',
			'change order',
			'cancel order',
			'bill an order',
			'demo order'
		]);
		// Named by its folder, a test of the tools comes in.
		expect(titles(selectTests({ include: [{ folder: '_plugin' }] }, specs))).toEqual([
			'plugin order'
		]);
	});

	test('a test of the tools taken in by its folder is left out by a tag like any other', () => {
		const tools = [
			spec('_plugin/plugin.spec.ts', [
				{ title: 'quick', tags: ['@smoke'] },
				{ title: 'long', tags: ['@slow'] }
			])
		];
		const chosen = selectTests(
			{ include: [{ folder: '_plugin' }], exclude: [{ tag: '@slow' }] },
			tools
		);
		expect(titles(chosen)).toEqual(['quick']);
	});

	test('a process: every test linked to it; a step: the tests of that step', () => {
		expect(titles(selectTests({ include: [{ process: 'abc' }] }, specs))).toEqual([
			'cancel order',
			'reverse a bill'
		]);
		expect(titles(selectTests({ include: [{ process: 'abc', step: 'task1' }] }, specs))).toEqual([
			'cancel order'
		]);
	});

	test('a test is kept by its key, and one that is gone is reported, not run', () => {
		const chosen = selectTests(
			{
				include: [
					{ test: 'fiori/order.spec.ts::change order' },
					{ test: 'fiori/order.spec.ts::renamed long ago' },
					{ file: 'fiori/gone.spec.ts' }
				]
			},
			specs
		);
		expect(chosen.entries).toEqual(['fiori/order.spec.ts:20']);
		expect(chosen.unmatched).toEqual([
			{ test: 'fiori/order.spec.ts::renamed long ago' },
			{ file: 'fiori/gone.spec.ts' }
		]);
	});

	test('an empty name text matches nothing, not everything', () => {
		expect(selectTests({ include: [{ name: '  ' }] }, specs).tests).toEqual([]);
	});
});

describe('rules and ids', () => {
	test('a tag without @ gets it, a folder loses its slash, a process keeps its step', () => {
		expect(makeRule('tag', 'o2c')).toEqual({ tag: '@o2c' });
		expect(makeRule('folder', 'fiori/')).toEqual({ folder: 'fiori' });
		expect(makeRule('process', 'abc', 'task1')).toEqual({ process: 'abc', step: 'task1' });
		expect(makeRule('process', 'abc')).toEqual({ process: 'abc' });
	});

	test('an id from the name, made unique', () => {
		expect(setIdFrom('O2C regression')).toBe('o2c-regression');
		expect(setIdFrom('Release 2026.12')).toBe('release-2026-12');
		expect(setIdFrom('Größe & Prüfung')).toBe('grosse-prufung');
		expect(setIdFrom('Smoke', ['smoke', 'smoke-2'])).toBe('smoke-3');
		expect(setIdFrom('!!!')).toBe('set');
	});

	test('the choices: tags, every folder level and the files, sorted', () => {
		const choices = ruleChoices([spec('fiori/sales/a.spec.ts', [{ tags: ['@b', '@a'] }])]);
		expect(choices).toEqual({
			tags: ['@a', '@b'],
			folders: ['fiori', 'fiori/sales'],
			files: ['fiori/sales/a.spec.ts']
		});
	});
});
