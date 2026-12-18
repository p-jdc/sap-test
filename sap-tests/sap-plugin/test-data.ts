// Reads the values of the test data catalog (test-data/catalog.ts) for the SAP system and client
// under test: from the file the system names in systems.json (`testData`), else from the file
// SAP_TEST_DATA names. The `testData` fixture (index.ts) uses it.
//
// A missing entry, or no file chosen at all, skips the test that asks for it: the catalog grows
// before every system has the data. A file that is chosen but missing or wrong fails the test:
// that is a mistake in the setup, and skipping would hide it.
import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { catalog, type TestDataKey, type TestDataValue } from '../test-data/catalog';

export type { TestDataKey, TestDataValue } from '../test-data/catalog';

export const TEST_DATA_SETTING = 'SAP_TEST_DATA';
export const TEST_DATA_DIR = resolve(import.meta.dirname, '..', 'test-data');

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const EXAMPLE = 'example.json';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The file a value of SAP_TEST_DATA names: a name (`qas-100` for test-data/qas-100.json) or an
 * absolute path to a .json file (a file mounted into a container). Undefined when it is not set.
 */
export function testDataFile(setting: string | undefined, dir = TEST_DATA_DIR): string | undefined {
	const value = setting?.trim();
	if (!value) return undefined;
	const file = NAME.test(value)
		? join(dir, `${value}.json`)
		: isAbsolute(value) && value.endsWith('.json')
			? value
			: undefined;
	// Made-up values against a real system: a negative test would pass because the customer does
	// not exist, not because it is blocked.
	if (file && resolve(file) === resolve(dir, EXAMPLE))
		throw new Error(
			`The test data setting (testData in systems.json, or ${TEST_DATA_SETTING}) names ${EXAMPLE}, which holds made-up values. Copy it to <name>.json, put in the values of your SAP system and choose that name.`
		);
	if (file) return file;
	throw new Error(
		`The test data setting (testData in systems.json, or ${TEST_DATA_SETTING}) must be a name of lower case letters, digits and dashes (qas-100 for test-data/qas-100.json) or an absolute path to a .json file, not "${value}".`
	);
}

const entries = Object.fromEntries(
	Object.entries(catalog).map(([key, { schema }]) => [key, schema.optional()])
);
const fileSchema = z.strictObject({ $comment: z.string().optional(), ...entries });

export type TestDataSet = { [K in TestDataKey]?: TestDataValue<K> };

/** Checks a file's text against the catalog: known keys only, each value in its entry's shape. */
export function parseTestData(text: string, source: string): TestDataSet {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch (error) {
		throw new Error(`${source} is not valid JSON: ${messageOf(error)}`, { cause: error });
	}
	const result = fileSchema.safeParse(json);
	if (!result.success) {
		const problems = result.error.issues.map((issue) => {
			const where = issue.path.length > 0 ? issue.path.join('.') : '(top level)';
			return `- ${where}: ${issue.message}`;
		});
		throw new Error(`${source} does not match test-data/catalog.ts:\n${problems.join('\n')}`);
	}
	const { $comment: _, ...data } = result.data;
	return data;
}

/** What a test gets for one key: the value, or why it is skipped. */
export type Lookup<K extends TestDataKey> = { value: TestDataValue<K> } | { skip: string };

export function lookup<K extends TestDataKey>(
	data: TestDataSet | undefined,
	source: string | undefined,
	key: K,
	/** The system the test starts signed in to: only such a test can get a file from systems.json. */
	system?: string
): Lookup<K> {
	if (!data || !source)
		return {
			skip: system
				? `test data "${key}" needed: name the file with the values as testData of the system "${system}" (or of its target) in systems.json, or set ${TEST_DATA_SETTING} for a system without targets (README, "Test data")`
				: `test data "${key}" needed: set ${TEST_DATA_SETTING} to the file with the values for this SAP system (README, "Test data")`
		};
	const value = data[key];
	if (value === undefined) return { skip: `no test data "${key}" in ${source}` };
	return { value };
}

const loaded = new Map<string, TestDataSet>();

/**
 * The file setting for a test: its system's own (`testData` in systems.json) before
 * SAP_TEST_DATA, which is the file of every test that starts without a system. A system with
 * targets reads only its target's file: null when that names none, as SAP_TEST_DATA could hold
 * another target's values (sap-plugin/landscape.ts).
 */
export const testDataSetting = (
	system: { testData?: string; targets?: unknown[] } | undefined,
	env: string | undefined = process.env[TEST_DATA_SETTING]
): string | null | undefined => system?.testData ?? (system?.targets ? null : env);

/**
 * The value of `key` in the values file of `system` (as `testDataSetting` chooses it), or undefined
 * when there is no file or no such entry: for a test with a default of its own, which must not be
 * skipped without the entry. Never looked up in SAP. A file that does not match the catalog fails,
 * as with `testData`.
 */
export function testDataInFile<K extends TestDataKey>(
	system: { testData?: string; targets?: unknown[] } | undefined,
	key: K,
	env: string | undefined = process.env[TEST_DATA_SETTING]
): TestDataSet[K] {
	const setting = testDataSetting(system, env);
	return setting ? currentTestData(setting).data?.[key] : undefined;
}

/** The values for a setting (SAP_TEST_DATA when none is given), read once per worker. */
export function currentTestData(setting = process.env[TEST_DATA_SETTING]): {
	data?: TestDataSet;
	source?: string;
} {
	const file = testDataFile(setting);
	if (!file) return {};
	let data = loaded.get(file);
	if (!data) {
		let text: string;
		try {
			text = readFileSync(file, 'utf8');
		} catch (error) {
			throw new Error(
				`The test data setting "${setting}" (testData in systems.json, or ${TEST_DATA_SETTING}) names ${file}, which cannot be read: ${messageOf(error)}`,
				{ cause: error }
			);
		}
		data = parseTestData(text, file);
		loaded.set(file, data);
	}
	return { data, source: file };
}
