// Checks business blocks (sap-plugin/block.ts): a call checks its inputs and outputs against the
// declaration, and the report the test app reads (sap-plugin/blocks-report.ts) lists every block of
// sap-tests/blocks with its declaration, or says why it cannot. No browser and no SAP system: the
// blocks of sap-tests/blocks are read, never run.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { test, expect } from '../../sap-plugin';
import { block, blockInfo, isBlock } from '../../sap-plugin/block';
import { readBlocks } from '../../sap-plugin/blocks-report';
import { systemsInFile } from '../../sap-plugin/systems';

const declaration = {
	name: 'Double a number',
	description: 'Returns twice the number.',
	process: 'o2c',
	system: 'sap',
	channel: 'odata'
} as const;

const double = block(
	{
		...declaration,
		inputs: z.object({
			value: z.number().describe('The number'),
			times: z.number().int().default(2).describe('How many times')
		}),
		outputs: z.object({ result: z.number().describe('The result') })
	},
	({ offset }: { offset: number }, { value, times }) =>
		Promise.resolve({ result: value * times + offset })
);

test('a block runs with the inputs as its declaration makes them, defaults included', async () => {
	expect(await double({ offset: 1 }, { value: 4 })).toEqual({ result: 9 });
	expect(await double({ offset: 0 }, { value: 4, times: 3 })).toEqual({ result: 12 });
});

test('a block refuses inputs that do not fit, naming the block and the field', async () => {
	// @ts-expect-error -- the wrong type, as a value from outside TypeScript (a data sheet) can be
	const wrongType = double({ offset: 0 }, { value: 'four' });
	await expect(wrongType).rejects.toThrow(/^Double a number: the inputs do not fit the block\./);
	await expect(wrongType).rejects.toThrow(/value/);
	// @ts-expect-error -- a misspelt input
	const unknown = double({ offset: 0 }, { value: 4, tims: 3 });
	await expect(unknown).rejects.toThrow('Double a number: the block has no input "tims".');
});

test('a block whose outputs do not fit its declaration fails', async () => {
	const broken = block(
		{
			...declaration,
			name: 'Broken',
			inputs: z.object({}),
			outputs: z.object({ number: z.string().min(1).describe('A number') })
		},
		// @ts-expect-error -- returns no number, as a block can when SAP answers something unexpected
		() => Promise.resolve({})
	);
	await expect(broken({})).rejects.toThrow(/^Broken: the block returned outputs that do not fit/);
});

test('a block keeps its declaration readable without running it', () => {
	expect(isBlock(double)).toBe(true);
	expect(isBlock(() => 1)).toBe(false);
	expect(blockInfo(double)).toMatchObject(declaration);
});

test('every block of sap-tests/blocks is listed, declared in full, on a system of systems.json', async () => {
	const report = await readBlocks();
	expect(report.problems).toEqual([]);
	expect(report.blocks.length).toBeGreaterThan(0);
	const systems = new Set(systemsInFile().map((s) => s.id));
	for (const entry of report.blocks) {
		expect(systems, `${entry.id}: the system ${entry.system}`).toContain(entry.system);
		expect(entry.inputs.type, `${entry.id}: its inputs`).toBe('object');
		expect(entry.outputs.type, `${entry.id}: its outputs`).toBe('object');
	}
});

/** The source of a block with this name and process, as a block file declares it. */
const blockSource = (name: string, process: string) =>
	`block({ name: ${JSON.stringify(name)}, description: 'd', process: ${JSON.stringify(process)}, system: 'sap', channel: 'odata', inputs: z.object({}), outputs: z.object({}) }, async () => ({}))`;

test.describe('the report', () => {
	// In the test's output folder inside sap-tests, so the files find zod in node_modules.
	let dir: string;
	test.beforeEach(() => {
		dir = test.info().outputPath('project');
		mkdirSync(join(dir, 'blocks', 'o2c'), { recursive: true });
	});

	const plugin = JSON.stringify(resolve(import.meta.dirname, '../../sap-plugin/block.ts'));
	const file = (name: string, source: string) =>
		writeFileSync(join(dir, 'blocks', 'o2c', name), source);

	test('reads every block of a file, with inputs as JSON Schema, and skips other exports', async () => {
		file(
			'a.ts',
			`import { z } from 'zod';
import { block } from ${plugin};
export const one = block({ name: 'One', description: 'd', process: 'o2c', system: 'sap', channel: 'fiori',
	inputs: z.object({ n: z.number().default(1).describe('n') }), outputs: z.object({}) }, async () => ({}));
export const helper = () => 1;`
		);
		const report = await readBlocks(join(dir, 'blocks'));
		expect(report.problems).toEqual([]);
		expect(report.blocks).toEqual([
			expect.objectContaining({
				id: 'o2c/a#one',
				file: 'blocks/o2c/a.ts',
				export: 'one',
				name: 'One',
				inputs: expect.objectContaining({
					properties: { n: { type: 'number', default: 1, description: 'n' } }
				})
			})
		]);
	});

	test('names a file that cannot be loaded and a field without description, and reads the rest', async () => {
		file('broken.ts', `throw new Error('no such field\\nsecond line');`);
		file(
			'b.ts',
			`import { z } from 'zod';
import { block } from ${plugin};
export const two = block({ name: 'Two', description: 'd', process: 'o2c', system: 'sap', channel: 'odata',
	inputs: z.object({ bare: z.string() }), outputs: z.object({}) }, async () => ({}));`
		);
		const report = await readBlocks(join(dir, 'blocks'));
		expect(report.problems).toEqual([
			{ file: 'blocks/o2c/b.ts', message: 'two: the input bare has no description (.describe())' },
			{ file: 'blocks/o2c/broken.ts', message: 'cannot be loaded: no such field' }
		]);
		expect(report.blocks.map((b) => b.id)).toEqual(['o2c/b#two']);
	});

	test('refuses an unknown process and a name two blocks share', async () => {
		file(
			'c.ts',
			`import { z } from 'zod';
import { block } from ${plugin};
export const first = ${blockSource('Same', 'o2c')};
export const second = ${blockSource('Same', 'o2c')};
export const third = ${blockSource('Third', 'h2r')};`
		);
		const report = await readBlocks(join(dir, 'blocks'));
		expect(report.problems).toEqual([
			{
				file: 'blocks/o2c/c.ts',
				message: 'second: the name "Same" is also the name of o2c/c#first'
			},
			{ file: 'blocks/o2c/c.ts', message: expect.stringMatching(/^third: .*process/s) }
		]);
	});
});
