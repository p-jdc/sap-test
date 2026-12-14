// Says which test data a plan needs and whether it is there, for the workflow's step between the
// approval and the tests. The catalog (sap-tests/test-data/catalog.ts) and the values file are
// read as a run reads them, by a program of the test project that is started for each answer
// (sap-plugin/test-data-report.ts): so the catalog is the one on disk now, and a key added to it
// counts without a new build of the app. It answers per key with yes or no. No value of the file
// is returned, logged or put into a message: they are company master data.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { z } from 'zod';
import { TEST_DATA_SETTING } from '../../../sap-tests/sap-plugin/test-data.ts';
import { testDataNamed, type PlanTestData, type TestDataNeed } from '#lib/shared/test-data.js';
import { readTestEnv } from './env-file.js';
import { TESTS_ROOT } from './paths.js';
import { testDataOfSystem } from './systems.js';

const REPORT = resolve(TESTS_ROOT, 'sap-plugin', 'test-data-report.ts');
/** The program answers in well under a second; one that hangs is given up. */
const REPORT_MS = 10_000;

const reportSchema = z.object({
	keys: z.record(z.string(), z.string()),
	file: z.enum(['ok', 'none', 'unreadable', 'invalid']),
	values: z.record(z.string(), z.enum(['there', 'missing', 'wrong'])).optional()
});
type Report = z.infer<typeof reportSchema>;

/**
 * The catalog as it is on disk now and what the values file `setting` names has of it; null when
 * the catalog cannot be loaded (a mistake in catalog.ts, which fails every run that asks for test
 * data too). The program gets none of the app's settings: it needs none, and what it prints
 * besides its answer (an error that might quote the file) is not read.
 */
async function report(program: string, setting?: string): Promise<Report | null> {
	const { PATH, HOME, TMPDIR } = process.env;
	const printed = await new Promise<string | null>((done) => {
		execFile(
			process.versions.bun ? process.execPath : 'bun',
			[program, ...(setting ? [setting] : [])],
			{ timeout: REPORT_MS, env: { PATH, HOME, TMPDIR }, maxBuffer: 4 * 1024 * 1024 },
			(error, stdout) => {
				done(error ? null : stdout);
			}
		);
	});
	if (printed === null) return null;
	try {
		const read = reportSchema.safeParse(JSON.parse(printed));
		return read.success ? read.data : null;
	} catch {
		return null;
	}
}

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
	// Without the catalog nothing can be said of a key, and no run that asks for test data works.
	if (!catalog) return { file: 'none', catalog: 'broken', needs: [], ready: false };
	const named = testDataNamed(plan, Object.keys(catalog.keys));
	if (named.length === 0) return { file: 'none', needs: [], ready: true };
	const { setting, own } = await chosen();
	const read = setting?.trim() ? await report(program, setting) : catalog;
	if (!read) return { file: 'none', catalog: 'broken', needs: [], ready: false };
	const needs = named.map(({ key, proposal }): TestDataNeed => {
		const description = Object.hasOwn(read.keys, key) ? read.keys[key] : undefined;
		if (description === undefined) {
			const need: TestDataNeed = { key, known: false, values: 'unknown' };
			if (proposal) need.description = proposal;
			return need;
		}
		return { key, known: true, description, values: read.values?.[key] ?? 'unknown' };
	});
	return {
		file: read.file,
		...(own ? { own } : {}),
		needs,
		ready: read.file === 'ok' && needs.every((need) => need.known && need.values === 'there')
	};
}
