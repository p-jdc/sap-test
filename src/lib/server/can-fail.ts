// Whether a test the generator ran can fail. A test that passed says little while nobody knows
// that it would fail on a wrong result: an assertion on a value the test itself typed, or on a
// control that is always there, passes whatever the application does. So after a run that passed,
// the app runs a copy of the test with the expected value of its last assertion changed
// (generator-bench.ts, as the benchmark does). The copy must fail, and at that assertion.
//
// Nobody has read the test, so the copy runs where the test ran: inside the run boundary
// (run-boundary.ts), with the session's proxy and without a password. It lies beside the test,
// because the folder decides the project and the imports, under a name no generator can write, on
// the record of unread code while it exists, and it is removed when the run has ended.
//
// What it does not show: one value is changed, the last. A test whose end result is checked can
// still skip a check in the middle.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { z } from 'zod';
import { breakLastAssertion } from './generator-bench.js';
import { MAX_RUNS, unfitToRun } from './generator-rules.js';
import { playwrightCommand } from './node-cli.js';
import { TESTS_ROOT } from './paths.js';
import type { Boundary } from './run-boundary.js';
import type { SessionLine } from '#lib/shared/session-line.js';
import type { GeneratorRuns } from '#lib/shared/types.js';

/** How long the run of a changed copy may take: a test's own limit and the start of the browser. */
export const CHECK_LIMIT_MS = 180_000;

const COPY = '.can-fail.spec.ts';
/**
 * The file of the changed copy of a test. The dots keep it apart from every test of a generator
 * (generator-rules.ts allows none in a name), so no session can write or run it.
 */
export const checkCopy = (test: string) => test.replace(/\.spec\.ts$/, COPY);

export type CanFail =
	/** The copy failed at the changed assertion, or passed with it; `line` is the changed value's. */
	| { outcome: 'fails' | 'passes'; line: number }
	/** Nothing is known: there was nothing to change, or the copy did not get that far. */
	| { outcome: 'unknown'; why: string };

const STATS = z.object({
	stats: z.object({ expected: z.number(), unexpected: z.number(), flaky: z.number() })
});
const LOCATION = z.object({ file: z.string(), line: z.number() });

/** Where the errors of a Playwright JSON report were raised. */
function errorLocations(node: unknown, found: z.infer<typeof LOCATION>[] = []) {
	if (Array.isArray(node)) for (const item of node) errorLocations(item, found);
	else if (node && typeof node === 'object')
		for (const [key, value] of Object.entries(node)) {
			const at = key === 'location' || key === 'errorLocation' ? LOCATION.safeParse(value) : null;
			if (at?.success) found.push(at.data);
			else errorLocations(value, found);
		}
	return found;
}

/**
 * What the run of a changed copy says, from Playwright's JSON report and how the run ended.
 * `changed` is the assertion that was changed, `copy` the file's name. A copy that failed
 * somewhere else says nothing: the page may not have loaded.
 */
export function verdict(
	report: unknown,
	status: number | null,
	changed: { line: number; first: number; last: number },
	copy: string
): CanFail {
	const stats = STATS.safeParse(report).data?.stats;
	if (!stats) return { outcome: 'unknown', why: 'the changed copy did not run' };
	if (stats.unexpected === 0 && stats.flaky === 0)
		return status === 0 && stats.expected > 0
			? { outcome: 'passes', line: changed.line }
			: { outcome: 'unknown', why: 'no test of the changed copy ran' };
	const lines = errorLocations(report)
		.filter((at) => basename(at.file) === basename(copy))
		.map((at) => at.line);
	if (lines.some((line) => line >= changed.first && line <= changed.last))
		return { outcome: 'fails', line: changed.line };
	return {
		outcome: 'unknown',
		why: `the changed copy failed, but not at the changed assertion in line ${changed.first}${lines.length > 0 ? ` (at line ${lines.join(', ')})` : ''}`
	};
}

/** How a command is run to its end: what it ended with, null when it was stopped. */
type Start = (
	run: { cmd: string; args: string[] },
	options: { cwd: string; env: Record<string, string>; limit: number; signal: AbortSignal }
) => Promise<number | null>;

/** Runs a command to its end, at most `limit` ms; it and all it started are stopped then. */
const finished: Start = (run, options) => {
	return new Promise((done) => {
		// A group of its own: the browser and its helpers end with it.
		const child = spawn(run.cmd, run.args, {
			cwd: options.cwd,
			env: options.env,
			stdio: 'ignore',
			detached: true
		});
		const stop = () => {
			try {
				if (child.pid) process.kill(-child.pid, 'SIGKILL');
			} catch {
				// Ended already.
			}
		};
		const timer = setTimeout(stop, options.limit);
		options.signal.addEventListener('abort', stop, { once: true });
		const end = (status: number | null) => {
			clearTimeout(timer);
			options.signal.removeEventListener('abort', stop);
			done(status);
		};
		child.once('error', () => {
			end(null);
		});
		child.once('close', (status) => {
			end(status);
		});
		if (options.signal.aborted) stop();
	});
};

export type CanFailRun = {
	/** The repository root, and the test from it: one that has just passed in the session. */
	root: string;
	test: string;
	/** The session's: its boundary, the environment its tests run with, project and folder. */
	boundary: Boundary;
	env: Record<string, string>;
	project: string;
	output: string;
	/** Stops the run with the session. */
	signal: AbortSignal;
	/** The record of unread code: called before the copy is written and after it is removed. */
	record: { before: (abs: string) => void; after: (abs: string) => void };
	limit?: number;
	/** In place of the real run, for tests. */
	start?: Start;
};

let checks = 0;

/** Runs the changed copy of a test inside the run boundary and says whether it failed. */
export async function canFail(o: CanFailRun): Promise<CanFail> {
	const code = readFileSync(resolve(o.root, o.test), 'utf8');
	// The gate ran this code; a write that landed since may have brought other code.
	const unfit = unfitToRun(code, o.test);
	if (unfit) return { outcome: 'unknown', why: unfit };
	const changed = breakLastAssertion(code);
	if (!changed)
		return { outcome: 'unknown', why: 'no assertion expects a text that could be changed' };
	const copy = checkCopy(o.test);
	const abs = resolve(o.root, copy);
	if (existsSync(abs)) return { outcome: 'unknown', why: `${copy} exists already` };
	const out = join(o.output, 'can-fail', String(++checks));
	const json = join(out, 'report.json');
	mkdirSync(out, { recursive: true });
	// Playwright reads a location as a pattern: this file, letter for letter.
	const location = copy
		.slice('sap-tests/'.length)
		.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
	const command = playwrightCommand([
		'test',
		location,
		'-c',
		resolve(TESTS_ROOT, 'playwright.config.ts'),
		`--project=${o.project}`,
		'--reporter=json',
		'--retries=0',
		'--workers=1',
		`--output=${join(out, 'results')}`
	]);
	o.record.before(abs);
	let status: number | null;
	try {
		writeFileSync(abs, changed.code);
		status = await (o.start ?? finished)(o.boundary.wrap(command.cmd, command.args), {
			cwd: TESTS_ROOT,
			env: { ...o.env, ...o.boundary.env, CI: '', PLAYWRIGHT_JSON_OUTPUT_NAME: json },
			limit: o.limit ?? CHECK_LIMIT_MS,
			signal: o.signal
		});
	} finally {
		rmSync(abs, { force: true });
		o.record.after(abs);
	}
	if (o.signal.aborted) return { outcome: 'unknown', why: 'the session was stopped' };
	let report: unknown;
	try {
		report = JSON.parse(readFileSync(json, 'utf8'));
	} catch {
		// No report: the run did not get as far as a test, or ran into its time limit.
	}
	return verdict(report, status, changed, copy);
}

/**
 * What follows from a check: the runs of the test with its result (none when nothing is known),
 * the line for the session's activity (as data), and what the generator is told. `ran` is the run that
 * passed; with a run left the generator corrects an assertion that checks nothing.
 */
export function checked(
	file: string,
	ran: GeneratorRuns,
	found: CanFail
): { ran?: GeneratorRuns; line: SessionLine; tell: string } {
	if (found.outcome === 'unknown')
		return {
			line: { kind: 'canFailUnknown', file, why: found.why },
			tell: `${file} passed. Whether it fails when its last expected value is changed could not be found out (${found.why}): say so in your report.`
		};
	const at = `the expected value in line ${found.line}`;
	if (found.outcome === 'fails')
		return {
			ran: { ...ran, canFail: true, canFailLine: found.line },
			line: { kind: 'canFail', file, line: found.line },
			tell: `${file} passed, and a copy of it with ${at} changed failed at that assertion, as it must.`
		};
	const left = MAX_RUNS - ran.runs;
	return {
		ran: { ...ran, canFail: false, canFailLine: found.line },
		line: { kind: 'cannotFail', file, line: found.line },
		tell: `${file} passed, and a copy of it with ${at} changed passed too: the last assertion does not check what the application shows. ${left > 0 ? `Make it check the result of the scenario on the page (a value the application produced, not one the test typed, and a control that is only there on success), keep every other assertion, write the file again and run it again (${left} of ${MAX_RUNS} runs left).` : 'It has no run left: leave it as it is and say in your report that its last assertion checks nothing.'}`
	};
}
