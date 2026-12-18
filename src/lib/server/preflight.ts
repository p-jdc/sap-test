// The environment preflight for the home page (#148): whether each test system is ready for the
// tests, checked through its APIs by a program of the test project (sap-plugin/preflight-report.ts,
// which preflight.ts there explains). It is started with the settings a run gets, on the landscape
// chosen in the top bar, so it checks what a run would use. Its answer has codes only: no value of
// the system, no user name and no password. What the program writes besides its answer is never
// logged, as an error there might quote one.
//
// One check at a time per landscape; a second request while one goes gets the same answer. The
// last answer per landscape is kept in memory until the app stops: the next check replaces it.
// A sign-in that was refused is not tried again for half an hour while its settings stay the same
// (each try counts towards a lock in SAP; an admin may unlock the user meanwhile): the program
// marks it with a key only this process holds, and gets the marks back next time. The marks stay
// here; the page gets the answer without them.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
	PREFLIGHT_PROBLEMS,
	type PreflightReport
} from '../../../sap-tests/sap-plugin/preflight-problems.ts';
import type { PreflightResult } from '#lib/shared/types.js';
import { runSettings } from './env-file.js';
import { childEnv } from './node-cli.js';
import { odataTestEnv } from './odata.js';
import { TESTS_ROOT } from './paths.js';

const PROGRAM = resolve(TESTS_ROOT, 'sap-plugin', 'preflight-report.ts');

/**
 * Each request of the program gives up after 15 s, and they go side by side; past this the program
 * itself is given up.
 */
const PROGRAM_MS = 90_000;

/** A code of the test project's list; one this version does not know makes the answer unread. */
const problem = z.custom<keyof typeof PREFLIGHT_PROBLEMS>(
	(value) => typeof value === 'string' && Object.hasOwn(PREFLIGHT_PROBLEMS, value)
);

const reportSchema = z.strictObject({
	checkedAt: z.string(),
	groups: z.array(
		z.strictObject({
			id: z.string().max(100),
			checks: z.array(
				z.strictObject({
					kind: z.enum(['service', 'user', 'order', 'testData']),
					name: z.string().max(100),
					problem: problem.optional(),
					status: z.number().int().optional(),
					fingerprint: z
						.string()
						.regex(/^[0-9a-f]{32}$/)
						.optional()
				})
			)
		})
	)
});

/** The variable the test project reads the run's target from (sap-plugin/landscape.ts). */
const TARGET_SETTING = 'SAP_TEST_TARGET';
/** sap-plugin/preflight.ts, KEY_SETTING and REFUSED_SETTING. */
const KEY_SETTING = 'SAP_PREFLIGHT_KEY';
const REFUSED_SETTING = 'SAP_PREFLIGHT_REFUSED';

/** The key the program marks refused sign-ins with, for as long as this app runs. */
const KEY = randomBytes(32).toString('hex');

type Program = (
	env: NodeJS.ProcessEnv
) => Promise<{ stdout: string } | { failed: 'broken' | 'unavailable' }>;

/** Starts the report program; `broken` when it ran and failed, `unavailable` when it could not. */
const runProgram: Program = (env) =>
	new Promise((settle) => {
		if (!existsSync(PROGRAM)) {
			console.error(`The preflight cannot run: ${PROGRAM} is not there.`);
			settle({ failed: 'unavailable' });
			return;
		}
		execFile(
			process.versions.bun ? process.execPath : 'bun',
			['--no-env-file', PROGRAM],
			{ cwd: TESTS_ROOT, timeout: PROGRAM_MS, env, maxBuffer: 1024 * 1024 },
			(error, stdout) => {
				if (!error) {
					settle({ stdout });
					return;
				}
				// A number is the program's exit code: it ran and failed (a broken systems.json, a
				// target no system has). Anything else means it did not get to answer.
				const ran = typeof error.code === 'number';
				console.error(
					ran
						? `The preflight failed with exit code ${error.code}.`
						: `The preflight could not run: ${error.killed ? `no answer within ${PROGRAM_MS / 1000} s` : String(error.code ?? error.signal ?? 'unknown cause')}.`
				);
				settle({ failed: ran ? 'broken' : 'unavailable' });
			}
		);
	});

/** Reads the program's answer; anything else counts as no answer. */
export function readReport(stdout: string): PreflightResult {
	try {
		const read = reportSchema.safeParse(JSON.parse(stdout));
		if (read.success) return { report: read.data };
	} catch {
		// Not JSON: said below.
	}
	console.error('The preflight answered in a form this version of the app does not read.');
	return { failed: 'unavailable', at: new Date().toISOString() };
}

const last = new Map<string, PreflightResult>();
/** How long a refused sign-in is not tried again: after it, the next check tries once more. */
const RETRY_MS = 30 * 60_000;
/**
 * The marks of the sign-ins the last check per landscape found refused, each with when it was
 * last tried.
 */
const refused = new Map<string, Map<string, number>>();

/** The answer as the page gets it: without the marks of refused sign-ins. */
const withoutMarks = (report: PreflightReport): PreflightReport => ({
	...report,
	groups: report.groups.map((group) => ({
		...group,
		checks: group.checks.map(({ fingerprint: _, ...check }) => check)
	}))
});
const going = new Map<string, Promise<PreflightResult>>();

/** The last answer for the landscape `target` (none: each system's first target), if any. */
export const lastPreflight = (target?: string): PreflightResult | undefined =>
	last.get(target ?? '');

/**
 * Checks the systems on `target` now, with the settings a run there gets. `program` is the test
 * project's report program and `settings` the app's settings; the tests give their own.
 */
export function checkSystems(
	target?: string,
	{
		program = runProgram,
		settings = async () => (await runSettings()).env,
		clock = Date.now
	}: {
		program?: Program;
		settings?: () => Promise<Record<string, string>>;
		clock?: () => number;
	} = {}
): Promise<PreflightResult> {
	const key = target ?? '';
	const already = going.get(key);
	if (already) return already;
	const check = (async (): Promise<PreflightResult> => {
		const now = clock();
		const marks = refused.get(key) ?? new Map<string, number>();
		const handedBack = [...marks].filter(([, at]) => now - at < RETRY_MS).map(([mark]) => mark);
		// A mark handed back was not tried this time: it keeps the time it was.
		const triedAt = (mark: string) => (handedBack.includes(mark) ? (marks.get(mark) ?? now) : now);
		const answer = await program(
			childEnv({
				...(await settings()),
				// The OData mock this app started, when the Mock OData page points the API tests at it.
				...odataTestEnv(),
				[TARGET_SETTING]: key,
				[KEY_SETTING]: KEY,
				[REFUSED_SETTING]: handedBack.join(',')
			})
		);
		const read: PreflightResult =
			'failed' in answer
				? { failed: answer.failed, at: new Date().toISOString() }
				: readReport(answer.stdout);
		if ('report' in read)
			refused.set(
				key,
				new Map(
					read.report.groups.flatMap((group) =>
						group.checks.flatMap((item) =>
							item.fingerprint ? [[item.fingerprint, triedAt(item.fingerprint)] as const] : []
						)
					)
				)
			);
		const result = 'report' in read ? { report: withoutMarks(read.report) } : read;
		last.set(key, result);
		return result;
	})().finally(() => {
		going.delete(key);
	});
	going.set(key, check);
	return check;
}
