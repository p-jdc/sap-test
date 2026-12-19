// Runs in Playwright's main process before the first worker starts (playwright.config.ts,
// `globalSetup`): from here on the systems' passwords are held by the main process, and the
// workers' environment has none (sign-in-broker.ts): each system's own user and its further users.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESTRUCTIVE_TAG } from './destructive';
import { protectedLandscape, TARGET_SETTING } from './landscape';
import { RUN_DIR_SETTING } from './preflight-problems';
import { RUN } from './session';
import { startBroker } from './sign-in-broker';
import { signInSystems, systemsInFile } from './systems';
import { signInAccounts } from './systems-schema';

export default async function globalSetup(): Promise<() => Promise<void>> {
	// The workers inherit it: the sign-out ends only the session this run saved (session.ts).
	process.env[RUN] ??= randomUUID();
	// playwright.config.ts left these tests out; Playwright itself does not say so.
	const shut = protectedLandscape(systemsInFile());
	if (shut)
		console.log(
			`${shut.title} (${TARGET_SETTING}=${shut.id}) is protected: tests tagged ${DESTRUCTIVE_TAG} are left out of this run. To list them, without ${TARGET_SETTING}: npx playwright test --list --grep ${DESTRUCTIVE_TAG}`
		);
	// Where the workers leave whether the API user could sign in (preflight.ts, `apiSignIn`), so
	// that a refused one is tried once per run, not once per worker.
	const made = process.env[RUN_DIR_SETTING] ? undefined : mkdtempSync(join(tmpdir(), 'sap-run-'));
	if (made) process.env[RUN_DIR_SETTING] = made;
	const stopBroker = await startBroker(signInAccounts(signInSystems()));
	return async () => {
		await stopBroker();
		if (made) rmSync(made, { recursive: true, force: true });
	};
}
