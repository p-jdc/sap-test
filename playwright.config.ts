import { defineConfig } from '@playwright/test';
import { connect, createServer, type Server } from 'node:net';

// The app's own end-to-end tests (not the SAP suite in sap-tests/). They build and preview the
// app, then drive it like a user, including a real run of the offline _demo tests.
const executablePath = process.env.CHROMIUM_PATH || undefined;

/** Whether something answers on the port, on one of the addresses "localhost" stands for. */
async function taken(port: number): Promise<boolean> {
	// By connecting, as Playwright checks it: a test bind to 127.0.0.1 succeeds on macOS while another
	// program listens on the port on all addresses.
	const tries = ['127.0.0.1', '::1'].map(
		(host) =>
			new Promise<boolean>((done) => {
				const probe = connect({ port, host });
				const end = (answer: boolean) => {
					probe.destroy();
					done(answer);
				};
				probe.setTimeout(1000, () => {
					end(false);
				});
				probe.once('connect', () => {
					end(true);
				});
				probe.once('error', () => {
					end(false);
				});
			})
	);
	return (await Promise.all(tries)).some(Boolean);
}

/** How far above a pair's first port its reservation lies: 4180 is held on 14180. */
const RESERVATION = 10_000;

/**
 * Whether this process runs the tests. The file is also loaded to list the tests and by the test
 * servers of editors and AI assistants, which live long and start nothing: those reserve nothing.
 */
const RUNS_TESTS = process.argv[2] === 'test' && !process.argv.includes('--list');

/**
 * Reserves a pair of ports for this run: the reservation, or nothing when another run holds it. The servers bind their ports
 * late, the first after the build and the second after the first answers, and a run of another
 * checkout that starts meanwhile would find the pair free and end up testing this run's server. So
 * the run listens on a port that stands for the pair for as long as it lives. The system gives a
 * port to one process only and takes it back when that process ends, however it ends. Whoever
 * connects is told which checkout holds the pair.
 */
function reserve(first: number): Promise<Server | null> {
	return new Promise((done) => {
		const held = createServer((asking) => {
			asking.on('error', () => {
				// Someone who hung up early: nothing to tell them.
			});
			asking.end(`${process.cwd()}\n`);
		});
		held.once('error', () => {
			done(null);
		});
		held.listen(first + RESERVATION, '127.0.0.1', () => {
			// Held until the run ends, without keeping it alive.
			held.unref();
			done(held);
		});
	});
}

/** The checkout whose run has reserved the pair; empty when the pair is not reserved (or not by a run). */
function reservedBy(first: number): Promise<string> {
	return new Promise((done) => {
		const asking = connect({ port: first + RESERVATION, host: '127.0.0.1' });
		let said = '';
		const end = (answer: string) => {
			asking.destroy();
			done(answer);
		};
		asking.setEncoding('utf8');
		asking.setTimeout(1000, () => {
			end('');
		});
		asking.on('data', (text: string) => {
			said += text;
		});
		asking.once('end', () => {
			end(said.trim());
		});
		asking.once('error', () => {
			end('');
		});
	});
}

const alreadyRunning = (port: number) =>
	new Error(
		`The e2e tests of this checkout are already running, on ports ${port} and ${port + 1}. Wait until they have ended.`
	);

/**
 * The port of the first preview server; the second takes the next one. 4180, or the next pair above
 * that no run of another checkout has reserved and nothing listens on, so that two checkouts can run
 * their e2e tests at the same time. A second run in the same checkout is refused: it would build the
 * app anew under the servers of the first. E2E_PORT names the first port by hand, and with
 * PW_REUSE_SERVER the servers are meant to be running: both take the port as it is, without a
 * reservation.
 */
async function firstPort(): Promise<number> {
	const given = process.env.E2E_PORT || undefined;
	const wanted = Number(given ?? 4180);
	if (!Number.isInteger(wanted) || wanted < 1024 || wanted > 65_534 - RESERVATION)
		throw new Error(
			`E2E_PORT is "${given}": it must be a port number from 1024 to ${65_534 - RESERVATION}.`
		);
	if (given || process.env.PW_REUSE_SERVER) return wanted;
	// A load of this file after the first has the first one's choice in its environment. The workers
	// of a run, which are other processes, take it. So does a run itself, should it load the file
	// again: it holds the reservation. A process that reserves nothing (a test server, which lives
	// long and loads the file for every run it starts) looks again, since the pair it found last
	// time may be another checkout's by now.
	const chosen = Number(process.env.E2E_PORT_CHOSEN);
	const byThisProcess = process.env.E2E_PORT_CHOSEN_BY === String(process.pid);
	if (chosen && (RUNS_TESTS || !byThisProcess)) return chosen;
	const pairs = Array.from({ length: 50 }, (_, n) => wanted + 2 * n);
	if (RUNS_TESTS) {
		// Every pair is asked, not only the ones this run would come by: the other run of this checkout
		// may sit on a later pair, taken while an earlier one was still in use.
		const holders = await Promise.all(pairs.map((port) => reservedBy(port)));
		const own = pairs.find((_, n) => holders[n] === process.cwd());
		if (own !== undefined) throw alreadyRunning(own);
	}
	// One pair after the other: the first one that is free is taken.
	/* oxlint-disable no-await-in-loop */
	for (const port of pairs) {
		// Reserved before the pair is looked at, so that of two runs starting together one goes on.
		const held = RUNS_TESTS ? await reserve(port) : null;
		if (RUNS_TESTS && !held) {
			// Two runs of this checkout that started together: the other one was first.
			if ((await reservedBy(port)) === process.cwd()) throw alreadyRunning(port);
			continue;
		}
		if (!RUNS_TESTS && (await taken(port + RESERVATION))) continue;
		if (!(await taken(port)) && !(await taken(port + 1))) return port;
		// Something else listens on the pair: its reservation is given back, so that it names no pair
		// this run does not use.
		if (held)
			await new Promise<void>((closed) => {
				held.close(() => {
					closed();
				});
			});
	}
	/* oxlint-enable no-await-in-loop */
	throw new Error(`No free pair of ports for the e2e servers from ${wanted} to ${wanted + 99}.`);
}

const port = await firstPort();
// The workers load this file again and the tests read it: all of them get the port found here.
// Not in E2E_PORT, which stays what the user gave.
if (process.env.E2E_PORT_CHOSEN !== String(port)) {
	process.env.E2E_PORT_CHOSEN = String(port);
	process.env.E2E_PORT_CHOSEN_BY = String(process.pid);
}

export default defineConfig({
	testDir: 'tests',
	timeout: 60_000,
	// CI uploads the HTML report as an artifact when the job fails.
	reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
	forbidOnly: !!process.env.CI,
	webServer: [
		{
			// The switches of the AI assistants start off, whatever an interrupted run left behind.
			command: 'rm -f .data-e2e/ai-switches.json && bun run build && bun run preview',
			port,
			timeout: 180_000,
			reuseExistingServer: !!process.env.PW_REUSE_SERVER,
			// Keeps e2e runs out of the real run history. The Mock IDoc page's receiver and the Mock PLC's PLC ports
			// (mode "Wait for EWM") take free ports on this computer, whatever the environment sets up for SAP. Fixed
			// ones, such as the PLCs' default 47101 and up, lie in the range Linux hands out for free ports and
			// outgoing connections, so another process can hold them (it did in CI).
			env: {
				TEST_APP_DATA_DIR: '.data-e2e',
				TEST_APP_PLANNER: '',
				TEST_APP_GENERATOR: '',
				TEST_APP_HEALER: '',
				DEV_HTTP: '1',
				PREVIEW_PORT: String(port),
				MFS_HOST: '127.0.0.1',
				MFS_BASE_PORT: '0',
				MFS_EMULATOR_URL: '',
				MFS_EMULATOR_TOKEN: '',
				IDOC_PORT: '0',
				IDOC_HOST: '',
				IDOC_HUB_URL: '',
				IDOC_HUB_TOKEN: '',
				IDOC_TLS_CERT: '',
				IDOC_TLS_KEY: '',
				IDOC_TLS_CA: '',
				IDOC_TLS_CLIENT_FINGERPRINT: '',
				IDOC_USER: '',
				IDOC_PASSWORD: '',
				// Sending goes to stand-ins only: never into an SAP system this computer has set up.
				TEST_APP_IDOC_STAND_INS: 'only'
			}
		},
		{
			// The same build with sign-in on (tests/sign-in.test.ts), from an empty data directory.
			// Waits for the first server, which builds. A second preview of one project is refused by
			// Vite's process lock (since 8.4) unless it is bypassed.
			command: `rm -rf .data-e2e-auth && until curl -sf -o /dev/null http://localhost:${port}/; do sleep 1; done && bun run preview --bypass-lock`,
			port: port + 1,
			timeout: 240_000,
			reuseExistingServer: !!process.env.PW_REUSE_SERVER,
			env: {
				TEST_APP_DATA_DIR: '.data-e2e-auth',
				DEV_HTTP: '1',
				PREVIEW_PORT: String(port + 1),
				TEST_APP_AUTH: 'passkey',
				// oxlint-disable-next-line secure-coding/no-hardcoded-credentials -- fixed token of the local e2e server, not a secret
				TEST_APP_SETUP_TOKEN: 'e2e-setup-token-0123456789abcdef',
				TEST_APP_RECOVERY: 'on',
				// oxlint-disable-next-line secure-coding/no-hardcoded-credentials -- fixed token of the local e2e server, not a secret
				TEST_APP_RECOVERY_TOKEN: 'e2e-recovery-token-0123456789abcdef'
			}
		}
	],
	use: {
		baseURL: `http://localhost:${port}`,
		// A failed test leaves a trace (the page at each step, its requests and console) under test-results/,
		// which CI uploads: a failure that happens once can then be explained without happening again.
		trace: 'retain-on-failure',
		launchOptions: executablePath ? { executablePath } : {}
	}
});
