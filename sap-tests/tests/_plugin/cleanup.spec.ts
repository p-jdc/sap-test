// Checks the `cleanup` fixture every test has (sap-plugin/index.ts): its steps run after the test
// in every way a test can end, including a run stopped with the app's Stop button (SIGINT), and
// can still use the page. Runs tests/_plugin/fixtures/cleanup/cleanup.run.ts in runs of their own.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '../../sap-plugin';

// Each test starts a Playwright run with its own browser: on a busy computer that alone can take
// longer than the usual 30 seconds.
test.describe.configure({ timeout: 120_000 });

const root = join(import.meta.dirname, '..', '..');
const fixtures = join(import.meta.dirname, 'fixtures', 'cleanup');
const cli = join(root, '..', 'node_modules', '@playwright', 'test', 'cli.js');

interface Run {
	log: () => string[];
	exited: Promise<number | null>;
	stop: () => void;
	output: () => string;
	/** The run's output folder, with each test's attachments. */
	results: string;
}

/** Starts a run of the tests in cleanup.run.ts whose full title (file, then test) matches `grep`. */
function startRun(grep: string): Run {
	const dir = mkdtempSync(join(tmpdir(), 'cleanup-'));
	const logFile = join(dir, 'log');
	const child = spawn(
		process.execPath,
		[
			cli,
			'test',
			'--config',
			join(fixtures, 'playwright.config.ts'),
			'--grep',
			grep,
			'--reporter',
			'line',
			// Its own output folder: the default one belongs to the run this test is part of.
			'--output',
			join(dir, 'results')
		],
		{ cwd: root, env: { ...process.env, CLEANUP_LOG: logFile } }
	);
	let output = '';
	child.stdout.on('data', (chunk: Buffer) => (output += chunk));
	child.stderr.on('data', (chunk: Buffer) => (output += chunk));
	return {
		log: () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []),
		exited: new Promise((done) => child.on('close', done)),
		stop: () => child.kill('SIGINT'),
		output: () => output,
		results: join(dir, 'results')
	};
}

test('undo steps can use the page, whichever fixture the test asks for first', async () => {
	const run = startRun('(page first|cleanup first)$');
	expect(await run.exited, run.output()).toBe(0);
	expect(new Set(run.log())).toEqual(new Set(['cleanup first: open', 'page first: open']));
});

test('undo steps run newest first, all of them, and one that fails fails the test', async () => {
	const run = startRun('without a page$');
	expect(await run.exited).toBe(1);
	expect(run.log()).toEqual(['without a page: last', 'without a page: first']);
	expect(run.output()).toContain('1 cleanup step(s) failed');
	expect(run.output()).toContain('undo failed');
});

test('undo steps run after a test that failed or timed out', async () => {
	const run = startRun('(failed test|timed out)$');
	expect(await run.exited).toBe(1);
	expect(new Set(run.log())).toEqual(new Set(['failed test: ran', 'timed out: ran']));
});

test('undo steps run when the run is stopped, as the Stop button does', async () => {
	const run = startRun('stopped$');
	await expect.poll(run.log, { timeout: 30_000 }).toContain('stopped: waiting');
	run.stop();
	await run.exited;
	expect(run.log(), run.output()).toEqual(['stopped: waiting', 'stopped: ran']);
});

test('a failed test gets its WebGUI screen as it failed, not as an undo step left it', async () => {
	const run = startRun('on a WebGUI screen');
	expect(await run.exited).toBe(1);
	// One webgui-state.txt for each of the two tests, whichever fixture each asks for first.
	const states = readdirSync(run.results, { recursive: true, encoding: 'utf8' })
		.filter((file) => file.endsWith('webgui-state.txt'))
		.map((file) => readFileSync(join(run.results, file), 'utf8'));
	expect(states, run.output()).toEqual([
		'Status bar: E "Order type is not allowed"\n',
		'Status bar: E "Order type is not allowed"\n'
	]);
});
