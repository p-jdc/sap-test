// Ends, after the tests of a system that signs in with the SAP login, the session they ran with,
// and deletes the saved session. Each such system's sign-in project names this as its teardown
// (playwright.config.ts), so it runs once the last test that depends on the sign-in is done. A
// trace of a failed test holds the session's cookies; signed out, they open nothing.
// Systems with a login page of their own (Ariba, an identity service) keep their saved session:
// they have no address in common that ends it, and the app's recorder starts from it.
import { existsSync } from 'node:fs';
import {
	test as teardown,
	removeSession,
	signInSystems,
	signOut,
	signOutTag,
	type Page,
	type SignInSystem
} from '../sap-plugin';
import { ownsSession, sessionFile } from '../sap-plugin/session';
import { userSessionKey } from '../sap-plugin/users';

// Like the sign-in: this browser holds the session, and no trace or video may record it.
teardown.use({ trace: 'off', video: 'off', screenshot: 'off' });

/**
 * Signs out the session saved under `key` with this page and deletes it, unless another
 * Playwright process in this checkout has signed in since: the saved session is then its own, and
 * its tests still run with it. This run's session ends by the system's time limit.
 */
async function endSession(page: Page, system: SignInSystem, key: string, who: string) {
	if (!ownsSession(key)) {
		console.warn(`Left the saved session of ${who} alone: another test run has signed in since.`);
		return;
	}
	try {
		await signOut(page, system);
	} catch (error) {
		// The tests are done and their result stands; a system that cannot be reached now ends the
		// session by its own time limit.
		console.warn(
			`Could not sign out ${who}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
		);
	} finally {
		removeSession(key);
	}
}

for (const system of signInSystems().filter((s) => s.signIn.method === 'sapLogin')) {
	// The app's run page knows the sign-out by the start of this title (src/lib/shared/format.ts).
	teardown(`sign out of ${system.title}`, { tag: signOutTag(system) }, async ({ page }) => {
		await endSession(page, system, system.id, `of ${system.title}`);
	});

	// Each test user's session, in a browser context that starts with it (sap-plugin/users.ts).
	for (const user of system.users ?? [])
		teardown(
			`sign out of ${system.title} as ${user.id}`,
			{ tag: signOutTag(system) },
			async ({ browser, baseURL, ignoreHTTPSErrors }) => {
				const key = userSessionKey(system.id, user.id);
				// A user that is not set up had no sign-in (setup/sign-in.setup.ts): nothing to end.
				if (!existsSync(sessionFile(key))) return;
				const context = await browser.newContext({
					baseURL,
					ignoreHTTPSErrors,
					storageState: sessionFile(key)
				});
				try {
					await endSession(
						await context.newPage(),
						system,
						key,
						`of ${system.title} as ${user.id}`
					);
				} finally {
					await context.close();
				}
			}
		);
}
