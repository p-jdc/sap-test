import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { blockImports, listBlocks, type BlocksSource } from './blocks.js';

const TESTS_ROOT = resolve('sap-tests');
const REAL: BlocksSource = {
	program: join(TESTS_ROOT, 'sap-plugin', 'blocks-report.ts'),
	root: TESTS_ROOT,
	blocksDir: join(TESTS_ROOT, 'blocks'),
	testsDir: join(TESTS_ROOT, 'tests'),
	watched: [join(TESTS_ROOT, 'blocks')]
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
			watched: []
		});
		expect((await listBlocks(source(failing))).state).toBe('broken');
		expect((await listBlocks(source(join(dir, 'missing.ts')))).state).toBe('unavailable');
	});
});
