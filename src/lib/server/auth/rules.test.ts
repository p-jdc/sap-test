import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AuthCall } from './rules.js';
import type { Store } from './store.js';

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test gets its own database.
let store: Store;
let refusal: typeof import('./rules.js').refusal;
let FRESH_SESSION_MS = 0;
let addPerson: (id: string, role: string | null, banned?: boolean) => void;
let setExpiry: (name: string, expiresAt: Date) => void;

beforeEach(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'auth-rules-')));
	vi.resetModules();
	const { database } = await import('../db/database.js');
	const { user, appInvite, appRecovery } = await import('../db/schema.js');
	const { eq } = await import('drizzle-orm');
	const db = database();
	store = (await import('./store.js')).openStore(db);
	({ refusal, FRESH_SESSION_MS } = await import('./rules.js'));
	addPerson = (id, role, banned = false) => {
		db.insert(user)
			.values({
				id,
				name: `Person ${id}`,
				email: `${id}@users.invalid`,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
				role,
				banned
			})
			.run();
	};
	setExpiry = (name, expiresAt) => {
		db.update(appInvite).set({ expiresAt }).where(eq(appInvite.name, name)).run();
		db.update(appRecovery).set({ expiresAt }).run();
	};
});

const call = (path: string, body: unknown = {}, more: Partial<AuthCall> = {}): AuthCall => ({
	path,
	body,
	direct: false,
	sessionAgeMs: null,
	...more
});

describe('roles', () => {
	test('a role is exactly admin or member, never a list or another text', () => {
		addPerson('a', 'admin');
		addPerson('b', 'member');
		for (const role of [['member', 'admin'], 'member,admin', 'owner', '', null, undefined])
			expect(refusal(store, call('/admin/set-role', { userId: 'b', role }))).toEqual({
				status: 'BAD_REQUEST',
				message: 'The role is admin or member.'
			});
		expect(refusal(store, call('/admin/set-role', { userId: 'b', role: 'admin' }))).toBeNull();
		expect(refusal(store, call('/admin/set-role', { userId: 'b', role: 'member' }))).toBeNull();
	});

	test('a stored role that is not a plain one becomes member at the start', () => {
		addPerson('a', 'admin');
		addPerson('b', 'member,admin');
		addPerson('c', null);
		addPerson('d', 'member');
		expect(store.normalizeRoles().toSorted()).toEqual(['Person b', 'Person c']);
		expect(store.people().map((p) => p.role)).toEqual(['admin', 'member', 'member', 'member']);
		expect(store.normalizeRoles()).toEqual([]);
	});

	test('the last admin who can sign in keeps role and access; a blocked admin does not count', () => {
		addPerson('a', 'admin');
		addPerson('b', 'admin', true);
		expect(store.activeAdminCount()).toBe(1);
		const last = { status: 'BAD_REQUEST', message: 'The last admin keeps the role.' };
		expect(refusal(store, call('/admin/set-role', { userId: 'a', role: 'member' }))).toEqual(last);
		for (const path of ['/admin/ban-user', '/admin/remove-user'])
			expect(refusal(store, call(path, { userId: 'a' }))?.message).toBe(
				'The last admin keeps the access.'
			);
		// The blocked one may go, and the last admin may stay admin.
		expect(refusal(store, call('/admin/set-role', { userId: 'b', role: 'member' }))).toBeNull();
		expect(refusal(store, call('/admin/remove-user', { userId: 'b' }))).toBeNull();
		expect(refusal(store, call('/admin/set-role', { userId: 'a', role: 'admin' }))).toBeNull();
	});

	test('with two admins who can sign in, one may lose the role', () => {
		addPerson('a', 'admin');
		addPerson('b', 'admin');
		expect(refusal(store, call('/admin/set-role', { userId: 'a', role: 'member' }))).toBeNull();
		expect(refusal(store, call('/admin/ban-user', { userId: 'b' }))).toBeNull();
	});
});

describe('endpoints', () => {
	test('admin endpoints answer the People settings only, and only the four they use', () => {
		addPerson('a', 'admin');
		addPerson('b', 'member');
		const direct = call('/admin/set-role', { userId: 'b', role: 'admin' }, { direct: true });
		expect(refusal(store, direct)).toEqual({
			status: 'FORBIDDEN',
			message: 'Use the People settings.'
		});
		for (const path of [
			'/admin/update-user',
			'/admin/create-user',
			'/admin/impersonate-user',
			'/admin/set-user-password',
			'/admin/list-users'
		])
			expect(refusal(store, call(path, { userId: 'b' }))?.status).toBe('FORBIDDEN');
		expect(refusal(store, call('/admin/unban-user', { userId: 'b' }))).toBeNull();
		expect(refusal(store, call('/admin/ban-user', {}))?.message).toBe('No such person.');
	});

	test('nobody renames themselves', () => {
		expect(refusal(store, call('/update-user', { name: 'Someone Else' }))?.status).toBe(
			'FORBIDDEN'
		);
	});

	test('adding a passkey needs a recent sign-in; registering without a session does not', () => {
		for (const path of ['/passkey/generate-register-options', '/passkey/verify-registration']) {
			expect(refusal(store, call(path))).toBeNull();
			expect(refusal(store, call(path, {}, { sessionAgeMs: FRESH_SESSION_MS }))).toBeNull();
			expect(refusal(store, call(path, {}, { sessionAgeMs: FRESH_SESSION_MS + 1 }))).toEqual({
				status: 'FORBIDDEN',
				message: 'Sign in again to add a passkey.'
			});
		}
		expect(refusal(store, call('/sign-in/passkey', {}, { sessionAgeMs: 1e9 }))).toBeNull();
	});

	test('inviting an admin needs a recent sign-in; inviting a member does not', async () => {
		const { inviteRefusal } = await import('./rules.js');
		expect(inviteRefusal('admin', 0)).toBeNull();
		expect(inviteRefusal('admin', FRESH_SESSION_MS)).toBeNull();
		expect(inviteRefusal('admin', FRESH_SESSION_MS + 1)).toBe('Sign in again to invite an admin.');
		// A session whose age is not known counts as old.
		expect(inviteRefusal('admin', null)).toBe('Sign in again to invite an admin.');
		expect(inviteRefusal('member', FRESH_SESSION_MS + 1)).toBeNull();
		expect(inviteRefusal('member', null)).toBeNull();
	});
});

describe('invites', () => {
	test('unused invites are listed with who made them, and a revoked one stops working', () => {
		addPerson('a', 'admin');
		const one = store.createInvite('Max', 'member', 'a');
		const two = store.createInvite('Nora', 'admin', 'a');
		expect(store.invites().map((i) => [i.name, i.role, i.createdBy])).toEqual(
			expect.arrayContaining([
				['Max', 'member', 'Person a'],
				['Nora', 'admin', 'Person a']
			])
		);
		// The id is not the token: the list does not give the link away.
		const ids = store.invites().map((i) => i.id);
		expect(ids).not.toContain(one.token);
		expect(ids).not.toContain(two.token);

		expect(store.revokeInvite(two.id)).toEqual({ name: 'Nora', role: 'admin' });
		expect(store.invite(two.token)).toBeNull();
		expect(store.useInvite(two.token)).toBe(false);
		expect(store.revokeInvite(two.id)).toBeNull();
		expect(store.invites().map((i) => i.name)).toEqual(['Max']);
		expect(store.invite(one.token)).toEqual({ name: 'Max', role: 'member' });
	});

	test('used and expired invites are not listed', () => {
		const used = store.createInvite('Used', 'member', null);
		store.createInvite('Late', 'member', null);
		store.useInvite(used.token);
		setExpiry('Late', new Date(Date.now() - 1000));
		expect(store.invites()).toEqual([]);
	});

	test("a person's unused invites end with their access", () => {
		addPerson('a', 'admin');
		addPerson('b', 'admin');
		const kept = store.createInvite('Backdoor', 'admin', 'b');
		const used = store.createInvite('Used', 'member', 'b');
		const other = store.createInvite('Other', 'member', 'a');
		store.useInvite(used.token);
		expect(store.revokeInvitesBy('b')).toBe(1);
		expect(store.invite(kept.token)).toBeNull();
		expect(store.invite(other.token)).toEqual({ name: 'Other', role: 'member' });
		expect(store.revokeInvitesBy('b')).toBe(0);
	});
});

describe('recovery', () => {
	const TOKEN = 'a-fixed-recovery-token-0123456789';

	test('a fixed token keeps the hour of the start that first opened it', () => {
		const first = store.openRecovery(TOKEN);
		expect(first.opened).toBe(true);
		// A restart within the hour: the same link, no new hour.
		const again = store.openRecovery(TOKEN);
		expect(again.opened).toBe(true);
		expect(again.expiresAt.getTime()).toBe(first.expiresAt.getTime());
		expect(store.recoveryValid(TOKEN)).toBe(true);

		// A restart after the hour does not arm it again.
		setExpiry('', new Date(Date.now() - 1000));
		expect(store.openRecovery(TOKEN).opened).toBe(false);
		expect(store.recoveryValid(TOKEN)).toBe(false);
	});

	test('a used token is not opened again', () => {
		expect(store.openRecovery(TOKEN).opened).toBe(true);
		expect(store.useRecovery(TOKEN)).toBe(true);
		expect(store.openRecovery(TOKEN).opened).toBe(false);
		expect(store.recoveryValid(TOKEN)).toBe(false);
	});
});
