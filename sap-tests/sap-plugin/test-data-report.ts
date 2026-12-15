// Prints what the test data catalog holds as it is on disk now, and what a values file has of
// it, as JSON on standard output. The test app starts it (src/lib/server/test-data.ts): a key
// added to the catalog counts there without a new build of the app.
//
//   bun sap-plugin/test-data-report.ts [setting]
//
// `setting` is what SAP_TEST_DATA or `testData` in systems.json names. Per key it says yes or no;
// no value of the file and no message that could quote one is printed: they are company master
// data.
import { readFileSync } from 'node:fs';
import { catalog } from '../test-data/catalog';
import { parseTestData, testDataFile } from './test-data';

type Values = 'there' | 'missing' | 'wrong';
type Report = {
	/** Every key of the catalog with what its data must be in SAP. */
	keys: Record<string, string>;
	/** The keys a run looks up in SAP when the file has no value for them (`lookup`). */
	lookups: string[];
	/** `invalid`: read, but a run refuses it as a whole (parseTestData). */
	file: 'ok' | 'none' | 'unreadable' | 'invalid';
	/** Per key of the catalog, when the file could be read. */
	values?: Record<string, Values>;
};

function fileOf(setting: string | undefined): Pick<Report, 'file' | 'values'> {
	let path: string | undefined;
	try {
		path = testDataFile(setting);
	} catch {
		return { file: 'unreadable' };
	}
	if (!path) return { file: 'none' };
	let text: string;
	let json: unknown;
	try {
		text = readFileSync(path, 'utf8');
		json = JSON.parse(text);
	} catch {
		return { file: 'unreadable' };
	}
	if (typeof json !== 'object' || json === null || Array.isArray(json))
		return { file: 'unreadable' };
	const data = new Map(Object.entries(json));
	const values: Record<string, Values> = {};
	for (const [key, { schema }] of Object.entries(catalog))
		values[key] = data.has(key)
			? schema.safeParse(data.get(key)).success
				? 'there'
				: 'wrong'
			: 'missing';
	// A run checks the whole file and fails on any mismatch, also in an entry no test asks for.
	let file: Report['file'] = 'ok';
	try {
		parseTestData(text, 'the values file');
	} catch {
		file = 'invalid';
	}
	return { file, values };
}

const report: Report = {
	keys: Object.fromEntries(
		Object.entries(catalog).map(([key, { description }]) => [key, description])
	),
	lookups: Object.entries(catalog)
		.filter(([, { lookup }]) => lookup !== undefined)
		.map(([key]) => key),
	...fileOf(process.argv[2])
};
process.stdout.write(JSON.stringify(report));
