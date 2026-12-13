import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

vi.mock('$app/server', () => ({ getRequestEvent: () => null }));

const freshDataDir = () => mkdtempSync(join(tmpdir(), 'auth-later-'));

/** For the first load of the sign-in and its libraries: on a busy machine more than a test's 5 s. */
const LOAD_TIMEOUT_MS = 60_000;

beforeAll(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', freshDataDir());
	await import('./auth.js');
}, LOAD_TIMEOUT_MS);

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test has its own database.
beforeEach(() => {
	vi.stubEnv('TEST_APP_DATA_DIR', freshDataDir());
	vi.resetModules();
	vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

async function addPerson(id: string, role: string, banned = false) {
	const { database } = await import('../db/database.js');
	const { user } = await import('../db/schema.js');
	database()
		.insert(user)
		.values({
			id,
			name: id,
			email: `${id}@users.invalid`,
			emailVerified: false,
			createdAt: new Date(),
			updatedAt: new Date(),
			role,
			banned
		})
		.run();
}

test('with sign-in off, anyone may have a queued start made', async () => {
	vi.stubEnv('TEST_APP_AUTH', '');
	const { adminStill } = await import('./later.js');
	expect(await adminStill()).toBe(true);
	expect(await adminStill('nobody')).toBe(true);
});

test('with sign-in on, only an admin who can still sign in may', async () => {
	vi.stubEnv('TEST_APP_AUTH', 'passkey');
	await addPerson('admin', 'admin');
	await addPerson('member', 'member');
	await addPerson('blocked', 'admin', true);
	const { adminStill } = await import('./later.js');
	expect(await adminStill('admin')).toBe(true);
	expect(await adminStill('member')).toBe(false);
	expect(await adminStill('blocked')).toBe(false);
	expect(await adminStill('removed')).toBe(false);
	expect(await adminStill()).toBe(false);
});

test('notes what the app did for a person only with sign-in on', async () => {
	const { recordFor } = await import('./later.js');
	const { signIn } = await import('./auth.js');
	vi.stubEnv('TEST_APP_AUTH', '');
	await recordFor({ id: 'a', name: 'Ada' }, { key: 'workflowQueueStarted', id: 'w1' });
	expect((await signIn()).store.activity('en')).toEqual([]);
	vi.stubEnv('TEST_APP_AUTH', 'passkey');
	await recordFor({ id: 'a', name: 'Ada' }, { key: 'workflowQueueStarted', id: 'w1' });
	expect((await signIn()).store.activity('en').map((e) => e.who)).toEqual(['Ada']);
});
