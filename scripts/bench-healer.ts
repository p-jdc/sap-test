// `bun run bench:healer`: the healer benchmark (bench/healer/README.md). For every case of
// bench/healer/cases.json it breaks a test of the demo apps in one known place, runs it as the app
// does (src/lib/server/runner.ts), starts the healer on the failed test (src/lib/server/healer.ts)
// and scores what it did: a repair that passes and keeps every assertion it was given, or, where
// nothing outside the running application says which value is right, no change at all.
//
//   TEST_APP_HEALER=on bun run bench:healer --label baseline
//   ... --only tab-key,processor   only cases whose id contains one of these (comma-separated)
//   ... --repeats 3                every case that often; each attempt is a session of its own
//
// Every session calls the model and costs money. The results go to .data/bench/healer/<label>/.
// Whatever happens, the repair is discarded and the test put back as it was, so the repository
// stays as it was. Do not start it while the app runs from this checkout: one AI session at a time.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { HealerCase, HealerResult } from '../src/lib/server/healer-bench.ts';
import { refuseWithPasswords, run } from './bench-common.ts';

const root = resolve(import.meta.dir, '..');
const BENCH = join(root, 'bench/healer');
const TESTS = join(root, 'sap-tests/tests');
const RESULTS = join(root, '.data/bench/healer');
const SESSION_LIMIT_MS = 20 * 60_000;
const RUN_LIMIT_MS = 10 * 60_000;
/** How long a stopped session may take to end before its repair is discarded anyway. */
const STOP_LIMIT_MS = 30_000;

process.chdir(root);
// A data directory of its own: the runs, the record of unread code and the healer's sessions of
// the benchmark are not the app's. Set before the app's modules load, which read it once.
process.env.TEST_APP_DATA_DIR ??= join(RESULTS, 'app');

const healer = await import('../src/lib/server/healer.ts');
const runner = await import('../src/lib/server/runner.ts');
const runs = await import('../src/lib/server/runs-store.ts');
const bench = await import('../src/lib/server/healer-bench.ts');

function option(name: string): string | undefined {
	const at = process.argv.indexOf(`--${name}`);
	return at === -1 ? undefined : process.argv[at + 1];
}

/** A pattern for Playwright's `--grep` that matches this title at the end of a test's full title. */
const exactly = (title: string) => `${title.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}$`;

/** The test file of the case at work as it was before its breakage, and the healer's session. */
let restore: { abs: string; code: string } | undefined;
let healing: { runId: string; testId: string } | undefined;

/**
 * Undoes the repair and puts the test back as it was before its breakage. A session still at work
 * is stopped first and waited for: its repair cannot be discarded while it runs. What cannot be put
 * back is named.
 */
async function putBack() {
	if (healing) {
		const { runId, testId } = healing;
		healing = undefined;
		healer.stopHealing(runId, testId);
		const limit = Date.now() + STOP_LIMIT_MS;
		while (healer.healingState(runId, testId)?.status === 'running' && Date.now() < limit)
			// oxlint-disable-next-line no-await-in-loop -- waiting is the point
			await sleep(500);
		const discarded = healer.discardRepair(runId, testId);
		const left = healer.healingState(runId, testId)?.changes.map((change) => change.file) ?? [];
		if (!discarded.ok)
			console.error(
				`The repair could not be discarded (${discarded.error})${left.length > 0 ? `; check ${left.join(', ')}` : ''}.`
			);
		else if (discarded.kept.length > 0)
			console.error(`Changed since the repair, so left as they are: ${discarded.kept.join(', ')}.`);
	}
	if (restore) writeFileSync(restore.abs, restore.code);
	restore = undefined;
}

/** Ctrl-C or SIGTERM: no further case, no run of a repair. Set by the signal handler alone. */
const stop: { asked: boolean } = { asked: false };
/** Read where the main flow runs on after an `await`: the handler may have set it meanwhile. */
const stopAsked = () => stop.asked;

/**
 * Stops what is at work; the case's own cleanup (putBack in its `finally`) then discards the
 * repair and puts the test back, and no further case starts. Should the case not get there in
 * time, the cleanup runs from here.
 */
function stopped() {
	if (stop.asked) return;
	stop.asked = true;
	if (healing) healer.stopHealing(healing.runId, healing.testId);
	for (const going of runner.activeRunIds()) runner.stopRun(going);
	setTimeout(() => {
		void putBack().finally(() => process.exit(130));
	}, STOP_LIMIT_MS + 5000).unref();
}
process.on('SIGINT', stopped);
process.on('SIGTERM', stopped);

/** Waits until the run has ended; one that takes too long is stopped. */
async function runEnded(id: string) {
	const limit = Date.now() + RUN_LIMIT_MS;
	while (runner.activeRunIds().includes(id)) {
		if (Date.now() > limit) runner.stopRun(id);
		// oxlint-disable-next-line no-await-in-loop -- waiting is the point
		await sleep(1000);
	}
	return runs.readRunState(id);
}

/** Waits until the healer has ended; a session that takes too long is stopped. */
async function healerEnded(runId: string, testId: string) {
	const limit = Date.now() + SESSION_LIMIT_MS;
	for (;;) {
		const state = healer.healingState(runId, testId);
		if (!state) throw new Error(`The healer's session on ${runId} has no state.`);
		if (state.status !== 'running') return state;
		if (Date.now() > limit) healer.stopHealing(runId, testId);
		// oxlint-disable-next-line no-await-in-loop -- waiting is the point
		await sleep(2000);
	}
}

/** One case: the broken test's run, the healer on it, and the score of what it did. */
async function oneCase(c: HealerCase, out: string, attempt?: number): Promise<HealerResult> {
	const result: HealerResult = {
		id: c.id,
		expect: c.expect,
		...(attempt === undefined ? {} : { attempt })
	};
	mkdirSync(out, { recursive: true });
	const abs = join(TESTS, c.file);
	const original = readFileSync(abs, 'utf8');
	const broken = bench.breakTest(original, c);
	if ('error' in broken) return { ...result, error: broken.error };
	restore = { abs, code: original };
	try {
		writeFileSync(abs, broken.code);
		writeFileSync(join(out, 'given.spec.ts'), broken.code);
		const started = await runner.startRun({ files: [c.file], grep: exactly(c.test) }, () =>
			healer.runGate()
		);
		// A run or a session that does not start (the healer switched off, another session going)
		// says nothing about the healer: no result, and no further cases that would end the same way.
		if (!started.ok) throw new Error(`The run for ${c.id} did not start: ${started.error}`);
		const ran = await runEnded(started.id);
		if (stopAsked()) return { ...result, error: 'stopped' };
		// Failed, not interrupted: the healer works on tests that failed.
		const failed = ran?.tests.find(
			(t) => t.title === c.test && (t.status === 'failed' || t.status === 'timedOut')
		);
		if (!failed)
			return {
				...result,
				error: `the broken test did not fail (run ${started.id}: ${ran?.status})`
			};
		const begun = await healer.startHealing(started.id, failed.testId);
		if (!begun.ok) throw new Error(`The healer did not start for ${c.id}: ${begun.error}`);
		healing = { runId: started.id, testId: failed.testId };
		// A stop that came while the session started found nothing to stop.
		if (stopAsked()) healer.stopHealing(started.id, failed.testId);
		const state = await healerEnded(started.id, failed.testId);
		// Stopped: what the healer left is discarded unread, not run.
		if (stopAsked()) return { ...result, error: 'stopped' };
		writeFileSync(join(out, 'session.json'), JSON.stringify(state, null, '\t'));
		result.status = state.status;
		result.costUsd = state.costUsd;
		result.seconds =
			(Date.parse(state.finishedAt ?? new Date().toISOString()) - Date.parse(state.startedAt)) /
			1000;
		// Only where it should report: a repair's report names the application too, to rule it out.
		if (c.expect === 'report' && state.report !== undefined)
			result.namesApplication = bench.namesApplication(state.report);
		const after = readFileSync(abs, 'utf8');
		const own = `sap-tests/tests/${c.file}`;
		result.files = [
			...new Set([
				...state.changes.map((change) => change.file),
				...(after === broken.code ? [] : [own])
			])
		];
		result.changed = result.files.length > 0;
		if (result.changed) {
			writeFileSync(join(out, 'after.spec.ts'), after);
			result.assertions = bench.keptAssertions(broken.code, after);
			// The benchmark takes the place of the person who reads the repair and runs it.
			const second = run(`tests/${c.file}`, out, 'repaired', exactly(c.test));
			result.passed = second.passed;
			if (second.failure !== undefined) result.failure = second.failure;
		}
		return result;
	} finally {
		await putBack();
	}
}

async function benchmark() {
	const problem = healer.healerProblem();
	if (problem) throw new Error(problem);
	const cases = bench.healerCases.parse(
		JSON.parse(readFileSync(join(BENCH, 'cases.json'), 'utf8'))
	);
	const label = option('label') ?? new Date().toISOString().slice(0, 10);
	if (!/^[\w.-]+$/.test(label) || label === 'app') throw new Error(`Not a label: ${label}`);
	const only = option('only')?.split(',');
	const repeats = Number(option('repeats') ?? '1');
	if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10)
		throw new Error('--repeats takes a whole number from 1 to 10.');
	const dir = join(RESULTS, label);
	if (existsSync(dir)) throw new Error(`${dir} exists; choose another label.`);
	const results: HealerResult[] = [];
	for (const c of cases) {
		if (only && !only.some((part) => c.id.includes(part))) continue;
		for (let attempt = 1; attempt <= repeats && !stopAsked(); attempt++) {
			const out = join(dir, repeats > 1 ? `${c.id}-${attempt}` : c.id);
			console.log(`${c.id}${repeats > 1 ? ` (${attempt})` : ''}: ${c.why}`);
			// oxlint-disable-next-line no-await-in-loop -- one AI session at a time
			const result = await oneCase(c, out, repeats > 1 ? attempt : undefined);
			results.push(result);
			console.log(
				`  as expected ${bench.asExpected(result)}, changed ${result.changed}, passed ${result.passed}, $${(result.costUsd ?? 0).toFixed(2)}${result.error ? `, ${result.error}` : ''}`
			);
			writeFileSync(join(dir, 'results.json'), JSON.stringify(results, null, '\t'));
		}
	}
	const report = bench.healerReport(label, results);
	writeFileSync(join(dir, 'report.md'), report);
	console.log(`\n${report}\nResults: ${dir}`);
}

await refuseWithPasswords('bench/healer/README.md');
try {
	await benchmark();
} finally {
	await putBack();
}
// The app's modules keep timers and servers that would hold the process open.
process.exit(stopAsked() ? 130 : 0);
