import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runSettings } from './env-file.js';
import { idocTestEnv } from './idoc.js';
import { odataTestEnv, odataTestProblem } from './odata.js';
import { lineSplitter } from './lines.js';
import { childEnv, PLAYWRIGHT_PACKAGE, playwrightCommand } from './node-cli.js';
import { LIVE_REPORTER, PACKAGES_DIR, RUNS_DIR, TESTS_DIR, TESTS_ROOT, within } from './paths.js';
import { type ReviewGate, unreadEnv, withoutUnread } from './healer-review.js';
import { redactor } from './redact.js';
import { requestLang } from './request-lang.js';
import { systemsProblem } from './systems.js';
import {
	ANSI,
	applyEvent,
	endStatus,
	eventPrefix,
	liveSnapshot,
	newEventToken,
	parseEvent,
	splitAtEvent,
	PREFIX,
	recount,
	TOKEN_VARIABLE
} from './run-events.js';
import {
	applyRetention,
	LOG_LINES,
	markLive,
	MAX_LOG_LINE,
	pruneRuns,
	readRunState,
	readRunSteps,
	rememberFinished,
	saveRun
} from './runs-store.js';
import { isSignOut } from '#lib/shared/format.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import type { LiveView, RunState, RunStatus, RunStep } from '#lib/shared/types.js';

const LOG_TAIL = LOG_LINES;
/** The longest line of output kept, in characters; a longer one is cut. */
export { MAX_LOG_LINE };
/** The most output.log holds, in characters; what a run prints after that is not kept. */
export const MAX_LOG_SIZE = 20_000_000;

/**
 * Whether a run shows its browser. The window opens on the machine that runs the app: with
 * sign-in on that is a server, where nobody sees it, so the request is ignored there.
 */
export const showsBrowser = (asked: boolean | undefined, signIn: boolean) =>
	asked === true && !signIn;

type Live = {
	state: RunState;
	proc: ChildProcess;
	updates: EventTarget;
	dir: string;
	/** The result the reporter's end event gave, taken when the process has exited. */
	reported?: RunStatus;
};
let active: Live | null = null;

export function activeRunId(): string | null {
	return active?.state.status === 'running' ? active.state.id : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

function newId() {
	const d = new Date();
	return (
		`${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
		`${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-` +
		Math.random().toString(36).slice(2, 6)
	);
}

export type StartRunInput = {
	files?: string[];
	grep?: string;
	/** Run in a visible browser window on the machine that runs this app. */
	headed?: boolean;
};

/** The arguments of `playwright test` for one run. `files` are relative to tests/. */
function runArgs(input: StartRunInput, files: string[], results: string): string[] {
	return [
		'test',
		...files.map((f) => 'tests/' + f),
		...(input.grep ? ['--grep', input.grep] : []),
		...(input.headed ? ['--headed'] : []),
		`--reporter=${LIVE_REPORTER},list,html`,
		'--output',
		results
	];
}

/**
 * Starts `playwright test` in sap-tests with the live, list and html reporters. One run at a time.
 * `gate` says what may run (healer.ts, `runGate`): nothing while another job (the healer) works or
 * code nobody has read holds up every run, else every test but the unread files, which Playwright
 * is told to leave out (healer-review.ts). It is asked after the last await, like the check for a
 * run.
 */
export async function startRun(
	input: StartRunInput,
	gate: () => ReviewGate
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
	// Settings saved in the app live in the system credential store; the tests get them as
	// environment variables. Read before the check below: nothing after it yields, so two requests
	// cannot both start a run.
	// A broken systems.json: Playwright could not even load its config, and the settings below
	// would miss every system's password.
	const broken = systemsProblem();
	if (broken) return { ok: false, error: broken };
	const settings = await runSettings();
	// Playwright writes typed values into step titles (`Fill "…"`) and errors; a password must not
	// reach the run state, the log or the UI that way.
	const redact = redactor(settings.secrets, settings.logins);
	const say = texts(requestLang()).server.run;
	const running = activeRunId();
	if (running) return { ok: false, error: say.stillRunning(running) };
	const named = (input.files ?? []).filter((f) => {
		const [path = ''] = f.split(':');
		return within(TESTS_DIR, path) !== null;
	});
	const unread = gate();
	if (unread.block !== undefined) return { ok: false, error: unread.block };
	const readable = withoutUnread(named, unread);
	if ('error' in readable) return { ok: false, error: readable.error };
	const { files } = readable;
	const odataProblem = odataTestProblem();
	if (odataProblem) return { ok: false, error: odataProblem };
	if (!existsSync(PLAYWRIGHT_PACKAGE)) {
		return { ok: false, error: say.playwrightMissing(PACKAGES_DIR) };
	}
	const id = newId();
	const dir = join(RUNS_DIR, id);
	mkdirSync(dir, { recursive: true });

	const args = runArgs(input, files, join(dir, 'results'));
	// The OData mock this app started, when the Mock OData page points the API tests at it. Last in the
	// environment, so it wins over SAP_API_* from the settings; named in the log, so the run shows it.
	const mock = odataTestEnv();
	// Only lines with this run's token are reporter events (run-events.ts).
	const token = newEventToken();
	const prefix = eventPrefix(token);
	const command = playwrightCommand(args);
	const proc = spawn(command.cmd, command.args, {
		cwd: TESTS_ROOT,
		env: childEnv({
			...settings.env,
			// The IDoc receiver this app started, for the idocInbox fixture.
			...idocTestEnv(),
			...mock,
			PLAYWRIGHT_HTML_OUTPUT_DIR: join(dir, 'report'),
			PLAYWRIGHT_HTML_OPEN: 'never',
			FORCE_COLOR: '0',
			[TOKEN_VARIABLE]: token,
			// Last: no setting may bring back a test file nobody has read.
			...unreadEnv(unread)
		}),
		stdio: ['ignore', 'pipe', 'pipe']
	});

	const live: Live = {
		dir,
		proc,
		updates: new EventTarget(),
		state: {
			id,
			startedAt: new Date().toISOString(),
			status: 'running',
			files,
			grep: input.grep,
			stats: { total: 0, passed: 0, failed: 0, skipped: 0 },
			tests: [],
			log: [
				`$ playwright ${args.join(' ')}`,
				...(unread.skip.length > 0
					? [
							`Not run, as an AI assistant wrote them and nobody has read them yet: ${unread.skip.join(', ')}`
						]
					: []),
				...(mock.SAP_API_URL
					? [
							`API tests call the local OData mock at ${mock.SAP_API_URL}, not the SAP system in the settings.`
						]
					: [])
			],
			hasReport: false
		}
	};
	active = live;
	markLive(id);
	saveRun(live.state);

	const logFile = join(dir, 'output.log');
	// Lines wait here until the chunk they came in is done: one write per chunk, not per line.
	let pending: string[] = [];
	let logged = 0;
	const keep = (line: string) => {
		live.state.log.push(line);
		if (live.state.log.length > LOG_TAIL)
			live.state.log.splice(0, live.state.log.length - LOG_TAIL);
	};
	const writeLog = () => {
		if (pending.length === 0) return;
		appendFileSync(logFile, pending.join('\n') + '\n');
		pending = [];
	};
	const onOutput = (raw: string) => {
		let line = redact(raw.replaceAll(ANSI, '').replaceAll('\r', ''));
		if (!line.trim()) return;
		if (line.length > MAX_LOG_LINE) line = line.slice(0, MAX_LOG_LINE) + ' … (line cut)';
		if (line.startsWith(PREFIX)) line = `(not from the reporter) ${line}`;
		if (logged > MAX_LOG_SIZE) return;
		logged += line.length + 1;
		if (logged > MAX_LOG_SIZE)
			line = `The output is cut here: a run keeps ${MAX_LOG_SIZE / 1_000_000} MB of it.`;
		pending.push(line);
		keep(line);
	};
	const onLine = (raw: string) => {
		// From this run's prefix on, a line is the reporter's and never output, so the run's token
		// reaches no log: an event that is cut off or malformed is dropped. A line with the marker
		// but not this run's token is not the reporter's: it stays output, and changes nothing in
		// the results.
		const { output, event } = splitAtEvent(raw, prefix);
		if (output) onOutput(output);
		if (event === undefined) return;
		const parsed = parseEvent(event, prefix, redact);
		if (parsed?.type === 'end') live.reported = endStatus(parsed);
		else if (parsed) applyEvent(live.state, dir, parsed);
	};
	// setEncoding decodes across chunk boundaries, so a multi-byte character (ä, ›) split between
	// two chunks stays intact.
	const outputs = [proc.stdout, proc.stderr].map((stream) => {
		const lines = lineSplitter(onLine);
		stream.setEncoding('utf8');
		stream.on('data', (chunk: string) => {
			lines.push(chunk);
			writeLog();
			notify(live);
		});
		return lines;
	});
	// A run must not outlive the app: without this, Playwright and its browser keep going after a
	// shutdown and nothing records the result.
	const killWithApp = () => {
		proc.kill('SIGINT');
	};
	process.once('exit', killWithApp);
	proc.on('error', (e) => {
		live.state.log.push(`Failed to start: ${e.message}`);
		finish(live, null, 'error');
	});
	proc.on('close', (code) => {
		process.off('exit', killWithApp);
		// Output that ended without a newline is still a line.
		for (const lines of outputs) lines.flush();
		writeLog();
		finish(live, code);
	});
	return { ok: true, id };
}

function finish(live: Live, code: number | null, forced?: RunStatus) {
	if (live.state.finishedAt) return;
	const { state } = live;
	state.finishedAt = new Date().toISOString();
	state.exitCode = code;
	if (forced) state.status = forced;
	else if (state.tests.length === 0) {
		// Exit 0 with no tests means the filter matched nothing or Playwright never started properly.
		state.status = 'error';
		state.log.push('No tests were run.');
	} else state.status = live.reported ?? (code === 0 ? 'passed' : 'failed');
	// Playwright does not run the tests of a sign-in that failed, and reports nothing for them.
	// The sign-out is a setup test too, but it runs after the tests: its failure skipped nothing.
	const signInFailed = state.tests.some((t) => t.setup && !isSignOut(t) && t.status === 'failed');
	for (const t of state.tests) {
		if (t.running) {
			t.running = false;
			t.status = 'interrupted';
		} else if (!t.status && signInFailed) {
			t.status = 'skipped';
		}
	}
	recount(state);
	state.hasReport = existsSync(join(live.dir, 'report/index.html'));
	saveRun(state);
	rememberFinished(state.id);
	pruneRuns();
	applyRetention();
	notify(live);
}

export function stopRun(id: string): boolean {
	if (!active || active.state.id !== id || active.state.status !== 'running') return false;
	active.proc.kill('SIGINT');
	return true;
}

export function getLiveState(id: string): RunState | null {
	return active && active.state.id === id ? active.state : null;
}

/** The steps of one test of a run, running or finished. */
export function testSteps(id: string, testId: string): RunStep[] {
	const live = getLiveState(id);
	if (live) return live.tests.find((t) => t.testId === testId)?.steps ?? [];
	return readRunSteps(id, testId);
}

function notify(live: Live) {
	live.updates.dispatchEvent(new Event('update'));
}

const sleep = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

/** The shortest time between two snapshots of a running run. */
const SNAPSHOT_INTERVAL = 500;

/**
 * Snapshot stream for query.live: yields on change (throttled), ends when the run finishes. With a
 * `view`, each snapshot is reduced to what that view shows (liveSnapshot); without, it is the
 * whole state. A run that is not running yields its stored state once, in full.
 */
export async function* watchRun(id: string, view?: LiveView): AsyncGenerator<RunState> {
	const live = active && active.state.id === id ? active : null;
	if (!live || live.state.status !== 'running') {
		const done = readRunState(id);
		if (done) yield done;
		return;
	}
	let dirty = true;
	let wake: (() => void) | undefined;
	const onUpdate = () => {
		dirty = true;
		wake?.();
	};
	const nextUpdate = () =>
		new Promise<void>((done) => {
			wake = done;
		});
	// A call, so TypeScript does not keep the narrowing from above across the yields.
	const running = () => live.state.status === 'running';
	live.updates.addEventListener('update', onUpdate);
	try {
		for (;;) {
			// Sequential on purpose: one snapshot per change, throttled.
			// oxlint-disable-next-line no-await-in-loop
			if (!dirty) await nextUpdate();
			dirty = false;
			yield view ? liveSnapshot(live.state, view) : structuredClone(live.state);
			if (!running()) return;
			// oxlint-disable-next-line no-await-in-loop
			await sleep(SNAPSHOT_INTERVAL);
		}
	} finally {
		live.updates.removeEventListener('update', onUpdate);
	}
}
