// The MFS PLC emulator (sap-tests/mfs) as seen from the app: started as its own process, the way it will run as
// its own service on the cluster later, and reached only through its HTTP control API. The browser never talks to
// the emulator or its PLC ports; the page goes through the remote functions in mfs.remote.ts.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
	EwmStateSchema,
	MfsEventSchema,
	MfsScenarioInfoSchema,
	MfsScenarioRunSchema,
	MfsSetupSchema,
	MfsStateSchema,
	MfsTelegramSchema,
	type MfsEvent,
	type MfsFaultRule,
	type MfsMode,
	type MfsScenarioInfo,
	type MfsSetup,
	type MfsSnapshot,
	type MfsStatus,
	type MfsTelegram
} from '#lib/shared/mfs.js';
import { lineSplitter } from './lines.js';
import { allowsCredentials } from './origin.js';
import { childEnv } from './node-cli.js';
import { PACKAGES_DIR, TESTS_ROOT } from './paths.js';
import { atProcessExit, processState } from './process-state.js';

const MFS_DIR = resolve(TESTS_ROOT, 'mfs');
export const SETUP_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const READY = 'MFS_READY ';
const START_TIMEOUT_MS = 15_000;
const KEEP = 400;
const SETUP_HINT = 'Run "bun run setup" in the repo root, then start the Mock PLC again.';

type Running = {
	proc: ChildProcess;
	url: string;
	/** Made up for this start and handed to the emulator: only this app can use its control API. */
	token: string;
	setup: string;
	mode: MfsMode;
	speed: number;
	startedAt: string;
	stopping: boolean;
};

/** What this module started, kept for the process (process-state.ts). */
const held = processState(
	'mfs',
	(): {
		running: Running | null;
		/**
		 * The run token of the scenario this app started last. A Mock PLC lets only the one who started a scenario
		 * stop it or change anything while it runs (sap-tests/mfs/server.mts), so the app sends it with every request.
		 * A token of a run that has ended does no harm: the Mock PLC is free for all again.
		 */
		runToken: string | undefined;
		starting: boolean;
		lastError: string | undefined;
	} => ({ running: null, runToken: undefined, starting: false, lastError: undefined })
);

// The Mock PLC belongs to the app that started it: it must not keep the PLC ports open after the app is gone.
atProcessExit('mfs', () => {
	held.running?.proc.kill('SIGTERM');
});

/** An emulator started elsewhere (on the cluster): the app watches and controls it, but doesn't start it. */
function externalUrl(): string | undefined {
	return process.env.MFS_EMULATOR_URL?.replace(/\/+$/, '') || undefined;
}

/**
 * Why the control token must not be sent to this address: over http to another computer it would cross the
 * network in clear text. MFS_EMULATOR_ALLOW_HTTP=1 says the network encrypts by itself (a service mesh).
 */
export function tokenProblem(
	url: string,
	env: NodeJS.ProcessEnv = process.env
): string | undefined {
	if (!env.MFS_EMULATOR_TOKEN || env.MFS_EMULATOR_ALLOW_HTTP === '1' || allowsCredentials(url))
		return undefined;
	return 'MFS_EMULATOR_URL is not https: the control token (MFS_EMULATOR_TOKEN) is not sent over plain http to another computer. Use an https address, or set MFS_EMULATOR_ALLOW_HTTP=1 when the network encrypts the connection itself.';
}

/**
 * The control API's port from the line the emulator prints when it is ready. Anything else that starts like
 * that line is not one: the emulator's log also carries text from telegrams, which a peer on a PLC port writes.
 */
export function readyPort(line: string): number | undefined {
	if (!line.startsWith(READY)) return undefined;
	try {
		return z
			.object({ control: z.number().int().positive() })
			.safeParse(JSON.parse(line.slice(READY.length))).data?.control;
	} catch {
		return undefined;
	}
}

/** The mock setups in sap-tests/mfs/setups. */
export function listSetups(): string[] {
	const dir = resolve(MFS_DIR, 'setups');
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && SETUP_NAME.test(entry.name))
		.filter((entry) => existsSync(resolve(dir, entry.name, 'setup.json')))
		.map((entry) => entry.name)
		.toSorted();
}

/**
 * The scenario files in sap-tests/mfs/scenarios, for choosing one before the Mock PLC runs. Only the fields shown
 * here are read; the Mock PLC checks the whole file when it runs one (and sap-tests' tests check every file).
 */
export function listScenarios(): MfsScenarioInfo[] {
	const dir = resolve(MFS_DIR, 'scenarios');
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((file) => file.endsWith('.json') && SETUP_NAME.test(file.slice(0, -'.json'.length)))
		.flatMap((file) => {
			const parsed = MfsScenarioInfoSchema.omit({ name: true }).safeParse(
				JSON.parse(readFileSync(resolve(dir, file), 'utf8'))
			);
			return parsed.success ? [{ name: file.slice(0, -'.json'.length), ...parsed.data }] : [];
		})
		.toSorted((a, b) => a.title.localeCompare(b.title));
}

export function mfsStatus(): MfsStatus {
	if (externalUrl()) return { running: true, external: true };
	if (!held.running) return { running: false, external: false, error: held.lastError };
	const { setup, mode, speed, startedAt } = held.running;
	return { running: true, external: false, setup, mode, speed, startedAt };
}

/**
 * The packages the Mock PLC's source files import: bare specifiers, without `node:` built-ins and relative paths.
 * Read from the files themselves, so the check below follows the code when its dependencies change.
 */
export function importedPackages(sourceDir: string): string[] {
	const names = new Set<string>();
	for (const file of readdirSync(sourceDir).filter((name) => /\.m?ts$/.test(name))) {
		const source = readFileSync(resolve(sourceDir, file), 'utf8');
		for (const [, specifier = ''] of source.matchAll(/\b(?:from|import)\s+'([^'.][^']*)'/g)) {
			if (specifier.startsWith('node:')) continue;
			const parts = specifier.split('/');
			names.add(specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier));
		}
	}
	return [...names].toSorted();
}

/** Those of `packages` that are not installed in `modules` (a node_modules folder). */
export function missingPackages(modules: string, packages: string[]): string[] {
	return packages.filter((name) => !existsSync(resolve(modules, name, 'package.json')));
}

/** Bun runs the emulator's TypeScript directly; the app itself runs on Bun, so it is always there. */
function bunBinary(): string {
	return process.versions.bun ? process.execPath : 'bun';
}

export type StartInput = { setup: string; mode: MfsMode; speed: number; scenario?: string };

/**
 * Starts the emulator and resolves when its control API answers. In `demo` mode the fake EWM runs inside it and
 * the PLC ports are free ones; in `ewm` mode the PLCs listen on MFS_BASE_PORT (default 47101) for a real EWM.
 */
export async function startEmulator(input: StartInput): Promise<void> {
	// Starting takes a moment, and `running` is only set once the emulator answers. Without this,
	// two requests in that moment would each start one, and the first could never be stopped.
	if (held.starting) throw new Error('The emulator is already starting.');
	held.starting = true;
	try {
		await launch(input);
	} finally {
		held.starting = false;
	}
}

async function launch(input: StartInput): Promise<void> {
	if (externalUrl()) throw new Error('The emulator is managed elsewhere (MFS_EMULATOR_URL).');
	if (held.running) throw new Error('The emulator is already running.');
	if (!listSetups().includes(input.setup)) throw new Error(`There is no setup "${input.setup}".`);
	// Checked before starting: a missing package otherwise surfaces as Bun's resolver error.
	const missing = missingPackages(PACKAGES_DIR, importedPackages(MFS_DIR));
	if (missing.length > 0)
		throw new Error(
			`The Mock PLC needs ${missing.join(', ')} in ${PACKAGES_DIR}, which ${missing.length === 1 ? 'is' : 'are'} not installed. ${SETUP_HINT}`
		);
	held.lastError = undefined;
	const demo = input.mode === 'demo';
	const token = randomBytes(24).toString('hex');
	const proc = spawn(bunBinary(), [resolve(MFS_DIR, 'server.mts')], {
		cwd: TESTS_ROOT,
		env: childEnv({
			MFS_SETUP: input.setup,
			MFS_SPEED: String(input.speed),
			MFS_CONTROL_PORT: '0',
			MFS_CONTROL_HOST: '127.0.0.1',
			MFS_CONTROL_TOKEN: token,
			MFS_HOST: demo ? '127.0.0.1' : process.env.MFS_HOST || '127.0.0.1',
			MFS_BASE_PORT: demo ? '0' : process.env.MFS_BASE_PORT || '47101',
			MFS_FAKE_EWM: demo ? '1' : '',
			// Its input stays open as long as this process lives: the server stops when it closes, also when this
			// process ends without the exit handler above (killed, crashed, a test worker torn down).
			MFS_STOP_WITH_PARENT: '1'
		}),
		stdio: ['pipe', 'pipe', 'pipe']
	});
	const output: string[] = [];
	const url = await new Promise<string>((done, failed) => {
		const timer = setTimeout(() => {
			proc.kill('SIGTERM');
			failed(new Error(`The emulator did not start within ${START_TIMEOUT_MS / 1000} s.`));
		}, START_TIMEOUT_MS);
		// Only the first ready line counts: what the emulator logs afterwards is never read as one.
		let ready = false;
		const onLine = (line: string) => {
			if (ready) return;
			output.push(line);
			if (output.length > 30) output.shift();
			const control = readyPort(line);
			if (control === undefined) return;
			ready = true;
			clearTimeout(timer);
			done(`http://127.0.0.1:${control}`);
		};
		const lines = lineSplitter(onLine);
		proc.stdout.setEncoding('utf8').on('data', (chunk: string) => {
			lines.push(chunk);
		});
		proc.stderr.setEncoding('utf8').on('data', (chunk: string) => {
			lines.push(chunk);
		});
		proc.once('error', (error) => {
			clearTimeout(timer);
			failed(new Error(`Could not start the emulator: ${error.message}`));
		});
		proc.once('exit', (code) => {
			clearTimeout(timer);
			const text = output.join('\n');
			const hint = /Cannot find (package|module)/.test(text) ? `\n${SETUP_HINT}` : '';
			failed(new Error(`The emulator stopped while starting (exit code ${code}):\n${text}${hint}`));
		});
	}).catch((error: unknown) => {
		held.lastError = error instanceof Error ? error.message : String(error);
		throw error;
	});
	const current: Running = {
		proc,
		url,
		token,
		...input,
		startedAt: new Date().toISOString(),
		stopping: false
	};
	held.running = current;
	proc.once('exit', (code) => {
		if (held.running !== current) return;
		held.running = null;
		if (!current.stopping)
			held.lastError = `The emulator stopped unexpectedly (exit code ${code}).`;
	});
	if (input.scenario) {
		try {
			await mfsAction('/scenario/start', { name: input.scenario });
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			throw new Error(`The Mock PLC is running, but the scenario did not start: ${reason}`, {
				cause: error
			});
		}
	}
}

export function stopEmulator(): boolean {
	if (!held.running) return false;
	held.running.stopping = true;
	held.running.proc.kill('SIGTERM');
	return true;
}

function baseUrl(): string {
	const url = externalUrl() ?? held.running?.url;
	if (!url) throw new Error('The emulator is not running.');
	const problem = externalUrl() ? tokenProblem(url) : undefined;
	if (problem) throw new Error(problem);
	return url;
}

/** The longest limit that can be set: ten minutes. Far above it, a timer would fire at once or not start. */
const MAX_CALL_TIMEOUT_MS = 600_000;
/**
 * How long one call to the emulator may take: MFS_EMULATOR_TIMEOUT_MS, 10 s without it. Every call is
 * answered at once (none waits for something to happen), so this only ends calls that hang. The `mfs`
 * fixture applies the same rule (sap-tests/sap-plugin/mfs.ts).
 */
function callTimeoutMs(): number {
	const given = Number(process.env.MFS_EMULATOR_TIMEOUT_MS);
	return Number.isInteger(given) && given > 0 && given <= MAX_CALL_TIMEOUT_MS ? given : 10_000;
}

async function call<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
	// The token of the emulator this app started, or the one set for an emulator run elsewhere.
	const token = externalUrl() ? process.env.MFS_EMULATOR_TOKEN : held.running?.token;
	const headers = new Headers(init?.headers);
	if (token) headers.set('authorization', `Bearer ${token}`);
	if (held.runToken) headers.set('x-mfs-run', held.runToken);
	const limit = callTimeoutMs();
	let response: Response;
	let body: unknown;
	try {
		// The limit covers the answer's body too: an emulator that accepts the connection and then says
		// nothing would otherwise hold the page's live view, or a command, for good.
		response = await fetch(baseUrl() + path, {
			...init,
			headers,
			signal: AbortSignal.timeout(limit)
		});
		body = await response.json();
	} catch (error) {
		if (error instanceof Error && error.name === 'TimeoutError')
			throw new Error(`The emulator did not answer within ${limit / 1000} s (${path}).`, {
				cause: error
			});
		throw error;
	}
	if (!response.ok) {
		const message = z.object({ error: z.string() }).safeParse(body);
		throw new Error(
			message.success ? message.data.error : `The emulator answered ${response.status}.`
		);
	}
	return schema.parse(body);
}

/** Sends an action to the emulator (or, under /ewm, to its fake EWM). Throws with the emulator's message. */
export async function mfsAction(path: string, body: unknown): Promise<void> {
	// The app chooses its run token and sends it with the start (`call` adds it to every request). It so
	// holds the token before the answer: a scenario whose start was carried out, but not answered in time,
	// is still the app's to pause and stop. Sent again with a later start, it becomes that run's token.
	if (path === '/scenario/start') held.runToken ??= randomUUID();
	const answer = await call(path, z.unknown(), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	// An older Mock PLC makes up the token itself and says it in the answer.
	if (path === '/scenario/start')
		held.runToken = z.object({ token: z.string() }).safeParse(answer).data?.token ?? held.runToken;
}

const faultsOf = (plc: string) => `/plcs/${encodeURIComponent(plc)}/faults`;

/**
 * Adds one fault rule to those a PLC has. The Mock PLC does this in one step and gives the rule its id, so rules
 * that act, or that someone else changes, at the same moment are not touched.
 */
export async function addFaultRule(plc: string, rule: MfsFaultRule): Promise<void> {
	await mfsAction(`${faultsOf(plc)}/rules`, rule);
}

/** Takes one fault rule out by the id the Mock PLC gave it. One that is used up already is fine. */
export async function removeFaultRule(plc: string, id: number): Promise<void> {
	await call(`${faultsOf(plc)}/rules/${id}`, z.unknown(), {
		method: 'DELETE',
		// The Mock PLC takes changing requests as JSON only, also one without a body.
		headers: { 'content-type': 'application/json' }
	});
}

/** Removes all fault rules of one PLC. */
export async function clearFaultRules(plc: string): Promise<void> {
	await mfsAction(faultsOf(plc), { rules: [] });
}

/** The number of the newest entry, for asking only for newer ones. */
const since = (list: { n: number }[]) => list.at(-1)?.n ?? 0;

const sleep = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

/**
 * Live view for the MFS page: emulator state, the fake EWM's view in demo mode, and the newest telegrams and
 * events. Polls the emulator twice a second and yields only when something changed.
 */
export async function* watchMfs(): AsyncGenerator<MfsSnapshot> {
	let instance: string | undefined;
	let setup: MfsSetup | undefined;
	let scenarios: MfsScenarioInfo[] | undefined;
	let telegrams: MfsTelegram[] = [];
	let events: MfsEvent[] = [];
	let last = '';
	for (;;) {
		const status = mfsStatus();
		const key = status.running ? (status.startedAt ?? 'external') : undefined;
		if (key !== instance) {
			instance = key;
			setup = undefined;
			scenarios = undefined;
			telegrams = [];
			events = [];
		}
		let snapshot: MfsSnapshot = { status, telegrams, events };
		if (status.running) {
			try {
				// Sequential on purpose: one emulator, a handful of small requests per poll.
				// oxlint-disable-next-line no-await-in-loop
				setup ??= await call('/setup', MfsSetupSchema);
				// oxlint-disable-next-line no-await-in-loop
				scenarios ??= await call('/scenarios', z.array(MfsScenarioInfoSchema));
				// oxlint-disable-next-line no-await-in-loop
				const [state, run, newTelegrams, newEvents, ewm] = await Promise.all([
					call('/state', MfsStateSchema),
					call('/scenario', MfsScenarioRunSchema.nullable()),
					call(`/log?since=${since(telegrams)}`, z.array(MfsTelegramSchema)),
					call(`/events?since=${since(events)}`, z.array(MfsEventSchema)),
					status.mode === 'demo' ? call('/ewm/state', EwmStateSchema) : undefined
				]);
				telegrams = [...telegrams, ...newTelegrams].slice(-KEEP);
				events = [...events, ...newEvents].slice(-KEEP);
				snapshot = { status, setup, state, ewm, scenarios, run, telegrams, events };
			} catch (error) {
				snapshot = {
					status: { ...status, error: error instanceof Error ? error.message : String(error) },
					setup,
					scenarios,
					telegrams,
					events
				};
			}
		}
		const text = JSON.stringify(snapshot);
		if (text !== last) {
			last = text;
			yield snapshot;
		}
		// oxlint-disable-next-line no-await-in-loop
		await sleep(500);
	}
}
