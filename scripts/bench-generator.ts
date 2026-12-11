// `bun run bench:generator`: the generator benchmark (bench/generator/README.md). For every
// scenario of the plans in bench/generator/plans it starts one generator session as the app does
// (src/lib/server/planner.ts), then scores the test it wrote: type check and linter, the app's
// quality check, one run, and a second run with the last expected value changed, which must fail.
//
//   TEST_APP_GENERATOR=on bun run bench:generator --label baseline
//   ... --only worklist          only scenarios whose id contains one of these (comma-separated)
//   ... --repeats 3              every scenario that often; each attempt is a session of its own
//   ... compare baseline,baseline-2 try,try-2
//                                two sides from saved results, each one label or several added up
//   ... plan <address> <flow>    let the planner write a new plan into bench/generator/plans
//
// Every session calls the model and costs money. The results go to .data/bench/<label>/; the
// written tests are moved there, so the next session cannot read them and the repository stays
// as it was. Do not start it while the app runs from this checkout: one AI session at a time.
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { ScenarioResult } from '../src/lib/server/generator-bench.ts';
import { refuseWithPasswords, run } from './bench-common.ts';

const root = resolve(import.meta.dir, '..');
const BENCH = join(root, 'bench/generator');
const PLANS = join(BENCH, 'plans');
const SPECS = join(root, 'sap-tests/specs');
/** A plan of the benchmark while a session reads it from sap-tests/specs. */
const PREFIX = 'bench-';
const SESSION_LIMIT_MS = 25 * 60_000;

/** Where the command was started: a folder given to `compare` is read from there. */
const start = process.cwd();
process.chdir(root);
// A data directory of its own: the record of unread code and the sessions of the benchmark are
// not the app's. Set before the app's modules load, which read it once.
process.env.TEST_APP_DATA_DIR ??= join(root, '.data/bench/app');

const planner = await import('../src/lib/server/planner.ts');
const bench = await import('../src/lib/server/generator-bench.ts');
const { listSpecs } = await import('../src/lib/server/specs.ts');
const { staticCheck } = await import('../src/lib/server/static-check.ts');

function option(name: string): string | undefined {
	const at = process.argv.indexOf(`--${name}`);
	return at === -1 ? undefined : process.argv[at + 1];
}

/** Waits until the session has ended; one that takes too long is stopped. */
async function ended(id: string) {
	const limit = Date.now() + SESSION_LIMIT_MS;
	for (;;) {
		const state = planner.planningState(id);
		if (!state) throw new Error(`The session ${id} has no state.`);
		if (state.status !== 'running') return state;
		if (Date.now() > limit) planner.stopPlanning(id);
		// oxlint-disable-next-line no-await-in-loop -- waiting is the point
		await sleep(2000);
	}
}

/** The address of each plan of the benchmark. */
function plans(): Record<string, string> {
	return z
		.record(z.string(), z.url())
		.parse(JSON.parse(readFileSync(join(BENCH, 'plans.json'), 'utf8')));
}

/**
 * Type check and linter for one written test, the same check the generator is told about after
 * each write (static-check.ts); what they found is kept beside the results.
 */
async function clean(file: string, out: string): Promise<boolean> {
	const check = await staticCheck(root, file);
	writeFileSync(
		join(out, 'static.txt'),
		check.checked
			? [`${check.findings.length} findings`, ...check.findings].join('\n')
			: `not checked: ${check.why}`
	);
	return check.checked && check.findings.length === 0;
}

/** The findings of the app's quality check for a test file (from sap-tests/tests). */
function issues(inTests: string): string[] {
	const spec = listSpecs().find((s) => s.file === inTests);
	if (!spec) return [];
	const steps = spec.tests.flatMap((t) => t.steps);
	return [spec, ...spec.tests, ...steps]
		.flatMap((part) => part.issues)
		.filter((issue) => issue.severity !== 'info')
		.map((issue) => issue.rule);
}

/** The session that runs now, and the plan copied into sap-tests/specs for it. */
let running: string | undefined;
let copiedPlan: string | undefined;

// Stopped by hand: leave nothing in sap-tests that the app would take for a plan or a test.
function stopped() {
	if (running) {
		planner.stopPlanning(running);
		for (const test of planner.generatedTests(running))
			rmSync(join(root, test.file), { force: true });
	}
	if (copiedPlan) rmSync(copiedPlan, { force: true });
	process.exit(130);
}
process.on('SIGINT', stopped);
process.on('SIGTERM', stopped);

/** One scenario: a session of the generator, then the score of what it wrote. */
async function scenario(
	planName: string,
	address: string,
	wanted: ReturnType<typeof bench.planScenarios>[number],
	out: string,
	attempt: number | undefined
): Promise<ScenarioResult> {
	const result: ScenarioResult = {
		id: `${planName.replace(/\.plan\.md$/, '')}#${wanted.number}`,
		title: wanted.title,
		...(attempt === undefined ? {} : { attempt }),
		written: false,
		plan: { steps: wanted.steps, expectations: wanted.expectations }
	};
	mkdirSync(out, { recursive: true });
	// The benchmark takes the place of the person who read the plan: the text as it is now.
	const plan = planner.planToRead(PREFIX + planName);
	if (!plan) return { ...result, error: `The plan ${PREFIX + planName} cannot be read.` };
	const started = await planner.startGenerating({
		plan: PREFIX + planName,
		hash: plan.hash,
		address,
		scenarios: `${wanted.number}. ${wanted.title}`
	});
	// A session that did not start (generator switched off, another session going) says nothing
	// about the generator: no result for it, and no further attempts that would end the same way.
	if (!started.ok) throw new Error(`The session for ${result.id} did not start: ${started.error}`);
	running = started.id;
	try {
		return await score(started.id, result, out);
	} finally {
		// Whatever happened: no written test stays in the repository, where the app would run it.
		for (const test of planner.generatedTests(started.id))
			rmSync(join(root, test.file), { force: true });
		running = undefined;
	}
}

/** Waits for the session, keeps its tests as the reader would, and scores the first of them. */
async function score(id: string, result: ScenarioResult, out: string): Promise<ScenarioResult> {
	const state = await ended(id);
	result.costUsd = state.costUsd;
	result.seconds =
		(Date.parse(state.finishedAt ?? new Date().toISOString()) - Date.parse(state.startedAt)) / 1000;
	writeFileSync(join(out, 'session.json'), JSON.stringify(state, null, '\t'));

	// The benchmark takes the place of the person who reads the tests: it keeps them, so the next
	// session may start. A write may still land for a few seconds after the session.
	let tests = planner.generatedTests(id);
	for (let i = 0; i < 30; i++) {
		tests = planner.generatedTests(id);
		const read = Object.fromEntries(tests.flatMap((t) => (t.hash ? [[t.file, t.hash]] : [])));
		const settled = planner.settleGenerated(id, 'kept', read);
		if (settled.ok) break;
		if (i === 29) throw new Error(`The session's tests cannot be settled: ${settled.error}`);
		// oxlint-disable-next-line no-await-in-loop -- a write may still land
		await sleep(2000);
	}
	const written = tests.filter((t) => t.code !== null);
	const test = written[0];
	if (!test?.code)
		return { ...result, error: state.error ?? `no test written (session ${state.status})` };
	result.written = true;
	if (written.length > 1) result.error = `${written.length} files written; the first is scored`;
	const file = test.file;
	const inTests = file.slice('sap-tests/tests/'.length);
	writeFileSync(join(out, basename(file)), test.code);
	result.shape = bench.testShape(test.code);
	result.clean = await clean(file, out);
	result.issues = issues(inTests);
	const first = run(join('tests', inTests), out, 'run');
	result.passed = first.passed;
	result.failure = first.failure;
	if (first.passed) {
		const broken = bench.breakLastAssertion(test.code);
		if (broken) {
			writeFileSync(join(root, file), broken.code);
			try {
				result.canFail = !run(join('tests', inTests), out, 'changed').passed;
			} finally {
				writeFileSync(join(root, file), test.code);
			}
		}
	}
	return result;
}

async function generate() {
	const label = option('label') ?? new Date().toISOString().slice(0, 16).replaceAll(/[:T]/g, '-');
	const only = option('only')?.split(',');
	const repeats = z.coerce
		.number()
		.int()
		.min(1)
		.max(10)
		.parse(option('repeats') ?? 1);
	const out = join(root, '.data/bench', label);
	mkdirSync(out, { recursive: true });
	const results: ScenarioResult[] = [];
	for (const [name, address] of Object.entries(plans())) {
		const text = readFileSync(join(PLANS, name), 'utf8');
		const inSpecs = join(SPECS, PREFIX + name);
		if (existsSync(inSpecs)) throw new Error(`${inSpecs} exists already; remove it first.`);
		copyFileSync(join(PLANS, name), inSpecs);
		copiedPlan = inSpecs;
		try {
			for (const wanted of bench.planScenarios(text)) {
				const id = `${name.replace(/\.plan\.md$/, '')}#${wanted.number}`;
				if (only && !only.some((part) => id.includes(part))) continue;
				for (let attempt = 1; attempt <= repeats; attempt++) {
					const nth = repeats === 1 ? undefined : attempt;
					console.log(`${id} ${wanted.title}${nth ? ` (${nth} of ${repeats})` : ''} ...`);
					const folder = join(out, id.replace('#', '-') + (nth ? `-${nth}` : ''));
					// oxlint-disable-next-line no-await-in-loop -- one AI session at a time
					const result = await scenario(name, address, wanted, folder, nth);
					results.push(result);
					console.log(
						`  written ${result.written}, clean ${result.clean}, passed ${result.passed}, can fail ${result.canFail}, $${(result.costUsd ?? 0).toFixed(2)}${result.error ? `, ${result.error}` : ''}`
					);
					writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, '\t'));
					writeFileSync(join(out, 'report.md'), bench.report(label, results));
				}
			}
		} finally {
			rmSync(inSpecs, { force: true });
			copiedPlan = undefined;
		}
	}
	console.log(`\n${bench.report(label, results)}\nResults: ${out}`);
}

/** A new plan for the benchmark, written by the planner as the app starts it. */
async function newPlan(address: string, flow: string) {
	const started = await planner.startPlanning({ address, flow });
	if (!started.ok) throw new Error(started.error);
	const state = await ended(started.id);
	console.log(state.report ?? state.error ?? state.status);
	if (!state.plan) throw new Error('The planner saved no plan.');
	const name = basename(state.plan);
	mkdirSync(PLANS, { recursive: true });
	renameSync(join(root, state.plan), join(PLANS, name));
	const all = existsSync(join(BENCH, 'plans.json')) ? plans() : {};
	writeFileSync(
		join(BENCH, 'plans.json'),
		`${JSON.stringify({ ...all, [name]: address }, null, '\t')}\n`
	);
	console.log(
		`Saved bench/generator/plans/${name} ($${(state.costUsd ?? 0).toFixed(2)}). Read and correct it before it counts.`
	);
}

const SAVED = z.array(
	z.looseObject({
		id: z.string(),
		title: z.string(),
		written: z.boolean(),
		clean: z.boolean().optional(),
		passed: z.boolean().optional(),
		costUsd: z.number().optional()
	})
);

// A label, or the folder of a run kept elsewhere (another checkout).
const folder = (name: string) =>
	name.includes('/') ? resolve(start, name) : join(root, '.data/bench', name);

/** One side of a comparison: the saved results of one label, or of several added up. */
function side(labels: string) {
	const names = labels.split(',');
	return {
		label: names.map((name) => basename(name)).join(' + '),
		results: names.flatMap((name) =>
			SAVED.parse(JSON.parse(readFileSync(join(folder(name), 'results.json'), 'utf8')))
		)
	};
}

if (process.argv[2] === 'compare') {
	const [before, after] = process.argv.slice(3);
	if (!before || !after)
		throw new Error('Usage: bench-generator.ts compare <label[,label…]> <label[,label…]>');
	console.log(bench.compare(side(before), side(after)));
} else if (process.argv[2] === 'plan') {
	const [address, flow] = process.argv.slice(3);
	if (!address || !flow) throw new Error('Usage: bench-generator.ts plan <address> <flow>');
	await newPlan(address, flow);
} else {
	await refuseWithPasswords('bench/generator/README.md');
	await generate();
}
// The app's modules keep timers and servers that would hold the process open.
process.exit(0);
