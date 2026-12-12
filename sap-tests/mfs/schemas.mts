// The JSON Schemas of the files a Mock PLC is described with: a telegram layout, a setup, a scenario. They are
// made from the same schemas the Mock PLC reads the files with and written to schemas/ (`bun run mfs:schema`), so
// that an editor checks a file while it is written. What takes two values to tell (a reference to a point or
// field that does not exist) is not in them: `bun run mfs:check` and the Mock PLC say that.
import { z } from 'zod';
import { ScenarioSchema } from './scenario.mts';
import { SetupSchema } from './setup.mts';
import { TelegramLayoutSchema } from './telegram.mts';

const KINDS = {
	'telegram-layout': {
		schema: TelegramLayoutSchema,
		title: 'Telegram layout of the Mock PLC',
		description:
			'One PLC interface type: fields, framing and what the telegrams mean. See sap-tests/mfs/README.md, "Telegram layout".'
	},
	setup: {
		schema: SetupSchema,
		title: 'Setup of the Mock PLC',
		description:
			'A warehouse the Mock PLC runs: its PLCs, communication points and devices, and the telegram layout they speak.'
	},
	scenario: {
		schema: ScenarioSchema,
		title: 'Scenario of the Mock PLC',
		description:
			'A situation the Mock PLC plays through step by step, with what is expected at the end. See sap-tests/mfs/README.md, "Scenarios".'
	}
} as const;

export type SchemaKind = keyof typeof KINDS;
export const SCHEMA_KINDS: SchemaKind[] = ['telegram-layout', 'setup', 'scenario'];

/** The file a kind's JSON Schema is kept in, under mfs/schemas/. */
export const schemaFileName = (kind: SchemaKind) => `${kind}.schema.json`;

/** The JSON Schema of a kind of file, as written: what may be left out in a file is optional. */
export function jsonSchemaOf(kind: SchemaKind): unknown {
	const { schema, title, description } = KINDS[kind];
	return {
		...z.toJSONSchema(schema, { io: 'input' }),
		title,
		description: `${description} \`bun run mfs:check <file>\` checks what this schema cannot.`
	};
}
