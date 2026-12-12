import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

vi.mock('$app/server', () => ({ getRequestEvent: () => null }));

const freshDataDir = () => mkdtempSync(join(tmpdir(), 'auth-start-'));

/** For the first load of the sign-in and its libraries: on a busy machine more than a test's 5 s. */
const LOAD_TIMEOUT_MS = 60_000;

// Loaded once here, so the first test does not pay for it: after vi.resetModules() the modules run
// again, but are not read and compiled again. On its own data directory, as paths.ts reads it when
// it is imported.
beforeAll(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', freshDataDir());
	await import('./auth.js');
}, LOAD_TIMEOUT_MS);

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test starts the sign-in on
// its own database.
beforeEach(() => {
	vi.stubEnv('TEST_APP_DATA_DIR', freshDataDir());
	vi.stubEnv('TEST_APP_RECOVERY_TOKEN', '');
	vi.resetModules();
	vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

async function addAdmin(banned: boolean) {
	const { database } = await import('../db/database.js');
	const { user } = await import('../db/schema.js');
	database()
		.insert(user)
		.values({
			id: 'a',
			name: 'Ada Admin',
			email: 'a@users.invalid',
			emailVerified: false,
			createdAt: new Date(),
			updatedAt: new Date(),
			role: 'admin',
			banned
		})
		.run();
}

const start = async () => (await import('./auth.js')).signIn();

test('TEST_APP_RECOVERY=on left set does not start the app while an admin can sign in', async () => {
	await addAdmin(false);
	vi.stubEnv('TEST_APP_RECOVERY', 'on');
	await expect(start()).rejects.toThrow('TEST_APP_RECOVERY=force');
	expect(console.log).not.toHaveBeenCalled();
});

test('TEST_APP_RECOVERY=force logs the recovery link all the same', async () => {
	await addAdmin(false);
	vi.stubEnv('TEST_APP_RECOVERY', 'force');
	const { store } = await start();
	expect(console.log).toHaveBeenCalledWith(expect.stringContaining('/signin#recover='));
	expect(store.activity().map((a) => a.what)).toContainEqual(
		expect.stringMatching(/^Recovery link opened: valid until /)
	);
});

test('TEST_APP_RECOVERY=on works when the only admin is blocked', async () => {
	await addAdmin(true);
	vi.stubEnv('TEST_APP_RECOVERY', 'on');
	await start();
	expect(console.log).toHaveBeenCalledWith(expect.stringContaining('/signin#recover='));
});

test('without TEST_APP_RECOVERY no recovery link is logged', async () => {
	await addAdmin(false);
	vi.stubEnv('TEST_APP_RECOVERY', '');
	await start();
	expect(console.log).not.toHaveBeenCalled();
});
