import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { blockImports, listBlocks, type BlocksSource } from './blocks.js';

const TESTS_ROOT = resolve('sap-tests');
const REAL: BlocksSource = {
	program: join(TESTS_ROOT, 'sap-plugin', 'blocks-report.ts'),
	root: TESTS_ROOT,
	blocksDir: join(TESTS_ROOT, 'blocks'),
	testsDir: join(TESTS_ROOT, 'tests'),
	watched: [join(TESTS_ROOT, 'blocks')],
	unread: () => null
};

describe('the imports of a spec', () => {
	const blocksDir = '/p/blocks';
	const spec = '/p/tests/fiori/a.spec.ts';
	test('name the blocks imported from a file under blocks/, by file and export', () => {
		const source = [
			"import { createSalesOrderInFiori, findSalesOrderCodes as codes } from '../../blocks/o2c/sales-order';",
			"import * as gl from '../../blocks/r2r/gl-document.ts';",
			"import { button } from '../../helpers/fiori';",
			"import type { Thing } from '../../blocks/o2c/types';",
			"import { type Other, real } from '../../blocks/o2c/mixed';"
		].join('\n');
		expect(blockImports(spec, source, blocksDir)).toEqual({
			ids: [
				'o2c/sales-order#createSalesOrderInFiori',
				'o2c/sales-order#findSalesOrderCodes',
				'o2c/mixed#real'
			],
			files: ['r2r/gl-document']
		});
	});
	test('ignore a folder that only starts like blocks', () => {
		expect(blockImports(spec, "import { a } from '../../blocks-old/x';", blocksDir).ids).toEqual(
			[]
		);
	});
});

describe('the blocks of the test project', () => {
	test('are read with their fields, and the tests that use them', async () => {
		const view = await listBlocks(REAL);
		expect(view.state).toBe('ok');
		expect(view.problems).toEqual([]);
		expect(view.processes.o2c?.en).toBe('Order to cash');
		const fiori = view.blocks.find((b) => b.id === 'o2c/sales-order#createSalesOrderInFiori');
		expect(fiori).toMatchObject({
			name: 'Create sales order in Fiori',
			process: 'o2c',
			channel: 'fiori',
			file: 'blocks/o2c/sales-order.ts'
		});
		expect(fiori?.inputs.map((f) => [f.name, f.kind, f.required])).toEqual([
			['soldToParty', 'text', true],
			['reference', 'text', false]
		]);
		expect(fiori?.usedBy).toEqual(
			expect.arrayContaining(['_reference/gold-standard.spec.ts', 'fiori/create-order.spec.ts'])
		);
		const open = view.blocks.find((b) => b.id === 'o2c/sales-order#openSalesOrder');
		expect(open?.inputs.find((f) => f.name === 'mode')).toMatchObject({
			kind: 'choice',
			choices: ['display', 'change'],
			default: 'display',
			required: false
		});
	}, 30_000);

	test('say why when the program fails or is not there', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'blocks-'));
		mkdirSync(join(dir, 'blocks'));
		const failing = join(dir, 'fails.ts');
		writeFileSync(failing, 'process.exit(3);');
		const source = (program: string): BlocksSource => ({
			program,
			root: dir,
			blocksDir: join(dir, 'blocks'),
			testsDir: join(dir, 'tests'),
			watched: [],
			unread: () => null
		});
		expect((await listBlocks(source(failing))).state).toBe('broken');
		expect((await listBlocks(source(join(dir, 'missing.ts')))).state).toBe('unavailable');
	});

	test('are not loaded while code that waits for review would run', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'blocks-'));
		mkdirSync(join(dir, 'blocks'));
		// The program leaves a mark when it runs.
		const mark = join(dir, 'ran');
		const program = join(dir, 'report.ts');
		writeFileSync(program, `require('node:fs').writeFileSync(${JSON.stringify(mark)}, '');`);
		const view = await listBlocks({
			program,
			root: dir,
			blocksDir: join(dir, 'blocks'),
			testsDir: join(dir, 'tests'),
			watched: [join(dir, 'blocks')],
			unread: () => 'A repair of blocks/o2c/sales-order.ts waits for review.'
		});
		expect(view).toEqual({
			state: 'waiting',
			reason: 'A repair of blocks/o2c/sales-order.ts waits for review.',
			processes: {},
			blocks: [],
			problems: []
		});
		expect(existsSync(mark)).toBe(false);
	});

	test('wait as a run does by default: for the healer, the planner and the reviews', async () => {
		const healer = await import('./healer.js');
		const spy = vi.spyOn(healer, 'runGate').mockReturnValue({ block: 'The healer is working.' });
		try {
			expect(await listBlocks()).toMatchObject({
				state: 'waiting',
				reason: 'The healer is working.'
			});
		} finally {
			spy.mockRestore();
		}
	});
});
