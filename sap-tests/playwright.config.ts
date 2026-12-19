// Guide §4.3. Trace, screenshot and video are kept for every failed test.
// One test at a time against the systems under test, unless SAP_TEST_WORKERS says otherwise
// (sap-plugin/workers.ts); the mock suites set their own number in package.json.
import 'dotenv/config';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import type { SapOptions } from './sap-plugin';
import { applyTarget, destructiveFilter } from './sap-plugin/landscape';
import { acceptsSelfSigned, SELF_SIGNED_SETTING } from './sap-plugin/self-signed';
import { withoutPasswords } from './sap-plugin/sign-in-broker';
import { signInAccounts } from './sap-plugin/systems-schema';
import {
	signInProject,
	signInSystems,
	signInTag,
	signOutProject,
	signOutTag,
	systemsInFile,
	testFiles
} from './sap-plugin/systems';
import { unreadIgnore, UNREAD_SETTING } from './sap-plugin/unread';
import { testWorkers, WORKERS_SETTING } from './sap-plugin/workers';

// The run's target (SAP_TEST_TARGET; systems.json, `targets`): its settings' values under the
// system's plain names, before anything reads them, and no other target's in the run.
applyTarget(systemsInFile());

// Optional escape hatch for machines where `npx playwright install` cannot download
// the browser build (CI sandboxes, locked-down laptops).
const executablePath = process.env.CHROMIUM_PATH || undefined;

// SAP_API_MOCK=1 (`bun run test:api:mock`): the API tests call the local OData mock in odata/mock
// instead of an SAP system, overriding any SAP_API_* values from .env. Bun runs it, as in the app.
// The test data catalog's values are then those the mock knows (odata/mock/test-data.json).
const odataMock = process.env.SAP_API_MOCK === '1';
const mockPort = Number(process.env.ODATA_MOCK_PORT || 4010);
if (odataMock)
	Object.assign(process.env, {
		SAP_API_URL: `http://127.0.0.1:${mockPort}`,
		SAP_API_USERNAME: 'mock',
		SAP_API_PASSWORD: 'mock',
		SAP_CLIENT: '',
		SAP_TEST_DATA: join(import.meta.dirname, 'odata', 'mock', 'test-data.json'),
		// preflight-problems.ts, MOCK_VALUES_SETTING: here the same file.
		SAP_API_MOCK_VALUES: join(import.meta.dirname, 'odata', 'mock', 'test-data.json')
	});

// IDOC_HUB_MOCK=1 (`bun run test:idoc`): Playwright starts the IDoc receiver (idoc/server.mts) on this computer,
// and the idocInbox fixture reads its inbox. The receiver takes free ports. Fixed ones, such as its defaults
// 47200 and 47201, lie in the range Linux hands out for free ports and outgoing connections, so another process
// can hold them (in CI, the Mock PLC that runs just before did). Playwright reads both addresses from the
// receiver's ready line (`wait` below) into IDOC_HUB_URL, its control API, and IDOC_MOCK_URL, the endpoint tests
// post IDocs to in SAP's place. IDocs the tests send into SAP (idocSender) go to a stand-in for SAP in the
// receiver's process (IDOC_FAKE_SAP). That replaces any IDOC_HUB_URL from the environment file, and the workers
// inherit both.
const idocMock = process.env.IDOC_HUB_MOCK === '1';
// The SAP systems the IDoc receiver sends into, and their logins, are the receiver's alone: tests send through it.
// The Octane importer's address and API key, the repository UFT tests are read from with its token, and the
// Signavio workspace with its technical user are the app's alone. dotenv may have loaded them from the environment file; no test or worker keeps them.
for (const name of Object.keys(process.env))
	if (/^(IDOC_(S4|EWM)_|OCTANE_|UFT_GIT_|SIGNAVIO_)/.test(name)) delete process.env[name];
/** The settings each SAP system IDocs are sent into has (IDOC_S4_URL and so on; idoc/server.mts). */
const SAP_SETTINGS = [
	'URL',
	'CLIENT',
	'SERVICE',
	'USER',
	'PASSWORD',
	'TLS_CERT',
	'TLS_KEY',
	'TLS_CA',
	'TIMEOUT_MS'
];
if (idocMock) process.env.IDOC_HUB_TOKEN = '';

// MFS_MOCK=1 (`bun run test:mfs`): tests with the `mfs` fixture (sap-plugin/mfs.ts) run against a local
// Mock PLC with the simulated EWM instead of one from MFS_EMULATOR_URL. Bun runs it, as in the app.
// MFS_SPEED sets its time factor (default 10, so scenarios take seconds).
const mfsMock = process.env.MFS_MOCK === '1';
const mfsMockPort = Number(process.env.MFS_MOCK_PORT || 4020);
if (mfsMock) {
	process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${mfsMockPort}`;
	delete process.env.MFS_EMULATOR_TOKEN;
}
type WebServer = {
	command: string;
	/** Ready once this answers, or (with `wait`) once the output matches. */
	url?: string;
	wait?: { stdout: RegExp };
	env: Record<string, string>;
	reuseExistingServer: boolean;
};
const webServers: WebServer[] = [
	...(odataMock
		? [
				{
					command: 'bun odata/mock/server.mts',
					url: `http://127.0.0.1:${mockPort}/health`,
					// The control API takes a free port; the API tests don't use it.
					env: {
						ODATA_MOCK_PORT: String(mockPort),
						ODATA_CONTROL_PORT: '0',
						ODATA_CONTROL_TOKEN: ''
					},
					reuseExistingServer: false
				}
			]
		: []),
	...(mfsMock
		? [
				{
					command: 'bun mfs/server.mts',
					url: `http://127.0.0.1:${mfsMockPort}/health`,
					env: {
						MFS_FAKE_EWM: '1',
						MFS_CONTROL_PORT: String(mfsMockPort),
						MFS_BASE_PORT: '0',
						// The PLC ports stay on this computer and the tests get the warehouse they are written
						// for, whatever the environment file sets up for a real EWM (MFS_HOST, MFS_SETUP).
						MFS_HOST: '127.0.0.1',
						MFS_SETUP: 'sap-example',
						MFS_SPEED: process.env.MFS_SPEED || '10'
					},
					reuseExistingServer: false
				}
			]
		: []),
	...(idocMock
		? [
				{
					command: 'bun idoc/server.mts',
					// Ready once it prints its addresses; the named groups become IDOC_MOCK_URL and IDOC_HUB_URL.
					wait: {
						stdout:
							/IDOC_READY \{"idocUrl":"(?<idoc_mock_url>[^"]+)","controlUrl":"(?<idoc_hub_url>[^"]+)"\}/
					},
					// Playwright adds these to the whole environment, .env included: a login, certificates or a
					// token set there for a real receiver are cleared, so the local one runs plain and open.
					env: {
						IDOC_HOST: '127.0.0.1',
						IDOC_PORT: '0',
						IDOC_CONTROL_HOST: '127.0.0.1',
						IDOC_CONTROL_PORT: '0',
						IDOC_USER: '',
						IDOC_PASSWORD: '',
						IDOC_TLS_CERT: '',
						IDOC_TLS_KEY: '',
						IDOC_TLS_CA: '',
						IDOC_TLS_CLIENT_FINGERPRINT: '',
						IDOC_CONTROL_TOKEN: '',
						IDOC_FAKE_SAP: '1',
						// No SAP system: every one goes to its own stand-in.
						...Object.fromEntries(
							['S4', 'EWM'].flatMap((system) =>
								SAP_SETTINGS.map((name) => [`IDOC_${system}_${name}`, ''])
							)
						)
					},
					reuseExistingServer: false
				}
			]
		: [])
];

// Each system of systems.json gets a sign-in project, which signs in once per run without a trace
// and runs only when a selected test needs it, and a project for its tests, which start with the
// saved session (sap-plugin/session.ts). The test agents' seed-signed-in.spec.ts belongs to each.
const systems = signInSystems();
// A worker loads this file, and with it the environment file, again: the systems' passwords, which
// the main process holds since the global setup (sap-plugin/sign-in-broker.ts), stay out of it.
withoutPasswords(signInAccounts(systems));
const SIGNED_IN_SEED = /[\\/]tests[\\/]_agents[\\/]seed-signed-in\.spec\.ts$/;
// Test files an AI assistant of the Test Lab app wrote that nobody has read yet: no project loads
// them (sap-plugin/unread.ts). A project with an ignore list of its own names them there too.
const unread = unreadIgnore(process.env[UNREAD_SETTING]);
const browser = { ...devices['Desktop Chrome'] };
// The password is typed only in the sign-in projects: no trace (it would record the filled field
// and the login request) and no video.
const signIn = { ...browser, trace: 'off', video: 'off' } as const;
// An SAP system on the host of SAP_SELF_SIGNED_HOST (a trial appliance with its own certificate)
// gets a browser without the certificate check, for every address it reaches (self-signed.ts);
// every other system keeps the full check.
const certificate = (system: (typeof systems)[number]) =>
	system.signIn.method === 'sapLogin' &&
	acceptsSelfSigned(process.env[system.env.url], process.env[SELF_SIGNED_SETTING])
		? // oxlint-disable-next-line secure-coding/require-secure-defaults -- off by default; only for an SAP system on the host the person named in SAP_SELF_SIGNED_HOST (README)
			{ ignoreHTTPSErrors: true }
		: {};

export default defineConfig<SapOptions>({
	webServer: webServers.length > 0 ? webServers : undefined,
	// Takes the systems' passwords out of the environment before the first worker starts.
	globalSetup: './sap-plugin/global-setup.ts',
	testDir: './tests',
	testIgnore: unread,
	// A run on a protected landscape (pre-production) leaves out the tests tagged @destructive
	// (sap-plugin/destructive.ts), for every project. The global setup says so in the run's output.
	...destructiveFilter(systemsInFile()),
	// Results and report in this folder, named outright: left to itself, Playwright puts them next to
	// the package.json, which is the project root's. There they lay among the results of the app's
	// e2e tests, and CI, which uploads sap-tests/test-results and sap-tests/playwright-report when a
	// test fails, found nothing to upload.
	// The app's healer starts Playwright's MCP server, which takes no --output: its traces,
	// screenshots and videos of SAP screens go to the healer's folder of the run through the setting.
	outputDir: process.env.SAP_TESTS_OUTPUT_DIR || join(import.meta.dirname, 'test-results'),
	timeout: 120_000,
	expect: { timeout: 15_000 },
	workers: testWorkers(process.env[WORKERS_SETTING]),
	retries: process.env.CI ? 1 : 0,
	// PLAYWRIGHT_HTML_OUTPUT_DIR, which the app and pregate set, comes before this folder.
	reporter: [['html', { outputFolder: join(import.meta.dirname, 'playwright-report') }], ['list']],
	use: {
		baseURL: process.env.SAP_URL,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		video: 'retain-on-failure',
		launchOptions: {
			...(executablePath ? { executablePath } : {}),
			// A test agent's session with limited hosts (sap-plugin/agent-hosts.ts): WebRTC would send
			// packets past the session's proxy.
			...(process.env.SAP_AGENT_PROXY
				? { args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] }
				: {})
		}
	},
	projects: [
		...systems.map((system) => ({
			name: signInProject(system),
			testDir: './setup',
			testMatch: 'sign-in.setup.ts',
			grep: new RegExp(`${signInTag(system)}(?:\\s|$)`),
			// After the last test that needs the session: an SAP system's is ended and deleted.
			...(system.signIn.method === 'sapLogin' ? { teardown: signOutProject(system) } : {}),
			use: { ...signIn, ...certificate(system), baseURL: process.env[system.env.url] }
		})),
		...systems
			.filter((system) => system.signIn.method === 'sapLogin')
			.map((system) => ({
				name: signOutProject(system),
				testDir: './setup',
				testMatch: 'sign-out.setup.ts',
				grep: new RegExp(`${signOutTag(system)}(?:\\s|$)`),
				// With the saved session, which it ends; like the sign-in without trace or video.
				use: {
					...signIn,
					...certificate(system),
					system: system.id,
					baseURL: process.env[system.env.url]
				}
			})),
		// First of the projects no other one depends on: the test agents' MCP server uses it when a
		// tool call names no project.
		{
			name: 'chromium',
			testIgnore: [...systems.map((s) => testFiles(s)), SIGNED_IN_SEED, ...unread],
			// One language for the tests without sign-in, whatever the computer's: UI5 writes its own
			// texts (the buttons of a confirmation, "Ja"/"Nein" under German) in the browser's language,
			// which without a locale here is whatever Chromium takes from the computer it runs on. An SAP
			// system's tests keep theirs: there the language comes from the test user's logon language
			// (systems.json).
			use: { ...browser, locale: 'en-US' }
		},
		...systems.map((system) => ({
			name: system.id,
			testMatch: [testFiles(system), SIGNED_IN_SEED],
			dependencies: [signInProject(system)],
			// A relative address in a test of this system means this system, not SAP.
			use: {
				...browser,
				...certificate(system),
				system: system.id,
				baseURL: process.env[system.env.url]
			}
		}))
	]
});
