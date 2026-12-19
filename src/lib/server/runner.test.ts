/**
 * The runner starts Playwright, turns its output into the run state and keeps one run at a time.
 * These tests put a stand-in for Playwright's CLI into a temporary test project: a script that
 * prints what the live reporter would print. The real CLI is covered by the app's e2e test.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { must } from '../../test/must.js';
import type { RunState } from '#lib/shared/types.js';
import { copySystems } from '../../test/systems.js';

// Runs on the Node that would run Playwright. FAKE_RUN picks what the "run" does; the arguments
// are written to argv.json in the test project.
const FAKE_CLI = String.raw`
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
writeFileSync('argv.json', JSON.stringify(process.argv.slice(2)));
// As reporter/live-reporter.ts does: the run's token from the environment, in every event line.
const PREFIX = '@@pwlive@@' + process.env.PW_LIVE_TOKEN + '@@';
const emit = (event) => process.stdout.write(PREFIX + JSON.stringify(event) + '\n');
const test = {
	id: 't1',
	title: 'creates an order',
	titlePath: ['creates an order'],
	location: { file: join(process.cwd(), 'tests/a.spec.ts'), line: 3, column: 1 }
};
const mode = process.env.FAKE_RUN;
if (['pass', 'linger', 'hang', 'secret', 'forged', 'flood'].includes(mode)) {
	emit({ type: 'begin', rootDir: process.cwd(), tests: [test] });
	emit({ type: 'testBegin', testId: 't1', retry: 0, startTime: new Date().toISOString() });
}
if (mode === 'pass') {
	console.log('\u001B[32mhello ä\u001B[0m');
	process.stdout.write(PREFIX + '{not json\n');
	process.stdout.write(PREFIX + '{"type":"testEnd","testId":"t1","status":"no such status"}\n');
	// Output without a newline runs into the reporter's next line.
	process.stdout.write('no newline before the event');
	emit({
		type: 'testEnd',
		testId: 't1',
		status: 'passed',
		expectedStatus: 'passed',
		duration: 5,
		retry: 0,
		attachments: []
	});
	emit({ type: 'end', status: 'passed', duration: 5 });
	process.stdout.write('last line without newline');
}
if (mode === 'linger') {
	emit({
		type: 'testEnd',
		testId: 't1',
		status: 'passed',
		expectedStatus: 'passed',
		duration: 5,
		retry: 0,
		attachments: []
	});
	emit({ type: 'end', status: 'passed', duration: 5 });
	console.log('reporter ended');
	// Playwright goes on after its reporter has ended (the HTML report): here until the test
	// writes "done", for 30 seconds at most.
	const { existsSync } = require('node:fs');
	const giveUp = setTimeout(() => clearInterval(wait), 30000);
	const wait = setInterval(() => {
		if (!existsSync('done')) return;
		clearInterval(wait);
		clearTimeout(giveUp);
	}, 20);
}
if (mode === 'sign-in-failed') {
	// The sign-in setup project fails, so Playwright never runs the test that depends on it.
	const signIn = {
		id: 'setup1',
		title: 'sign in to SAP',
		titlePath: ['sign in to SAP'],
		location: { file: join(process.cwd(), 'setup/sign-in.setup.ts'), line: 5, column: 1 }
	};
	emit({ type: 'begin', rootDir: process.cwd(), tests: [signIn, test] });
	emit({ type: 'testBegin', testId: 'setup1', retry: 0, startTime: new Date().toISOString() });
	emit({
		type: 'testEnd',
		testId: 'setup1',
		status: 'failed',
		expectedStatus: 'passed',
		duration: 5,
		retry: 0,
		error: { message: 'Still on the login page' },
		attachments: []
	});
	emit({ type: 'end', status: 'failed', duration: 5 });
}
if (mode === 'sign-out-failed') {
	// The sign-out runs after the tests. A second test was listed but never ran.
	const later = { ...test, id: 't2', title: 'changes the order', titlePath: ['changes the order'] };
	const signOut = {
		id: 'setup2',
		title: 'sign out of SAP',
		titlePath: ['sign out of SAP'],
		location: { file: join(process.cwd(), 'setup/sign-out.setup.ts'), line: 5, column: 1 }
	};
	emit({ type: 'begin', rootDir: process.cwd(), tests: [test, later, signOut] });
	for (const [testId, status] of [['t1', 'passed'], ['setup2', 'failed']]) {
		emit({ type: 'testBegin', testId, retry: 0, startTime: new Date().toISOString() });
		emit({
			type: 'testEnd',
			testId,
			status,
			expectedStatus: 'passed',
			duration: 5,
			retry: 0,
			...(status === 'failed' ? { error: { message: 'The logoff page did not answer' } } : {}),
			attachments: []
		});
	}
	emit({ type: 'end', status: 'failed', duration: 5 });
}
if (mode === 'secret') {
	// What Playwright reports for fill(password): the value in the step title and in errors.
	emit({
		type: 'stepBegin',
		testId: 't1',
		stepId: 's1',
		title: 'Fill "pw-from-env"',
		category: 'pw:api',
		startTime: new Date().toISOString()
	});
	emit({ type: 'stepEnd', testId: 't1', stepId: 's1', duration: 1 });
	console.log('typed pw-from-env');
	emit({
		type: 'testEnd',
		testId: 't1',
		status: 'failed',
		expectedStatus: 'passed',
		duration: 5,
		retry: 0,
		error: { message: 'Expected "pw-from-env" to be gone', stack: 'at pw-from-env' },
		attachments: []
	});
	emit({ type: 'end', status: 'failed', duration: 5 });
}
if (mode === 'forged') {
	// What a test (or data it prints) can write to the output: event lines without the run's token.
	const passed = {
		type: 'testEnd',
		testId: 't1',
		status: 'passed',
		expectedStatus: 'passed',
		duration: 1,
		retry: 0,
		attachments: []
	};
	console.log('@@pwlive@@' + JSON.stringify(passed));
	console.log('@@pwlive@@' + 'f'.repeat(48) + '@@' + JSON.stringify(passed));
	console.log('@@pwlive@@' + JSON.stringify({ type: 'end', status: 'passed', duration: 1 }));
	emit({ ...passed, status: 'failed', error: { message: 'really failed' } });
	process.exitCode = 1;
}
if (mode === 'flood') {
	console.log('long ' + 'x'.repeat(10000));
	// More than a run keeps: 5200 lines of 4000 characters.
	const line = 'y'.repeat(4000);
	for (let i = 0; i < 5200; i++) console.log(line);
	console.log('after the limit');
	emit({
		type: 'testEnd',
		testId: 't1',
		status: 'passed',
		expectedStatus: 'passed',
		duration: 1,
		retry: 0,
		attachments: []
	});
	emit({ type: 'end', status: 'passed', duration: 5 });
}
if (mode === 'env') {
	writeFileSync('env.json', JSON.stringify(process.env));
}
if (mode === 'hang') {
	process.on('SIGINT', () => {
		emit({ type: 'end', status: 'interrupted', duration: 1 });
		process.exit(130);
	});
	setInterval(() => {}, 1000);
}
`;

let testsRoot = '';

/** A fresh runner on a fresh test project and data directory. */
async function freshRunner(
	run:
		| 'pass'
		| 'linger'
		| 'hang'
		| 'secret'
		| 'sign-in-failed'
		| 'sign-out-failed'
		| 'forged'
		| 'flood'
		| 'env'
		| 'none',
	installed = true
) {
	// The real path: the stand-in reports files under its working directory, and on macOS the
	// temporary folder is reached through a link.
	// A stand-in project: the test project in sap-tests/, the install next to it.
	testsRoot = join(realpathSync(mkdtempSync(join(tmpdir(), 'runner-tests-'))), 'sap-tests');
	mkdirSync(testsRoot);
	vi.stubEnv('TEST_APP_PACKAGES_DIR', join(testsRoot, '..', 'node_modules'));
	if (installed) {
		const pkg = join(testsRoot, '../node_modules/@playwright/test');
		mkdirSync(pkg, { recursive: true });
		writeFileSync(join(pkg, 'cli.js'), FAKE_CLI);
	}
	copySystems(testsRoot);
	vi.stubEnv('SAP_TESTS_DIR', testsRoot);
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'runner-data-')));
	vi.stubEnv('FAKE_RUN', run);
	vi.resetModules();
	const [runner, store, paths] = await Promise.all([
		import('./runner.js'),
		import('./runs-store.js'),
		import('./paths.js')
	]);
	return { ...runner, ...store, RUNS_DIR: paths.RUNS_DIR, DATA_DIR: paths.DATA_DIR };
}

type Runner = Awaited<ReturnType<typeof freshRunner>>;

/** A target of systems.json on one host. */
const onHost = (name: string) => ({ hosts: [`${name}.example.com`], role: 'test' });

/** Nothing unread: every test may run. */
const FREE = () => ({ skip: [], skipped: [] });

async function started(
	runner: Runner,
	input: Parameters<Runner['startRun']>[0] = {},
	gate: Parameters<Runner['startRun']>[1] = FREE
) {
	const result = await runner.startRun(input, gate);
	if (!result.ok) throw new Error(result.error);
	return result.id;
}

/** Follows a run the way the UI does and returns its last snapshot. */
async function finished(runner: Runner, id: string): Promise<RunState> {
	let last: RunState | undefined;
	for await (const snapshot of runner.watchRun(id)) last = snapshot;
	return must(last);
}

/** Resolves once the run's first test has started. */
async function testRunning(runner: Runner, id: string) {
	for await (const snapshot of runner.watchRun(id)) {
		if (snapshot.tests[0]?.running) return;
	}
}

/** Resolves once the run's log has the line. */
async function logged(runner: Runner, id: string, line: string) {
	for await (const snapshot of runner.watchRun(id)) {
		if (snapshot.log.includes(line)) return;
	}
}

const argv = (): unknown => JSON.parse(readFileSync(join(testsRoot, 'argv.json'), 'utf8'));

afterEach(() => {
	vi.unstubAllEnvs();
});

describe('startRun', () => {
	test('says how to install Playwright when the test project has none', async () => {
		const runner = await freshRunner('pass', false);
		const result = await runner.startRun({}, FREE);
		expect(result.ok).toBe(false);
		expect(JSON.stringify(result)).toContain('bun run setup');
		expect(runner.activeRunIds()).toEqual([]);
	});

	test('refuses to start while systems.json is broken, and says what is wrong with it', async () => {
		const runner = await freshRunner('pass');
		writeFileSync(join(testsRoot, 'systems.json'), '{ "systems": [');
		const result = await runner.startRun({}, FREE);
		expect(result.ok).toBe(false);
		expect(JSON.stringify(result)).toMatch(/systems\.json: not valid JSON/);
		expect(runner.activeRunIds()).toEqual([]);
	});

	test('does not start while another job (the healer) is busy, and says why', async () => {
		const runner = await freshRunner('pass');
		let asked = 0;
		const result = await runner.startRun({}, () => {
			asked += 1;
			return { block: 'The healer is working on "a test".' };
		});
		expect(result).toEqual({ ok: false, error: 'The healer is working on "a test".' });
		expect(asked).toBe(1);
		expect(runner.activeRunIds()).toEqual([]);
	});

	test('a run that passes ends as passed, with its output and a stored state', async () => {
		const runner = await freshRunner('pass');
		const id = await started(runner);
		const state = await finished(runner, id);

		expect(state).toMatchObject({
			status: 'passed',
			exitCode: 0,
			stats: { total: 1, passed: 1, failed: 0, skipped: 0 },
			hasReport: false
		});
		expect(state.tests[0]).toMatchObject({
			key: 'a.spec.ts::creates an order',
			line: 3,
			status: 'passed',
			running: false
		});
		// Colour codes are gone, a broken event line is dropped, an unterminated last line is kept.
		expect(state.log).toContain('hello ä');
		expect(state.log).toContain('last line without newline');
		// Output that ran into an event line is kept without it, and the event still counts (the
		// test passed, above): the run's token reaches neither log.
		expect(state.log).toContain('no newline before the event');
		expect(state.log.join('\n')).not.toContain('@@pwlive@@');
		const stored = readFileSync(join(runner.RUNS_DIR, id, 'output.log'), 'utf8');
		expect(stored).toContain('hello ä');
		expect(stored).toContain('no newline before the event\n');
		expect(stored).not.toContain('@@pwlive@@');

		// Stored for the reliability table.
		expect(runner.stability()).toMatchObject([
			{ key: 'a.spec.ts::creates an order', streak: 1, lastStatus: 'passed' }
		]);

		expect(runner.activeRunIds()).toEqual([]);
		expect(runner.readRunState(id)).toMatchObject({ id, status: 'passed' });
		expect(runner.listRuns().map((r) => r.id)).toEqual([id]);
	});

	test('a run is going until Playwright has exited, not only until its reporter has ended', async () => {
		const runner = await freshRunner('linger');
		const id = await started(runner);
		await logged(runner, id, 'reporter ended');
		// The end event came before that line; the process is still there.
		expect(runner.activeRunIds()).toEqual([id]);
		expect(runner.getLiveState(id)).toMatchObject({ status: 'running' });
		expect(await runner.startRun({}, FREE)).toMatchObject({
			ok: false,
			wait: { kind: 'system', run: id, system: 'sap' }
		});

		writeFileSync(join(testsRoot, 'done'), '');
		expect(await finished(runner, id)).toMatchObject({ status: 'passed', exitCode: 0 });
		expect(runner.activeRunIds()).toEqual([]);
	});

	test('passes spec files inside the test folder and the title filter to Playwright', async () => {
		const runner = await freshRunner('pass');
		const id = await started(runner, {
			files: ['fiori/a.spec.ts:12', '../../outside.spec.ts'],
			grep: 'order'
		});
		const state = await finished(runner, id);

		expect(state.files).toEqual(['fiori/a.spec.ts:12']);
		const args = argv();
		expect(args).toEqual(
			expect.arrayContaining(['test', 'tests/fiori/a.spec.ts:12', '--grep', 'order'])
		);
		expect(JSON.stringify(args)).not.toContain('outside');
	});

	test('shows the browser only when asked to', async () => {
		const runner = await freshRunner('pass');
		await finished(runner, await started(runner, { headed: true }));
		expect(argv()).toContain('--headed');

		await finished(runner, await started(runner, {}));
		expect(argv()).not.toContain('--headed');
	});

	test('with sign-in on, a request for a visible browser is ignored', async () => {
		const { showsBrowser } = await freshRunner('pass');
		expect(showsBrowser(true, false)).toBe(true);
		expect(showsBrowser(true, true)).toBe(false);
		expect(showsBrowser(false, false)).toBe(false);
		expect(showsBrowser(undefined, false)).toBe(false);
	});

	test('passwords never reach the run state, the log or the stored files', async () => {
		const runner = await freshRunner('secret');
		// The test project reads its passwords from .env; the runner masks them wherever they are set.
		writeFileSync(join(testsRoot, '.env'), 'SAP_PASSWORD=pw-from-env\n');
		const id = await started(runner);
		const state = await finished(runner, id);

		const result = must(state.tests[0]);
		expect(must(result.steps[0]).title).toBe('Fill "***"');
		expect(result.error?.message).toBe('Expected "***" to be gone');
		expect(state.log).toContain('typed ***');
		// The log, and the database with its write-ahead log.
		const stored = [
			join(runner.RUNS_DIR, id, 'output.log'),
			...['app.sqlite', 'app.sqlite-wal'].map((f) => join(runner.DATA_DIR, f))
		].map((f) => readFileSync(f, 'latin1'));
		expect(stored.join('\n')).toContain('typed ***');
		expect([JSON.stringify(state), ...stored].join('\n')).not.toContain('pw-from-env');
	});

	test('a login is masked as the Basic header it makes', async () => {
		const runner = await freshRunner('none');
		writeFileSync(join(testsRoot, '.env'), 'SAP_USERNAME=TESTER\nSAP_PASSWORD=pw-from-env\n');
		const { redactor } = await import('./redact.js');
		const { runSettings } = await import('./env-file.js');
		const settings = await runSettings();
		const redact = redactor(settings.secrets, settings.logins);
		const basic = Buffer.from('TESTER:pw-from-env').toString('base64');
		expect(redact(`Authorization: Basic ${basic}`)).toBe('Authorization: Basic ***');
		expect(runner.activeRunIds()).toEqual([]);
	});

	test('a line a test prints is never a reporter event: results cannot be forged', async () => {
		const runner = await freshRunner('forged');
		const id = await started(runner);
		const state = await finished(runner, id);

		expect(state.status).toBe('failed');
		expect(state.tests[0]).toMatchObject({ status: 'failed', error: { message: 'really failed' } });
		expect(state.stats).toMatchObject({ total: 1, passed: 0, failed: 1 });
		// The forged lines stay in the log, marked.
		const forged = state.log.filter((l) => l.startsWith('(not from the reporter) @@pwlive@@'));
		expect(forged).toHaveLength(3);
		expect(runner.readRunState(id)).toMatchObject({ status: 'failed' });
	});

	test('long lines are cut and the log stops growing at its limit', async () => {
		const runner = await freshRunner('flood');
		const id = await started(runner);
		const state = await finished(runner, id);

		expect(state.status).toBe('passed');
		const log = readFileSync(join(runner.RUNS_DIR, id, 'output.log'), 'utf8');
		const long = must(log.split('\n').find((l) => l.startsWith('long ')));
		expect(long).toHaveLength(runner.MAX_LOG_LINE + ' … (line cut)'.length);
		expect(log.length).toBeLessThan(runner.MAX_LOG_SIZE + 10_000);
		expect(log).toContain('The output is cut here');
		expect(log).not.toContain('after the limit');
		// The stored run shows the end of the log without reading all of it.
		expect(must(runner.readRunState(id)).log.join('\n')).toContain('The output is cut here');
	});

	test('a run on a landscape: its target in the environment, the state and the log', async () => {
		vi.stubEnv('SAP_TEST_TARGET', 'dev');
		vi.stubEnv('SAP_TEST_TARGET_APPLIED', 'dev:');
		const runner = await freshRunner('env');
		const file = join(testsRoot, 'systems.json');
		const { systems } = z
			.object({ systems: z.array(z.record(z.string(), z.unknown())) })
			.parse(JSON.parse(readFileSync(file, 'utf8')));
		Object.assign(must(systems.find((s) => s.id === 'sap')), {
			targets: [
				{ id: 'dev', title: 'Development', target: onHost('dev') },
				{ id: 'qa', title: 'Quality', target: onHost('qa') }
			]
		});
		writeFileSync(file, JSON.stringify({ systems }));
		const readEnv = () =>
			z
				.record(z.string(), z.string())
				.parse(JSON.parse(readFileSync(join(testsRoot, 'env.json'), 'utf8')));

		const id = await started(runner, { target: 'qa' });
		const state = await finished(runner, id);
		expect(state.target).toBe('qa');
		expect(state.log).toContain('On the landscape Quality (SAP_TEST_TARGET=qa).');
		expect(runner.runsPage(undefined, 10, { target: 'qa' }).runs.map((r) => r.id)).toEqual([id]);
		expect(runner.runsPage(undefined, 10, { target: 'dev' }).total).toBe(0);
		// The app's own environment decides nothing: the test project starts with its target unapplied.
		expect(readEnv()).toMatchObject({ SAP_TEST_TARGET: 'qa' });
		expect(readEnv()).not.toHaveProperty('SAP_TEST_TARGET_APPLIED');

		const first = await finished(runner, await started(runner));
		expect(first.target).toBeUndefined();
		expect(readEnv().SAP_TEST_TARGET).toBe('');

		expect(await runner.startRun({ target: 'prod' }, FREE)).toMatchObject({
			ok: false,
			error:
				'No system in systems.json has the target "prod". Choose another target in the top bar.'
		});
		// The Ariba tests sign in to Ariba, which has no targets: one address on every landscape.
		const ariba = await finished(runner, await started(runner, { files: ['ariba'], target: 'qa' }));
		expect(ariba.target).toBe('qa');
	});

	test('a protected landscape leaves out the tests tagged @destructive, and refuses a run of only those', async () => {
		vi.stubEnv('SAP_TEST_TARGET', '');
		const runner = await freshRunner('env');
		const file = join(testsRoot, 'systems.json');
		const { systems } = z
			.object({ systems: z.array(z.record(z.string(), z.unknown())) })
			.parse(JSON.parse(readFileSync(file, 'utf8')));
		Object.assign(must(systems.find((s) => s.id === 'sap')), {
			targets: [
				{ id: 'dev', title: 'Development', target: onHost('dev') },
				{ id: 'pre', title: 'Pre-production', target: onHost('pre'), protected: true }
			]
		});
		writeFileSync(file, JSON.stringify({ systems }));
		mkdirSync(join(testsRoot, 'tests/fiori'), { recursive: true });
		writeFileSync(
			join(testsRoot, 'tests/fiori/close.spec.ts'),
			`test.describe('period end', () => {
	test('close the period', { tag: '@destructive' }, async () => {});
	test('show the period', async () => {});
});`
		);
		writeFileSync(
			join(testsRoot, 'tests/fiori/mass.spec.ts'),
			`test.describe('mass change @destructive', () => {
	test('prices', async () => {});
});`
		);

		const pre = await finished(
			runner,
			await started(runner, { files: ['fiori/close.spec.ts'], target: 'pre' })
		);
		const said =
			'Left out, as Pre-production is protected and they are tagged @destructive: fiori/close.spec.ts › period end › close the period';
		expect(pre.log).toContain(said);
		// Also once the run has ended: the stored run reads its log from the file.
		expect(must(runner.readRunState(pre.id)).log).toContain(said);
		const dev = await finished(
			runner,
			await started(runner, { files: ['fiori/close.spec.ts'], target: 'dev' })
		);
		expect(dev.log.join('\n')).not.toContain('Left out');
		expect(runner.leftOutOfRun({ files: ['fiori'], target: 'pre' })?.tests).toHaveLength(2);

		const only = await runner.startRun({ files: ['fiori/mass.spec.ts'], target: 'pre' }, FREE);
		expect(only).toMatchObject({
			ok: false,
			error:
				'Every test of this run is tagged @destructive, and Pre-production is protected: such tests never run there (fiori/mass.spec.ts › mass change @destructive › prices). Choose another target.'
		});
		// One test of a file by its line: only that one counts.
		expect(
			await runner.startRun({ files: ['fiori/close.spec.ts:2'], target: 'pre' }, FREE)
		).toMatchObject({ ok: false });
		expect(runner.onlyDestructive({ files: ['fiori/close.spec.ts:3'], target: 'pre' })).toBe(
			undefined
		);
		expect(runner.onlyDestructive({ files: ['fiori/mass.spec.ts'], target: 'dev' })).toBe(
			undefined
		);
	});

	test("the run gets the settings and the system, not the rest of the app's environment", async () => {
		vi.stubEnv('SOME_CLOUD_TOKEN', 'not for tests');
		vi.stubEnv('SAP_URL', 'https://sap.example.com');
		const runner = await freshRunner('env');
		await finished(runner, await started(runner));
		const env = z
			.record(z.string(), z.string())
			.parse(JSON.parse(readFileSync(join(testsRoot, 'env.json'), 'utf8')));
		expect(env.SAP_URL).toBe('https://sap.example.com');
		expect(env.PATH).toBeTruthy();
		expect(env).not.toHaveProperty('SOME_CLOUD_TOKEN');
		// The reporter's token is in the run's environment; the real reporter removes it there.
		expect(env.PW_LIVE_TOKEN).toMatch(/^[0-9a-f]{48}$/);
	});

	test('leaves out the test files nobody has read, and refuses a run of only those', async () => {
		vi.stubEnv('SAP_TESTS_UNREAD', '["from-the-app-environment.spec.ts"]');
		const runner = await freshRunner('env');
		const unread = { skip: ['fiori/new.spec.ts'], skipped: [] };
		expect(await runner.startRun({ files: ['fiori/new.spec.ts:3'] }, () => unread)).toEqual({
			ok: false,
			error: 'fiori/new.spec.ts holds code nobody has read yet, so it does not run.'
		});
		const id = await started(
			runner,
			{ files: ['fiori/new.spec.ts', 'fiori/old.spec.ts'] },
			() => unread
		);
		const state = await finished(runner, id);
		expect(state.files).toEqual(['fiori/old.spec.ts']);
		expect(state.log.join('\n')).toContain('nobody has read them yet: fiori/new.spec.ts');
		const env = z
			.record(z.string(), z.string())
			.parse(JSON.parse(readFileSync(join(testsRoot, 'env.json'), 'utf8')));
		// The app's list, whatever its own environment held.
		expect(env.SAP_TESTS_UNREAD).toBe('["fiori/new.spec.ts"]');
	});

	test('a page watching with a view gets small snapshots and the steps on request', async () => {
		const runner = await freshRunner('hang');
		const id = await started(runner);
		await testRunning(runner, id);
		// While the test runs, its steps are part of every snapshot.
		const first = await runner.watchRun(id, {}).next();
		expect(first.value).toMatchObject({ status: 'running', log: [] });

		expect(runner.stopRun(id)).toBe(true);
		const state = await finished(runner, id);
		expect(runner.testSteps(id, 't1')).toEqual(must(state.tests[0]).steps);
		expect(runner.testSteps(id, 'unknown')).toEqual([]);
		expect(runner.testSteps('20260101-000000-none', 't1')).toEqual([]);
	});

	test('a failed sign-in marks the tests that needed it as skipped and is no flow', async () => {
		const runner = await freshRunner('sign-in-failed');
		const state = await finished(runner, await started(runner));

		expect(state.status).toBe('failed');
		expect(state.tests.map((t) => [t.title, t.setup, t.status])).toEqual([
			['sign in to SAP', true, 'failed'],
			['creates an order', undefined, 'skipped']
		]);
		expect(state.stats).toMatchObject({ total: 2, failed: 1, skipped: 1 });
		// Reliability counts flows only.
		expect(runner.stability()).toEqual([]);
	});

	test('a failed sign-out does not mark tests as skipped for a failed sign-in', async () => {
		const runner = await freshRunner('sign-out-failed');
		const state = await finished(runner, await started(runner));

		expect(state.status).toBe('failed');
		expect(state.tests.map((t) => [t.title, t.setup, t.status])).toEqual([
			['creates an order', undefined, 'passed'],
			['changes the order', undefined, undefined],
			['sign out of SAP', true, 'failed']
		]);
		expect(state.stats).toMatchObject({ passed: 1, failed: 1, skipped: 0 });
	});

	test('a run in which no test ran is an error, not a pass', async () => {
		const runner = await freshRunner('none');
		const state = await finished(runner, await started(runner));
		expect(state.status).toBe('error');
		expect(state.log).toContain('No tests were run.');
	});

	test('one run at a time by default; stopping it marks the run and its test as interrupted', async () => {
		const runner = await freshRunner('hang');
		const id = await started(runner);
		expect(runner.activeRunIds()).toEqual([id]);
		// The demo kit signs in to no system: only the place is missing.
		expect(await runner.startRun({ files: ['fiori/demokit'] }, FREE)).toEqual({
			ok: false,
			error: 'A run is going, and only one runs at a time.',
			wait: { kind: 'full', runs: [id] }
		});
		expect(await runner.startRun({}, FREE)).toEqual({
			ok: false,
			error: `Run ${id} is going on SAP test system; a second run there would replace its sign-in.`,
			wait: { kind: 'system', run: id, system: 'sap' }
		});
		expect(runner.stopRun('some-other-run')).toBe(false);

		// Stop only once the stand-in has started its test (and so listens for the signal).
		await testRunning(runner, id);
		expect(runner.stopRun(id)).toBe(true);
		const state = await finished(runner, id);

		expect(state.status).toBe('interrupted');
		expect(state.tests[0]).toMatchObject({ status: 'interrupted', running: false });
		expect(state.stats).toMatchObject({ total: 1, passed: 0, failed: 0 });
		expect(runner.stopRun(id)).toBe(false);
		expect(runner.activeRunIds()).toEqual([]);
	});
});

describe('runs side by side', () => {
	test('with TEST_APP_MAX_RUNS=2, runs on different systems go at once, each in its own folders', async () => {
		const runner = await freshRunner('hang');
		vi.stubEnv('TEST_APP_MAX_RUNS', '2');
		const sap = await started(runner, { files: ['fiori/a.spec.ts'] });
		const ariba = await started(runner, { files: ['ariba/b.spec.ts'] });
		expect(runner.activeRunIds()).toEqual([sap, ariba]);
		expect(runner.runsGoing()).toBe(true);
		// Results, traces and the report go to each run's own folder.
		for (const id of [sap, ariba])
			expect(runner.getLiveState(id)?.log[0]).toContain(join(runner.RUNS_DIR, id, 'results'));
		// A third run, on SAP again: it waits for the SAP run, not for a place.
		vi.stubEnv('TEST_APP_MAX_RUNS', '3');
		expect(await runner.startRun({ files: ['webgui/c.spec.ts'] }, FREE)).toMatchObject({
			ok: false,
			wait: { kind: 'system', run: sap, system: 'sap' }
		});
		// With two places, two runs going fill them.
		vi.stubEnv('TEST_APP_MAX_RUNS', '2');
		expect(await runner.startRun({ files: ['_demo'] }, FREE)).toMatchObject({
			ok: false,
			wait: { kind: 'full', runs: [sap, ariba] }
		});

		const ended: string[] = [];
		const stopListening = runner.onRunEnded((id) => {
			ended.push(id);
		});
		await Promise.all([testRunning(runner, sap), testRunning(runner, ariba)]);
		expect(runner.stopRun(ariba)).toBe(true);
		expect(await finished(runner, ariba)).toMatchObject({ id: ariba, status: 'interrupted' });
		// The other run goes on, and its live state stays its own.
		expect(runner.activeRunIds()).toEqual([sap]);
		expect(runner.getLiveState(sap)).toMatchObject({ id: sap, status: 'running' });
		expect(runner.stopRun(sap)).toBe(true);
		await finished(runner, sap);
		stopListening();
		expect(ended).toEqual([ariba, sap]);
		expect(runner.activeRunIds()).toEqual([]);
		expect(runner.listRuns().map((r) => [r.id, r.status])).toEqual(
			expect.arrayContaining([
				[sap, 'interrupted'],
				[ariba, 'interrupted']
			])
		);
	});

	test('TEST_APP_MAX_RUNS takes a whole number from 1 to 8, else one run at a time', async () => {
		const { maxRuns } = await freshRunner('none');
		expect(maxRuns({})).toBe(1);
		expect(maxRuns({ TEST_APP_MAX_RUNS: '3' })).toBe(3);
		for (const wrong of ['0', '9', '2.5', 'two', ''])
			expect(maxRuns({ TEST_APP_MAX_RUNS: wrong })).toBe(1);
	});
});
