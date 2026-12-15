// Says which test data a plan needs and whether it is there, for the workflow's step between the
// approval and the tests. The catalog (sap-tests/test-data/catalog.ts) and the values file are
// read as a run reads them, by a program of the test project that is started for each answer
// (sap-plugin/test-data-report.ts): so the catalog is the one on disk now, and a key added to it
// counts without a new build of the app. It answers per key with yes or no. No value of the file
// is returned, logged or put into a message: they are company master data.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { TEST_DATA_SETTING } from '../../../sap-tests/sap-plugin/test-data.ts';
import { testDataNamed, type PlanTestData, type TestDataNeed } from '#lib/shared/test-data.js';
import { readTestEnv } from './env-file.js';
import { odataTestEnv } from './odata.js';
import { TESTS_ROOT } from './paths.js';
import { testDataOfSystem } from './systems.js';

const REPORT = resolve(TESTS_ROOT, 'sap-plugin', 'test-data-report.ts');
/** The program answers in well under a second; one that hangs is given up. */
const REPORT_MS = 10_000;

const reportSchema = z.object({
	keys: z.record(z.string(), z.string()),
	// A test project from before lookups has none.
	lookups: z.array(z.string()).default([]),
	file: z.enum(['ok', 'none', 'unreadable', 'invalid']),
	values: z.record(z.string(), z.enum(['there', 'missing', 'wrong'])).optional()
});
type Report = z.infer<typeof reportSchema>;

/** Why there is no report: see PlanTestData['catalog']. */
type NoReport = { failed: 'broken' | 'unavailable' };

/**
 * The catalog as it is on disk now and what the values file `setting` names has of it. `broken`:
 * the program ran and failed, which is what a catalog.ts that cannot be loaded does (and fails
 * every run that asks for test data too). `unavailable`: the program could not run or answer (it
 * is missing, Bun did not start, it took too long); the catalog may be fine. The cause is logged,
 * but never what the program wrote besides its answer: an error there might quote the file.
 *
 * The program gets none of the app's settings: only the paths it runs with, and none of the
 * settings files Bun would load by itself (--no-env-file).
 */
async function report(program: string, setting?: string): Promise<Report | NoReport> {
	if (!existsSync(program)) {
		console.error(`The test data check cannot run: ${program} is not there.`);
		return { failed: 'unavailable' };
	}
	const { PATH, HOME, TMPDIR } = process.env;
	const done = await new Promise<{ stdout: string } | NoReport>((settle) => {
		execFile(
			process.versions.bun ? process.execPath : 'bun',
			['--no-env-file', program, ...(setting ? [setting] : [])],
			{
				cwd: TESTS_ROOT,
				timeout: REPORT_MS,
				env: { PATH, HOME, TMPDIR },
				maxBuffer: 4 * 1024 * 1024
			},
			(error, stdout) => {
				if (!error) {
					settle({ stdout });
					return;
				}
				// A number is the program's exit code: it ran and failed. Anything else (a name such
				// as ENOENT, or a signal after the time limit) means it did not get to answer.
				const ran = typeof error.code === 'number';
				console.error(
					ran
						? `The test data check failed with exit code ${error.code}: the test data catalog cannot be loaded.`
						: `The test data check could not run: ${error.killed ? `no answer within ${REPORT_MS / 1000} s` : String(error.code ?? error.signal ?? 'unknown cause')}.`
				);
				settle({ failed: ran ? 'broken' : 'unavailable' });
			}
		);
	});
	if ('failed' in done) return done;
	try {
		const read = reportSchema.safeParse(JSON.parse(done.stdout));
		if (read.success) return read.data;
	} catch {
		// Not JSON: said below.
	}
	console.error('The test data check answered in a form this version of the app does not read.');
	return { failed: 'unavailable' };
}

/**
 * Which values file is meant, and whether a system names it as its own. `lookUp`: a run looks up
 * the keys that can be looked up (sap-tests/test-data/lookups.ts), which it does only for a system
 * without a file of its own and with SAP_API_* set; without it, such a key needs its values too.
 */
export type ChosenTestData = { setting: string | undefined; own: boolean; lookUp?: boolean };

/** What a run needs to look data up: the sapApi fixture's settings. */
const API_SETTINGS = ['SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD'] as const;

/**
 * The values file as a test of the system reads it: the system's own (`testData` in
 * systems.json), else SAP_TEST_DATA as a run started from the app gets it (the app's
 * environment, then sap-tests/.env).
 */
export async function testDataChosen(system?: string): Promise<ChosenTestData> {
	const own = testDataOfSystem(system);
	if (own) return { setting: own, own: true, lookUp: false };
	// A system with targets whose target names no file: none, and no lookup either.
	if (own === null) return { setting: undefined, own: true, lookUp: false };
	const env = await readTestEnv();
	const setting = process.env[TEST_DATA_SETTING] || env[TEST_DATA_SETTING];
	// As a run started from the app gets them: the mock's when it stands in, else the settings.
	const mock = odataTestEnv();
	const lookUp = API_SETTINGS.every((name) =>
		Boolean(mock[name] || process.env[name] || env[name])
	);
	return { setting, own: false, lookUp };
}

/**
 * The test data a plan needs and what of it is there. The values file is only read when the plan
 * names a key. `chosen` says which file: that of the workflow's system. `program` is the test
 * project's report program; the tests give that of another test project.
 */
export async function planTestData(
	plan: string,
	chosen: () => Promise<ChosenTestData> | ChosenTestData = () => testDataChosen(),
	program = REPORT
): Promise<PlanTestData> {
	const catalog = await report(program);
	// Without the catalog nothing can be said of a key.
	if ('failed' in catalog)
		return { file: 'none', catalog: catalog.failed, needs: [], ready: false };
	const named = testDataNamed(plan, Object.keys(catalog.keys));
	if (named.length === 0) return { file: 'none', needs: [], ready: true };
	const { setting, own, lookUp = false } = await chosen();
	const read = setting?.trim() ? await report(program, setting) : catalog;
	if ('failed' in read) return { file: 'none', catalog: read.failed, needs: [], ready: false };
	const needs = named.map(({ key, proposal }): TestDataNeed => {
		const description = Object.hasOwn(read.keys, key) ? read.keys[key] : undefined;
		if (description === undefined) {
			const need: TestDataNeed = { key, known: false, values: 'unknown' };
			if (proposal) need.description = proposal;
			return need;
		}
		const values = read.values?.[key];
		// A wrong entry fails the run before any lookup.
		if (lookUp && values !== 'there' && values !== 'wrong' && read.lookups.includes(key))
			return { key, known: true, description, values: 'lookup' };
		return { key, known: true, description, values: values ?? 'unknown' };
	});
	const usable = needs.every(
		(need) => need.known && (need.values === 'there' || need.values === 'lookup')
	);
	return {
		file: read.file,
		...(own ? { own } : {}),
		needs,
		// Without a file a run still finds what it looks up; a broken file fails it.
		ready:
			usable &&
			(read.file === 'ok' ||
				(read.file === 'none' && needs.every((need) => need.values === 'lookup')))
	};
}
