// The type check and the linter on one test file the generator wrote, so that it is told what they
// find and corrects it before a person reads the test. Neither runs the test's code: tsc reads the
// test project, oxlint lints the one file with the rules for SAP tests (sap-tests/.oxlintrc.json).
// So it works with and without the run boundary.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { typeErrors } from './generator-bench.js';
import { childEnv } from './node-cli.js';

/** How long each of the two may take. */
const STATIC_LIMIT_MS = 60_000;
/** At most this many findings are passed on; the rest are counted. */
const MAX_FINDINGS = 20;
/** A finding longer than this is cut. */
const MAX_FINDING_LENGTH = 400;

export type StaticCheck = { checked: true; findings: string[] } | { checked: false; why: string };

type Ended = { status: number | null; stdout: string; stderr: string; error?: string };

/** The child gets a path to find node and its home, and none of the app's settings. */
function toolEnv(): NodeJS.ProcessEnv {
	const kept = childEnv();
	return {
		PATH: kept.PATH,
		...(kept.HOME ? { HOME: kept.HOME } : {}),
		...(kept.TMPDIR ? { TMPDIR: kept.TMPDIR } : {})
	};
}

function ended(
	cmd: string,
	args: readonly string[],
	o: { root: string; signal?: AbortSignal; limit: number }
): Promise<Ended> {
	return new Promise((done) => {
		execFile(
			cmd,
			args,
			{
				cwd: o.root,
				env: toolEnv(),
				timeout: o.limit,
				maxBuffer: 10 * 1024 * 1024,
				encoding: 'utf8',
				...(o.signal ? { signal: o.signal } : {})
			},
			(error, stdout, stderr) => {
				if (!error) {
					done({ status: 0, stdout, stderr });
					return;
				}
				// A number is the exit code of a run that ended; anything else (not found, stopped,
				// out of time) means it did not check.
				const status = typeof error.code === 'number' ? error.code : null;
				done({
					status,
					stdout,
					stderr,
					...(status === null
						? { error: error.killed ? `stopped after ${o.limit / 1000} s` : error.message }
						: {})
				});
			}
		);
	});
}

function cut(line: string): string {
	return line.length > MAX_FINDING_LENGTH ? `${line.slice(0, MAX_FINDING_LENGTH)}…` : line;
}

/** Why a tool gave no answer that can be read: its error, or the end of what it wrote. */
function silence(tool: string, run: Ended): string {
	const said = (run.error ?? `${run.stderr}\n${run.stdout}`).trim().split('\n').at(-1) ?? '';
	return `${tool} ${run.error ? 'did not run' : `ended with ${run.status}`}${said ? `: ${cut(said)}` : ''}`;
}

/**
 * Type check and linter for `file` (relative to `root`, as `sap-tests/tests/…`). The whole test
 * project is type-checked, and only this file's errors count. A tool that is not installed (a
 * server without the development packages), runs out of time or fails without naming the file
 * leaves it unchecked.
 */
export async function staticCheck(
	root: string,
	file: string,
	o: { signal?: AbortSignal; limit?: number } = {}
): Promise<StaticCheck> {
	const limit = o.limit ?? STATIC_LIMIT_MS;
	const bin = (name: string) => resolve(root, 'node_modules', '.bin', name);
	const run = { root, limit, ...(o.signal ? { signal: o.signal } : {}) };
	const [types, lint] = await Promise.all([
		ended(bin('tsc'), ['-p', 'sap-tests', '--noEmit', '--pretty', 'false'], run),
		ended(bin('oxlint'), ['--type-aware', '--deny-warnings', '--format', 'unix', file], run)
	]);
	const typeFound = types.status === 0 ? [] : typeErrors(types.stdout, file);
	// A type check that failed without an error of any file in the usual form proves nothing.
	if (types.status !== 0 && !/\(\d+,\d+\): error TS/.test(types.stdout))
		return { checked: false, why: silence('The type check', types) };
	const lintFound =
		lint.status === 0 ? [] : lint.stdout.split('\n').filter((line) => line.startsWith(`${file}:`));
	if (lint.status !== 0 && lintFound.length === 0)
		return { checked: false, why: silence('The linter', lint) };
	return { checked: true, findings: [...typeFound, ...lintFound] };
}

/**
 * What follows from a check: the line for the session's activity, and what the generator is told.
 * It is told in every case, so that it does not wait for an answer that does not come. `runs`:
 * whether it can run its tests in this session.
 */
export function staticTold(
	file: string,
	check: StaticCheck,
	runs: boolean
): { note: string; tell: string } {
	if (!check.checked)
		return {
			note: `${file}: not type-checked and linted (${check.why})`,
			tell: `The app could not type-check and lint ${file}: ${check.why}.`
		};
	const n = check.findings.length;
	if (n === 0)
		return {
			note: `${file}: the type check and the linter found nothing`,
			tell: `The type check and the linter found nothing in ${file}.`
		};
	const shown = check.findings.slice(0, MAX_FINDINGS).map((line) => `- ${cut(line)}`);
	if (n > MAX_FINDINGS) shown.push(`- and ${n - MAX_FINDINGS} more`);
	return {
		note: `${file}: the type check and the linter found ${n} ${n === 1 ? 'problem' : 'problems'}`,
		tell: [
			`The type check (tsc) and the linter (oxlint, with the rules for SAP tests) found ${n} ${n === 1 ? 'problem' : 'problems'} in ${file}:`,
			...shown,
			`Correct ${n === 1 ? 'it' : 'them'} by writing the whole file again${runs ? ', before you run it' : ''}, without removing or weakening an assertion.`
		].join('\n')
	};
}
