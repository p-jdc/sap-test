import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('$app/server', () => ({ getRequestEvent: () => null }));

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test starts the sign-in on
// its own database.
beforeEach(() => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'auth-start-')));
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
	expect(store.activity().map((a) => a.action)).toContain('Recovery link opened');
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
