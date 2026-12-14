// Says which test data a plan needs and whether it is there, for the workflow's step between the
// approval and the tests. It reads the catalog (sap-tests/test-data/catalog.ts) and the values
// file SAP_TEST_DATA names, as a run does, and answers per key with yes or no. No value of the
// file is returned, logged or put into a message: they are company master data.
import { readFileSync } from 'node:fs';
import {
	parseTestData,
	testDataFile,
	TEST_DATA_SETTING
} from '../../../sap-tests/sap-plugin/test-data.ts';
import { catalog } from '../../../sap-tests/test-data/catalog.ts';
import {
	testDataNamed,
	type PlanTestData,
	type TestDataFile,
	type TestDataNeed
} from '#lib/shared/test-data.js';
import { readTestEnv } from './env-file.js';
import { testDataOfSystem } from './systems.js';

const entries: Record<string, (typeof catalog)[keyof typeof catalog] | undefined> = catalog;

/** Which values file is meant, and whether a system names it as its own. */
export type ChosenTestData = { setting: string | undefined; own: boolean };

/**
 * The values file as a test of the system reads it: the system's own (`testData` in
 * systems.json), else SAP_TEST_DATA as a run started from the app gets it (the app's
 * environment, then sap-tests/.env).
 */
export async function testDataChosen(system?: string): Promise<ChosenTestData> {
	const own = testDataOfSystem(system);
	if (own) return { setting: own, own: true };
	const setting = process.env[TEST_DATA_SETTING] || (await readTestEnv())[TEST_DATA_SETTING];
	return { setting, own: false };
}

/** The values file as its entries, or why there is none. */
function fileOf(setting: string | undefined): { file: TestDataFile; data?: Map<string, unknown> } {
	let path: string | undefined;
	try {
		path = testDataFile(setting);
	} catch {
		return { file: 'unreadable' };
	}
	if (!path) return { file: 'none' };
	try {
		const text = readFileSync(path, 'utf8');
		const json: unknown = JSON.parse(text);
		if (typeof json !== 'object' || json === null || Array.isArray(json))
			return { file: 'unreadable' };
		return { file: asARunReads(text), data: new Map(Object.entries(json)) };
	} catch {
		return { file: 'unreadable' };
	}
}

/**
 * A run checks the whole file against the catalog and fails on any mismatch, also in an entry
 * the plan does not name. Only that it does not match is kept: the message may quote the file.
 */
function asARunReads(text: string): TestDataFile {
	try {
		parseTestData(text, 'the values file');
		return 'ok';
	} catch {
		return 'invalid';
	}
}

/** Whether the file has the entry in the catalog's shape; unknown without a file. */
function valuesOf(
	entry: (typeof catalog)[keyof typeof catalog],
	data: Map<string, unknown> | undefined,
	key: string
): TestDataNeed['values'] {
	if (!data) return 'unknown';
	if (!data.has(key)) return 'missing';
	return entry.schema.safeParse(data.get(key)).success ? 'there' : 'wrong';
}

/**
 * The test data a plan needs and what of it is there. The values file is only read when the plan
 * names a key. `chosen` says which file: that of the workflow's system.
 */
export async function planTestData(
	plan: string,
	chosen: () => Promise<ChosenTestData> | ChosenTestData = () => testDataChosen()
): Promise<PlanTestData> {
	const named = testDataNamed(plan, Object.keys(catalog));
	if (named.length === 0) return { file: 'none', needs: [], ready: true };
	const { setting, own } = await chosen();
	const { file, data } = fileOf(setting);
	const needs = named.map(({ key, proposal }): TestDataNeed => {
		const entry = Object.hasOwn(entries, key) ? entries[key] : undefined;
		if (!entry) {
			const need: TestDataNeed = { key, known: false, values: 'unknown' };
			if (proposal) need.description = proposal;
			return need;
		}
		return { key, known: true, description: entry.description, values: valuesOf(entry, data, key) };
	});
	return {
		file,
		...(own ? { own } : {}),
		needs,
		ready: file === 'ok' && needs.every((need) => need.known && need.values === 'there')
	};
}
