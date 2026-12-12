import { defineConfig } from '@playwright/test';

// The app's own end-to-end tests (not the SAP suite in sap-tests/). They build and preview the
// app, then drive it like a user, including a real run of the offline _demo tests.
const executablePath = process.env.CHROMIUM_PATH || undefined;

/**
 * The port of the first preview server; the second takes the next one. 4180, or E2E_PORT: a second
 * checkout that runs its e2e tests at the same time names another port there. A port that is taken
 * stops the run ("already used"), the first at once and the second when its server's turn comes,
 * after the build; the run does not move on to another port by itself.
 */
function firstPort(): number {
	const given = process.env.E2E_PORT || undefined;
	const first = Number(given ?? 4180);
	if (!Number.isInteger(first) || first < 1024 || first > 65_534)
		throw new Error(`E2E_PORT is "${given}": it must be a port number from 1024 to 65534.`);
	return first;
}

const port = firstPort();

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
