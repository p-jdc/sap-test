import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { defaultTechnical } from '#lib/shared/person-view.js';
import type { Store } from './store.js';

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test gets its own database.
let store: Store;
let addPerson: (id: string) => void;
let removePerson: (id: string) => void;

beforeEach(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'person-view-')));
	vi.resetModules();
	const { database } = await import('../db/database.js');
	const { user } = await import('../db/schema.js');
	const { eq } = await import('drizzle-orm');
	const db = database();
	store = (await import('./store.js')).openStore(db);
	addPerson = (id) => {
		db.insert(user)
			.values({
				id,
				name: `Person ${id}`,
				email: `${id}@users.invalid`,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
				role: 'member'
			})
			.run();
	};
	removePerson = (id) => {
		db.delete(user).where(eq(user.id, id)).run();
	};
});

test('a person who never chose has no stored choice, so their role decides', () => {
	addPerson('a');
	expect(store.technical('a')).toBeUndefined();
	expect(defaultTechnical('admin')).toBe(true);
	expect(defaultTechnical('member')).toBe(false);
});

test('a choice is kept per person and can be changed', () => {
	addPerson('a');
	addPerson('b');
	store.setTechnical('a', true);
	expect(store.technical('a')).toBe(true);
	expect(store.technical('b')).toBeUndefined();
	store.setTechnical('a', false);
	expect(store.technical('a')).toBe(false);
});

test('the choice goes with the person when they are removed', () => {
	addPerson('a');
	store.setTechnical('a', true);
	removePerson('a');
	addPerson('a');
	expect(store.technical('a')).toBeUndefined();
});

test('a language is kept per person, apart from "Technical details", and goes with them', () => {
	addPerson('a');
	addPerson('b');
	expect(store.language('a')).toBeUndefined();
	store.setLanguage('a', 'de');
	expect(store.language('a')).toBe('de');
	expect(store.language('b')).toBeUndefined();
	// Choosing a language decides nothing about the view.
	expect(store.technical('a')).toBeUndefined();
	store.setLanguage('a', 'en');
	expect(store.language('a')).toBe('en');
	removePerson('a');
	addPerson('a');
	expect(store.language('a')).toBeUndefined();
});
