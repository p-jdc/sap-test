// The business blocks of sap-tests/blocks as the Blocks page shows them: per block its declaration
// (sap-tests/sap-plugin/block.ts) with inputs and outputs as fields a person reads, and the test
// files that use it. The server reads them from the test project (src/lib/server/blocks.ts).
import { z } from 'zod';

/** What kind of value a field takes, worded by the page. */
type FieldKind = 'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'list' | 'object' | 'other';

export interface BlockField {
	name: string;
	kind: FieldKind;
	/** For `list`: the kind of its entries. */
	item?: FieldKind;
	/** For `choice`: the values it takes. */
	choices?: string[];
	/** An input that must be given; an output that is always there. */
	required: boolean;
	description?: string;
	/** The value an input takes when it is left out, as text. */
	default?: string;
}

export interface BlockView {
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
	inputs: BlockField[];
	outputs: BlockField[];
	/** The test files that import it, relative to sap-tests/tests. */
	usedBy: string[];
}

export interface BlocksView {
	/**
	 * `ok`: read. `broken`: the program that reads them failed, which a broken block.ts does.
	 * `unavailable`: the program could not run or answer; the blocks may be fine. `waiting`: not
	 * read, because reading loads code that waits for a person's review (`reason` says whose).
	 */
	state: 'ok' | 'broken' | 'unavailable' | 'waiting';
	/** For `waiting`: which review it waits for, in the language of the request. */
	reason?: string;
	processes: Record<string, { en: string; de: string }>;
	blocks: BlockView[];
	/** Files that could not be loaded, and declarations that break a rule. */
	problems: { file: string; message: string }[];
}

/** The part of a field's JSON Schema (as z.toJSONSchema writes it) that the page shows. */
interface FieldSchema {
	type?: string | string[];
	enum?: unknown[];
	items?: FieldSchema;
	anyOf?: FieldSchema[];
	description?: string;
	default?: unknown;
}

const fieldSchema: z.ZodType<FieldSchema> = z.lazy(() =>
	z.object({
		type: z.union([z.string(), z.array(z.string())]).optional(),
		enum: z.array(z.unknown()).optional(),
		items: fieldSchema.optional(),
		anyOf: z.array(fieldSchema).optional(),
		description: z.string().optional(),
		default: z.unknown().optional()
	})
);

const objectSchema = z.object({
	properties: z.record(z.string(), fieldSchema).default({}),
	required: z.array(z.string()).default([])
});

/** The kind of each JSON Schema type the page knows. */
const KINDS = new Map<string, FieldKind>([
	['string', 'text'],
	['number', 'number'],
	['integer', 'integer'],
	['boolean', 'boolean'],
	['array', 'list'],
	['object', 'object']
]);

function kindOf(schema: FieldSchema): FieldKind {
	if (schema.enum) return 'choice';
	// A nullable field: `type: ['string', 'null']`.
	const types = Array.isArray(schema.type)
		? schema.type.filter((type) => type !== 'null')
		: [schema.type];
	const [type] = types;
	return (types.length === 1 && type !== undefined && KINDS.get(type)) || 'other';
}

const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/**
 * The fields of an object schema as zod's JSON Schema writes them (z.toJSONSchema), in their
 * order. An optional field zod may write as `anyOf` with null; it reads as one field. Anything
 * that is not such a schema has no fields.
 */
export function fieldsOf(schema: unknown): BlockField[] {
	const read = objectSchema.safeParse(schema);
	if (!read.success) return [];
	const required = new Set(read.data.required);
	return Object.entries(read.data.properties).map(([name, raw]) => {
		const options = (raw.anyOf ?? []).filter((option) => option.type !== 'null');
		const field: FieldSchema =
			options.length === 1 ? { ...options[0], ...raw, anyOf: undefined } : raw;
		const kind = kindOf(field);
		const view: BlockField = { name, kind, required: required.has(name) };
		if (kind === 'list' && field.items) view.item = kindOf(field.items);
		if (kind === 'choice') view.choices = (field.enum ?? []).map((value) => asText(value));
		if (field.description !== undefined) view.description = field.description;
		if (field.default !== undefined) view.default = asText(field.default);
		return view;
	});
}
