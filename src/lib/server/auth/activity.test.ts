import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AppDatabase } from '../db/database.js';
import type { Store } from './store.js';

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test gets its own database.
let store: Store;
let db: AppDatabase;

beforeEach(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'activity-')));
	vi.resetModules();
	db = (await import('../db/database.js')).database();
	store = (await import('./store.js')).openStore(db);
});

const ana = { id: 'a', name: 'Ana' };

describe('the activity list', () => {
	test('words an event in the language of the person who reads it', () => {
		store.record(ana, { key: 'personChanged', change: 'blocked', name: 'Max', revoked: 2 });
		store.record(ana, { key: 'aiSwitched', who: 'healer', on: false, stopped: true });
		expect(store.activity('en').map((e) => e.what)).toEqual([
			'Turned the healer off: and stopped its session',
			'Blocked: Max; 2 unused invites of theirs revoked'
		]);
		expect(store.activity('de').map((e) => e.what)).toEqual([
			'Den Healer ausgeschaltet: und seine Sitzung gestoppt',
			'Gesperrt: Max; 2 offene Einladungen dieser Person zurückgezogen'
		]);
		expect(store.activity('de')[0]?.who).toBe('Ana');
	});

	test('keeps the English line next to the event, for an older version of the app', async () => {
		const { appActivity } = await import('../db/schema.js');
		store.record(ana, { key: 'runStarted', about: 'Order to cash', tests: 3 });
		const [row] = db.select().from(appActivity).all();
		expect(row).toMatchObject({
			action: 'Started a run: Order to cash: 3 tests',
			detail: null,
			event: JSON.stringify({ key: 'runStarted', about: 'Order to cash', tests: 3 })
		});
	});

	test('shows text as it was given, and a row from before events were kept in English', async () => {
		const { appActivity } = await import('../db/schema.js');
		store.record(ana, 'Mock PLC: started', 'sap-example, manual');
		db.insert(appActivity)
			.values({ at: new Date(), userName: 'Old', action: 'Named a run', detail: 'r1' })
			.run();
		// Written by a newer version, with a key this one does not know.
		db.insert(appActivity)
			.values({ at: new Date(), action: 'Did something new', event: '{"key":"somethingNew"}' })
			.run();
		expect(store.activity('de').map((e) => e.what)).toEqual([
			'Did something new',
			'Named a run: r1',
			'Mock PLC: started: sap-example, manual'
		]);
	});

	test('shows the stored English of an event with values this version cannot word', async () => {
		const { appActivity } = await import('../db/schema.js');
		// From a newer version with another assistant, and with a field renamed.
		db.insert(appActivity)
			.values({
				at: new Date(),
				action: 'Turned the reviewer on',
				event: '{"key":"aiSwitched","who":"reviewer","on":true,"stopped":false}'
			})
			.run();
		db.insert(appActivity)
			.values({ at: new Date(), action: 'Named a run: r2', event: '{"key":"runNamed","run":"r2"}' })
			.run();
		for (const lang of ['en', 'de'] as const)
			expect(store.activity(lang).map((e) => e.what)).toEqual([
				'Named a run: r2',
				'Turned the reviewer on'
			]);
	});

	test('names a role this version does not know as it is', async () => {
		const { appActivity } = await import('../db/schema.js');
		db.insert(appActivity)
			.values({
				at: new Date(),
				action: 'Invited: Vera as viewer',
				event: '{"key":"invited","name":"Vera","role":"viewer"}'
			})
			.run();
		expect(store.activity('de').map((e) => e.what)).toEqual(['Eingeladen: Vera als viewer']);
	});
});
