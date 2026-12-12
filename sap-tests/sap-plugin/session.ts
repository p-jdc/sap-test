// Saved sign-in sessions. The sign-in projects in playwright.config.ts (setup/sign-in.setup.ts)
// sign in once per run, without a trace, and save the session; the tests of each system's project
// start with it. So the password is typed only where nothing records it: a trace holds the value of a
// filled password field in its page snapshots and the login request in its network log.
// A saved session is as good as the password while it lasts: the file is readable by its owner
// only, and the sign-out after the tests (setup/sign-out.setup.ts) ends an SAP system's session and
// deletes the file.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Page } from '@playwright/test';

/**
 * Where a system's session is saved: sap-tests/.auth (gitignored), separate from recordings. A test
 * user's session is saved under `<system>.<user>` (users.ts), with the same rules.
 */
export function sessionFile(system: string): string {
	return resolve(import.meta.dirname, '..', '.auth', `${system}-session.json`);
}

/**
 * Names the run of this Playwright process: set by the global setup in the main process, which
 * the workers inherit. Two processes in one checkout (a terminal and an editor, say) share the
 * session files, and each may end only the session it saved itself.
 */
export const RUN = 'SAP_SIGNIN_RUN';

/** Beside the session: the run that wrote it. */
const ownerFile = (system: string) => `${sessionFile(system)}.run`;
const thisRun = (env: NodeJS.ProcessEnv) => env[RUN] ?? '';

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
export function clearSession(system: string, env: NodeJS.ProcessEnv = process.env) {
	// The owner first: from here on the file is this run's, also while its sign-in is under way.
	writePrivate(ownerFile(system), thisRun(env));
	writePrivate(sessionFile(system), JSON.stringify({ cookies: [], origins: [] }));
	rmSync(failureFile(system), { force: true });
}

/** Beside a test user's session: why its sign-in failed (users.ts). */
const failureFile = (key: string) => `${sessionFile(key)}.failed`;

/**
 * Notes why a test user's sign-in failed, for the tests that would use the user: they fail with
 * this reason instead of starting signed out. The text names settings, never their values.
 */
export function noteSignInFailure(key: string, reason: string) {
	writePrivate(failureFile(key), reason);
}

/** Why the sign-in of this session failed in this run, if it did. */
export function signInFailure(key: string): string | undefined {
	try {
		return readFileSync(failureFile(key), 'utf8');
	} catch {
		return undefined;
	}
}

/** True when the saved session holds a sign-in: it has cookies, not the empty one of clearSession. */
export function hasSession(key: string): boolean {
	try {
		const state: unknown = JSON.parse(readFileSync(sessionFile(key), 'utf8'));
		return (
			typeof state === 'object' &&
			state !== null &&
			'cookies' in state &&
			Array.isArray(state.cookies) &&
			state.cookies.length > 0
		);
	} catch {
		return false;
	}
}

/** Saves the signed-in state of the page's browser context for the tests. */
export async function saveSession(
	page: Page,
	system: string,
	env: NodeJS.ProcessEnv = process.env
) {
	const state = await page.context().storageState();
	writePrivate(ownerFile(system), thisRun(env));
	writePrivate(sessionFile(system), JSON.stringify(state));
}

/**
 * True when the saved session is the one this run's sign-in wrote. False once another Playwright
 * process in the same checkout has signed in since: the file then holds that process's session,
 * which its tests still need.
 */
export function ownsSession(system: string, env: NodeJS.ProcessEnv = process.env): boolean {
	try {
		return readFileSync(ownerFile(system), 'utf8') === thisRun(env);
	} catch {
		// No note of an owner: a session from before there were notes, or none at all.
		return true;
	}
}

/** Deletes the saved session: after the sign-out, nothing is left that could be replayed. */
export function removeSession(system: string) {
	rmSync(sessionFile(system), { force: true });
	rmSync(ownerFile(system), { force: true });
	rmSync(failureFile(system), { force: true });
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
