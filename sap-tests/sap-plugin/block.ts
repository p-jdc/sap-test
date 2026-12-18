// Business blocks (sap-tests/blocks): one business step with a plain name ("Create sales order in
// Fiori"), declared inputs and outputs, the system and channel it runs on, and the SAP release it
// was last checked on. A test calls a block with the fixtures it needs and its inputs, and uses
// what it returns in the next block or in its checks:
//
//   const order = await createSalesOrderInFiori({ page, sapApi, salesOrder, cleanup }, { soldToParty });
//   expect(order.soldToParty).toBe(soldToParty);
//
// Each call is one step of the report, named after the block. The inputs are checked against the
// declaration before the block runs, and the outputs before the test gets them, so a wrong value
// fails at the block that got it and says which field. The declaration is plain data: the test app
// reads it (sap-plugin/blocks-report.ts) to list the blocks with their inputs and outputs, without
// running one.
import type { Location } from '@playwright/test';
import { z } from 'zod';
import { test } from './index';

/** The processes blocks are grouped by, with the names a person reads. */
export const PROCESSES = {
	o2c: { en: 'Order to cash', de: 'Order-to-Cash' },
	p2p: { en: 'Procure to pay', de: 'Procure-to-Pay' },
	r2r: { en: 'Record to report', de: 'Record-to-Report' }
} as const;
export type ProcessKey = keyof typeof PROCESSES;

/** How a block reaches SAP: a Fiori app, a WebGUI transaction, or an OData API. */
export const CHANNELS = ['fiori', 'webgui', 'odata'] as const;
export type Channel = (typeof CHANNELS)[number];

type Fields = z.ZodObject;

export interface BlockInfo<I extends Fields = Fields, O extends Fields = Fields> {
	/** What the step does, as a person names it: "Create sales order in Fiori". */
	name: string;
	/**
	 * What the block does and what it needs: where it starts (the screen or app it expects), what
	 * it leaves behind (the screen it ends on, the cleanup it registers), and what it checks.
	 */
	description: string;
	process: ProcessKey;
	/** The id of the system in systems.json it runs on, such as `sap`. */
	system: string;
	channel: Channel;
	/**
	 * The SAP release the block last ran on successfully, such as "S/4HANA 2023 FPS02". Leave it
	 * out until the block has run on SAP: the app then says it has not been checked.
	 */
	checkedOn?: string;
	/** Each input with `.describe()`: the app shows the description next to the field. */
	inputs: I;
	/** Each output with `.describe()`: what a later block or a check can use. */
	outputs: O;
}

const BLOCK = Symbol.for('sap-tests.block');

/** The inputs argument, which may be left out when every input is optional. */
type InputArgs<I extends Fields> =
	Record<string, never> extends z.input<I> ? [input?: z.input<I>] : [input: z.input<I>];

/** A block: call it as a function, read its declaration with `blockInfo`. */
export type Block<F, I extends Fields = Fields, O extends Fields = Fields> = ((
	fixtures: F,
	...input: InputArgs<I>
) => Promise<z.output<O>>) & { readonly [BLOCK]: BlockInfo<I, O> };

/** The issues of a failed check, one line each: the field and what is wrong with it. */
const issuesOf = (error: z.ZodError) => z.prettifyError(error);

/** A frame of a stack: `at fn (/path/file.ts:12:5)` or `at /path/file.ts:12:5`, maybe as a file URL. */
const FRAME = /\(?(?:file:\/\/)?((?:[A-Za-z]:)?[\\/][^():]+):(\d+):(\d+)\)?$/;
const THIS_FILE = /[\\/]sap-plugin[\\/]block\.[cm]?[jt]s$/;

/**
 * Where the block was called: the first line of the stack outside this file. The report step gets
 * it, so the step stands on the line of the test (or of the block) that called it, as a step a
 * test writes itself does; without it Playwright would put every block step on this file.
 */
function callerLocation(): Location | undefined {
	for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
		const frame = FRAME.exec(line.trim());
		if (!frame?.[1] || THIS_FILE.test(frame[1]) || frame[1].includes('node_modules')) continue;
		return { file: frame[1], line: Number(frame[2]), column: Number(frame[3]) };
	}
	return undefined;
}

/**
 * Declares a block. `run` gets the fixtures the test passes and the inputs as the declaration
 * makes them (with its defaults), and returns the outputs. Unknown inputs are refused, so a
 * misspelt input fails instead of being left out.
 */
export function block<F, I extends Fields, O extends Fields>(
	info: BlockInfo<I, O>,
	run: (fixtures: F, input: z.output<I>) => Promise<z.input<O>>
): Block<F, I, O> {
	const call = (fixtures: F, input: unknown = {}) => {
		const location = callerLocation();
		return test.step(
			info.name,
			async () => {
				const unknown =
					typeof input === 'object' && input !== null
						? Object.keys(input).filter((key) => !Object.hasOwn(info.inputs.shape, key))
						: [];
				if (unknown.length > 0)
					throw new Error(
						`${info.name}: the block has no input ${unknown.map((key) => `"${key}"`).join(', ')}.`
					);
				const given = info.inputs.safeParse(input);
				if (!given.success)
					throw new Error(
						`${info.name}: the inputs do not fit the block.\n${issuesOf(given.error)}`
					);
				const result = info.outputs.safeParse(await run(fixtures, given.data));
				if (!result.success)
					throw new Error(
						`${info.name}: the block returned outputs that do not fit its declaration.\n${issuesOf(result.error)}`
					);
				return result.data;
			},
			location ? { location } : {}
		);
	};
	return Object.assign(call, { [BLOCK]: info }) as Block<F, I, O>;
}

/** Any block, whatever fixtures, inputs and outputs it has: what `isBlock` and `blockInfo` take. */
type SomeBlock = { readonly [BLOCK]: BlockInfo };

/** Whether a module's export is a block. */
export function isBlock(value: unknown): value is SomeBlock {
	return typeof value === 'function' && BLOCK in value;
}

/** The declaration of a block. */
export const blockInfo = (value: SomeBlock): BlockInfo => value[BLOCK];
