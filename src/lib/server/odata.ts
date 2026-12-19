// The OData mock (sap-tests/odata/mock) as seen from the app: started as its own process, like the IDoc receiver
// and the Mock PLC, and reached only through its HTTP control API. The browser never talks to the mock's control
// API; the page goes through the remote functions in odata.remote.ts.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
	OdataAnswerSchema,
	OdataEntitySetsSchema,
	OdataInfoSchema,
	OdataRequestListSchema,
	OdataRequestSchema,
	OdataRowsSchema,
	type OdataAnswer,
	type OdataEntitySet,
	type OdataRequest,
	type OdataRequestSummary,
	type OdataRows,
	type OdataService,
	type OdataSnapshot,
	type OdataStatus
} from '#lib/shared/odata.js';
import { lineSplitter } from './lines.js';
import { importedPackages, missingPackages } from './mfs.js';
import { childEnv } from './node-cli.js';
import { PACKAGES_DIR, TESTS_ROOT } from './paths.js';
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import type { Lang } from '#lib/shared/i18n/lang.js';
import { atProcessExit, processState } from './process-state.js';

const MOCK_DIR = resolve(TESTS_ROOT, 'odata', 'mock');
/** Loaded with `require` in mock.mts, so the import scan doesn't see it. */
const MOCK_SERVER_PACKAGE = '@sap-ux/fe-mockserver-core';
const READY = 'ODATA_READY ';
const START_TIMEOUT_MS = 20_000;
/** Requests the page keeps; the mock itself keeps more. */
const KEEP = 200;
const SETUP_HINT = 'Run "bun run setup" in the repo root, then start the mock again.';
/** A service folder name or entity set name, as the page sends them. */
export const ODATA_NAME = /^[A-Za-z0-9_]{1,80}$/;

type Running = {
	proc: ChildProcess;
	odataUrl: string;
	controlUrl: string;
	/** Made up for this start and handed to the mock: only this app can use its control API. */
	token: string;
	startedAt: string;
	stopping: boolean;
	/**
	 * Whether the API tests this app starts call the mock. Chosen on the page and off at a start, except a start
	 * that follows a block: that one goes on where the lost mock left off (see `testsBlocked`).
	 */
	forTests: boolean;
};

/** What this module started, kept for the process (process-state.ts). */
const held = processState(
	'odata',
	(): {
		running: Running | null;
		starting: boolean;
		lastError: string | undefined;
		/**
		 * Why no run may start, set when the API tests were set to call the mock and then lost it: the mock stopped
		 * (unexpectedly or because someone stopped it), or someone switched "use for tests" off. Without the mock,
		 * `odataTestEnv` is empty and those tests would call the SAP system in the settings, which the person who chose the
		 * mock did not want. No run starts until the mock is started again, which puts the tests back on it, or an admin
		 * confirms that the tests may call the system (`allowTestsOnSystem`). A new start alone must never lift the block
		 * and leave the tests on the system: starting and stopping the mock is open to everyone, the confirmation is not.
		 */
		// Kept as what happened, and worded when someone asks, in their language. While the mock still runs
		// (`switchedOff`), "start it again" would name a button the page does not show.
		testsBlocked: 'lost' | 'stopped' | 'switchedOff' | undefined;
	} => ({ running: null, starting: false, lastError: undefined, testsBlocked: undefined })
);

// The mock belongs to the app that started it: it must not keep its ports open after the app is gone.
atProcessExit('odata', () => {
	held.running?.proc.kill('SIGTERM');
});

export function odataStatus(): OdataStatus {
	if (!held.running) return { running: false, error: held.lastError };
	return { running: true, startedAt: held.running.startedAt };
}

/** The values the mock knows (sap-tests/sap-plugin/preflight-problems.ts, MOCK_VALUES_SETTING). */
const MOCK_VALUES = resolve(TESTS_ROOT, 'odata', 'mock', 'test-data.json');

/**
 * What tests started by the app need to call the mock instead of the system in the settings: the sapApi fixture
 * reads these. Empty unless the mock runs and the page chose to use it for tests. The mock takes any user and
 * password; these are only there because the fixture needs some. The values file stays the settings' (the UI
 * tests of the run still go to SAP); the mock's is named apart, so that the test data checks know it.
 */
export function odataTestEnv(): Record<string, string> {
	if (!held.running?.forTests) return {};
	return {
		SAP_API_URL: held.running.odataUrl,
		SAP_API_USERNAME: 'mock',
		SAP_API_PASSWORD: 'mock',
		SAP_CLIENT: '',
		SAP_API_MOCK_VALUES: MOCK_VALUES
	};
}

/** Why no run may start now, because of the mock; undefined when runs may start. */
export function odataTestProblem(): string | undefined {
	return blockedText(requestLang());
}

function blockedText(lang: Lang): string | undefined {
	if (held.testsBlocked === undefined) return undefined;
	const say = texts(lang).server.odata;
	return held.testsBlocked === 'switchedOff'
		? say.switchedOff
		: say.blocked(say[held.testsBlocked]);
}

/** An admin's confirmation that the API tests may call the SAP system in the settings: runs start again. */
export function allowTestsOnSystem(): void {
	held.testsBlocked = undefined;
}

/** The mock's process id while it runs, for tests that stop it the hard way. */
export function odataMockPid(): number | undefined {
	return held.running?.proc.pid;
}

/**
 * Points the API tests this app starts at the running mock, or back at the system in the settings. Going back
 * keeps runs from starting until it is confirmed (`allowTestsOnSystem`): whoever starts the next run may not know.
 */
export function useOdataMockForTests(use: boolean): void {
	// A mock that was told to stop is as good as gone: switching it on now would lift the block of that stop, and
	// the mock would then go away without one.
	if (!held.running || held.running.stopping) throw new Error('The OData mock is not running.');
	if (use) held.testsBlocked = undefined;
	else if (held.running.forTests) held.testsBlocked = 'switchedOff';
	held.running.forTests = use;
}

/** Bun runs the mock's TypeScript directly; the app itself runs on Bun, so it is always there. */
function bunBinary(): string {
	return process.versions.bun ? process.execPath : 'bun';
}

/**
 * Starts the mock and resolves when it is ready. Both its listeners take free ports on this computer: the mock
 * has no login, so it never listens beyond it.
 */
export async function startOdataMock(): Promise<void> {
	// Starting takes a moment, and `running` is only set once the mock answers. Without this, two requests in
	// that moment would each start one, and the first could never be stopped.
	if (held.starting) throw new Error('The OData mock is already starting.');
	held.starting = true;
	try {
		await launch();
	} finally {
		held.starting = false;
	}
}

async function launch(): Promise<void> {
	if (held.running) throw new Error('The OData mock is already running.');
	const missing = missingPackages(PACKAGES_DIR, [
		...importedPackages(MOCK_DIR),
		MOCK_SERVER_PACKAGE
	]);
	if (missing.length > 0)
		throw new Error(
			`The OData mock needs ${missing.join(', ')} in ${PACKAGES_DIR}, which ${missing.length === 1 ? 'is' : 'are'} not installed. ${SETUP_HINT}`
		);
	held.lastError = undefined;
	const token = randomBytes(24).toString('hex');
	// --no-env-file: Bun would otherwise read sap-tests/.env itself; the mock needs nothing from it.
	const proc = spawn(bunBinary(), ['--no-env-file', resolve(MOCK_DIR, 'server.mts')], {
		cwd: TESTS_ROOT,
		env: childEnv({
			ODATA_MOCK_PORT: '0',
			ODATA_CONTROL_PORT: '0',
			ODATA_CONTROL_TOKEN: token,
			// Its input stays open as long as this process lives: the server stops when it closes, also when this
			// process ends without the exit handler above (killed, crashed, a test worker torn down).
			ODATA_STOP_WITH_PARENT: '1'
		}),
		stdio: ['pipe', 'pipe', 'pipe']
	});
	const output: string[] = [];
	const urls = await new Promise<{ odataUrl: string; controlUrl: string }>((done, failed) => {
		const timer = setTimeout(() => {
			proc.kill('SIGTERM');
			failed(new Error(`The OData mock did not start within ${START_TIMEOUT_MS / 1000} s.`));
		}, START_TIMEOUT_MS);
		const onLine = (line: string) => {
			output.push(line);
			if (output.length > 30) output.shift();
			if (!line.startsWith(READY)) return;
			const ready = z
				.object({ odataUrl: z.url(), controlUrl: z.url() })
				.safeParse(JSON.parse(line.slice(READY.length)));
			if (!ready.success) return;
			clearTimeout(timer);
			done(ready.data);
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
			failed(new Error(`Could not start the OData mock: ${error.message}`));
		});
		proc.once('exit', (code) => {
			clearTimeout(timer);
			const text = output.join('\n');
			const hint = /Cannot find (package|module)/.test(text) ? `\n${SETUP_HINT}` : '';
			failed(
				new Error(`The OData mock stopped while starting (exit code ${code}):\n${text}${hint}`)
			);
		});
	}).catch((error: unknown) => {
		held.lastError = error instanceof Error ? error.message : String(error);
		throw error;
	});
	const current: Running = {
		proc,
		...urls,
		token,
		startedAt: new Date().toISOString(),
		stopping: false,
		// After a block the tests go back to the mock; only so is lifting the block safe.
		forTests: held.testsBlocked !== undefined
	};
	held.running = current;
	held.testsBlocked = undefined;
	proc.once('exit', (code) => {
		if (held.running !== current) return;
		held.running = null;
		if (current.stopping) return;
		held.lastError = `The OData mock stopped unexpectedly (exit code ${code}).`;
		if (current.forTests) {
			held.testsBlocked = 'lost';
			// The Mock OData page is a technical tool and speaks English (#169).
			const { odata } = texts('en').server;
			held.lastError += ` ${odata.blocked(odata.lost)}`;
		}
	});
}

export function stopOdataMock(): boolean {
	if (!held.running) return false;
	held.running.stopping = true;
	// A deliberate stop sends the next API tests to the SAP system just as an unexpected one would.
	if (held.running.forTests) held.testsBlocked = 'stopped';
	held.running.proc.kill('SIGTERM');
	return true;
}

async function call<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
	if (!held.running) throw new Error('The OData mock is not running.');
	const headers = new Headers(init?.headers);
	headers.set('content-type', 'application/json');
	headers.set('authorization', `Bearer ${held.running.token}`);
	const response = await fetch(held.running.controlUrl + path, { ...init, headers });
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok) {
		const message = z.object({ error: z.string() }).safeParse(body);
		throw new Error(
			message.success ? message.data.error : `The OData mock answered ${response.status}.`
		);
	}
	return schema.parse(body);
}

/** How the mock answers a service's requests, for everyone using it; `null` goes back to normal. */
export async function setOdataAnswer(service: string, answer: OdataAnswer | null): Promise<void> {
	const path = `/answers/${encodeURIComponent(service)}`;
	if (answer) await call(path, z.unknown(), { method: 'PUT', body: JSON.stringify(answer) });
	else await call(path, z.unknown(), { method: 'DELETE' });
}

export async function clearOdataRequests(): Promise<void> {
	await call('/requests', z.unknown(), { method: 'DELETE' });
}

/** Brings back the data of the files under sap-tests/odata/mock/data: what was written is gone. */
export async function resetOdataData(): Promise<void> {
	await call('/reset', z.unknown(), { method: 'POST', body: '{}' });
}

/** One logged request with its bodies. */
export function odataRequest(seq: number): Promise<OdataRequest> {
	return call(`/requests/${seq}`, OdataRequestSchema);
}

export function odataEntitySets(service: string): Promise<OdataEntitySet[]> {
	return call(`/services/${encodeURIComponent(service)}/sets`, OdataEntitySetsSchema);
}

export function odataRows(service: string, set: string, top: number): Promise<OdataRows> {
	return call(
		`/services/${encodeURIComponent(service)}/sets/${encodeURIComponent(set)}?top=${top}`,
		OdataRowsSchema
	);
}

const sleep = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

/**
 * Live view for the Mock OData page: status, where it serves, the newest requests and the answers per service.
 * Polls the mock once a second and yields only when something changed.
 */
export async function* watchOdata(): AsyncGenerator<OdataSnapshot, void, void> {
	let instance: string | undefined;
	let odataUrl: string | undefined;
	let services: OdataService[] = [];
	let requests: OdataRequestSummary[] = [];
	let cursor = 0;
	let last = '';
	for (;;) {
		const status = odataStatus();
		let snapshot: OdataSnapshot = {
			status,
			services: [],
			requests: [],
			answers: {},
			forTests: false,
			// The Mock OData page is a technical tool and speaks English.
			testsBlocked: blockedText('en')
		};
		if (status.running) {
			try {
				// oxlint-disable-next-line no-await-in-loop
				const info = await call('/info', OdataInfoSchema);
				if (info.instance !== instance) {
					// Started again: its numbering begins anew.
					instance = info.instance;
					odataUrl = info.odataUrl;
					services = info.services;
					requests = [];
					cursor = 0;
				}
				// oxlint-disable-next-line no-await-in-loop
				const [list, answers] = await Promise.all([
					call(`/requests?after=${cursor}&limit=${KEEP}`, OdataRequestListSchema),
					call('/answers', z.record(z.string(), OdataAnswerSchema))
				]);
				// Drops what the mock no longer holds: cleared (from this page or another) or let go beyond its limit.
				const { oldest } = list;
				requests = [...requests, ...list.requests]
					.filter((r) => oldest !== null && r.seq >= oldest)
					.slice(-KEEP);
				cursor = list.cursor;
				snapshot = {
					status,
					odataUrl,
					services,
					requests,
					answers,
					forTests: held.running?.forTests ?? false,
					// The Mock OData page is a technical tool and speaks English.
					testsBlocked: blockedText('en')
				};
			} catch (error) {
				snapshot = {
					...snapshot,
					status: { ...status, error: error instanceof Error ? error.message : String(error) },
					odataUrl,
					services,
					requests,
					// What runs started now get, also while the control API does not answer.
					forTests: held.running?.forTests ?? false
				};
			}
		} else {
			instance = undefined;
			requests = [];
			cursor = 0;
		}
		const text = JSON.stringify(snapshot);
		if (text !== last) {
			last = text;
			yield snapshot;
		}
		// oxlint-disable-next-line no-await-in-loop
		await sleep(1000);
	}
}
