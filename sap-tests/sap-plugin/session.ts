// Saved sign-in sessions. The sign-in projects in playwright.config.ts (setup/sign-in.setup.ts)
// sign in once per run, without a trace, and save the session; the tests of each system's project
// start with it. So the password is typed only where nothing records it: a trace holds the value of a
// filled password field in its page snapshots and the login request in its network log.
// A saved session is as good as the password while it lasts: the file is readable by its owner
// only, and the sign-out after the tests (setup/sign-out.setup.ts) ends an SAP system's session and
// deletes the file.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Page } from '@playwright/test';

/** Where a system's session is saved: sap-tests/.auth (gitignored), separate from recordings. */
export function sessionFile(system: string): string {
	return resolve(import.meta.dirname, '..', '.auth', `${system}-session.json`);
}

/** Writes the file for its owner only, in a folder for its owner only, whatever was there before. */
function writePrivate(file: string, text: string) {
	const folder = dirname(file);
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	// mkdir leaves an existing folder as it is, and writeFile an existing file's mode.
	chmodSync(folder, 0o700);
	rmSync(file, { force: true });
	writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
}

/**
 * Replaces the saved session with an empty one. The setup does this before it signs in, so a
 * failed or skipped sign-in never leaves an older session behind for the tests.
 */
export function clearSession(system: string) {
	writePrivate(sessionFile(system), JSON.stringify({ cookies: [], origins: [] }));
}

/** Saves the signed-in state of the page's browser context for the tests. */
export async function saveSession(page: Page, system: string) {
	const state = await page.context().storageState();
	writePrivate(sessionFile(system), JSON.stringify(state));
}

/** Deletes the saved session: after the sign-out, nothing is left that could be replayed. */
export function removeSession(system: string) {
	rmSync(sessionFile(system), { force: true });
}

/**
 * Runs a sign-in and, if it fails, empties the page's password fields before the error is
 * reported: on a failure Playwright writes the page's accessibility tree, field values included,
 * to error-context.md. In every frame: a login form can sit in one.
 */
export async function signingIn(page: Page, signIn: () => Promise<void>) {
	try {
		await signIn();
	} catch (error) {
		for (const frame of page.frames())
			await frame
				.locator('input[type="password"]')
				.evaluateAll((fields) => {
					for (const field of fields) if (field instanceof HTMLInputElement) field.value = '';
				})
				.catch(() => undefined);
		throw error;
	}
}
