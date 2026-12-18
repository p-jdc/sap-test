// Prints the blocks of sap-tests/blocks as they are on disk now, as JSON on standard output: per
// block its declaration (sap-plugin/block.ts), with the inputs and outputs as JSON Schema. The
// test app starts it (src/lib/server/blocks.ts), so a block added or changed counts there without
// a new build of the app. It loads each block file to read the declarations and runs no block.
//
//   bun sap-plugin/blocks-report.ts
//
// A file that cannot be loaded is reported with the first line of its error, and the others are
// still read.
import { readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { blockInfo, CHANNELS, isBlock, PROCESSES } from './block';

export const BLOCKS_DIR = resolve(import.meta.dirname, '..', 'blocks');

export type JsonSchema = z.core.JSONSchema.JSONSchema;

export interface BlockEntry {
	/** `<file>#<export>`: the file under blocks/ without its extension, and the export's name. */
	id: string;
	/** Relative to sap-tests, such as `blocks/o2c/sales-order.ts`. */
	file: string;
	export: string;
	name: string;
	description: string;
	process: string;
	system: string;
	channel: string;
	checkedOn?: string;
	inputs: JsonSchema;
	outputs: JsonSchema;
}

export interface BlocksReport {
	processes: Record<string, { en: string; de: string }>;
	channels: readonly string[];
	blocks: BlockEntry[];
	/** Files that could not be loaded, and declarations that break a rule. */
	problems: { file: string; message: string }[];
}

/** What a declaration must hold beyond its types: TypeScript checks the rest. */
const declaration = z.object({
	name: z.string().trim().min(1),
	description: z.string().trim().min(1),
	process: z
		.string()
		.refine(
			(process) => Object.hasOwn(PROCESSES, process),
			`one of the processes of sap-plugin/block.ts: ${Object.keys(PROCESSES).join(', ')}`
		),
	system: z.string().trim().min(1),
	channel: z.enum(CHANNELS),
	checkedOn: z.string().trim().min(1).optional()
});

function walk(dir: string): string[] {
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return [];
	}
	return (
		entries
			.flatMap((entry) => {
				const full = join(dir, entry.name);
				if (entry.isDirectory()) return entry.name.startsWith('.') ? [] : walk(full);
				return /\.[cm]?ts$/.test(entry.name) && !/\.(spec|test)\.[cm]?ts$/.test(entry.name)
					? [full]
					: [];
			})
			// oxlint-disable-next-line unicorn/no-array-sort -- toSorted is not in the ES2022 library this project compiles against; the array is a new one
			.sort()
	);
}

const toPosix = (path: string) => path.split(sep).join('/');
const firstLine = (error: unknown) =>
	(error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/** Inputs as a person fills them in (defaults optional), outputs as the test gets them. */
const schemaOf = (fields: z.ZodType, io: 'input' | 'output'): JsonSchema =>
	z.toJSONSchema(fields, { io, unrepresentable: 'any' });

/** The top-level fields of an object schema that carry no description. */
function undescribed(schema: JsonSchema): string[] {
	return Object.entries(schema.properties ?? {})
		.filter(([, field]) => typeof field === 'boolean' || !field.description?.trim())
		.map(([name]) => name);
}

export async function readBlocks(dir = BLOCKS_DIR): Promise<BlocksReport> {
	const report: BlocksReport = {
		processes: PROCESSES,
		channels: CHANNELS,
		blocks: [],
		problems: []
	};
	const root = resolve(dir, '..');
	const names = new Map<string, string>();
	for (const full of walk(dir)) {
		const file = toPosix(relative(root, full));
		let loaded: unknown;
		try {
			loaded = await import(pathToFileURL(full).href);
		} catch (error) {
			report.problems.push({ file, message: `cannot be loaded: ${firstLine(error)}` });
			continue;
		}
		if (typeof loaded !== 'object' || loaded === null) continue;
		for (const [name, value] of Object.entries(loaded)) {
			if (!isBlock(value)) continue;
			const info = blockInfo(value);
			const checked = declaration.safeParse(info);
			const id = `${toPosix(relative(dir, full)).replace(/\.[cm]?ts$/, '')}#${name}`;
			if (!checked.success) {
				report.problems.push({ file, message: `${name}: ${z.prettifyError(checked.error)}` });
				continue;
			}
			const twin = names.get(info.name);
			if (twin)
				report.problems.push({
					file,
					message: `${name}: the name "${info.name}" is also the name of ${twin}`
				});
			names.set(info.name, id);
			let inputs: JsonSchema;
			let outputs: JsonSchema;
			try {
				inputs = schemaOf(info.inputs, 'input');
				outputs = schemaOf(info.outputs, 'output');
			} catch (error) {
				report.problems.push({ file, message: `${name}: ${firstLine(error)}` });
				continue;
			}
			for (const [side, schema] of [
				['input', inputs],
				['output', outputs]
			] as const)
				for (const field of undescribed(schema))
					report.problems.push({
						file,
						message: `${name}: the ${side} ${field} has no description (.describe())`
					});
			report.blocks.push({ id, file, export: name, ...checked.data, inputs, outputs });
		}
	}
	return report;
}

if (import.meta.main) console.log(JSON.stringify(await readBlocks()));
