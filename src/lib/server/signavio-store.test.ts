import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import type { ProcessOutline, ProcessStep, SignavioModel } from '#lib/shared/signavio.js';

// paths.ts reads TEST_APP_DATA_DIR when it is first imported, so each test gets a fresh data
// directory, with its own database, and a fresh copy of the store.
type Store = typeof import('./signavio-store.js');
let store: Store;

beforeEach(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'signavio-store-')));
	vi.resetModules();
	store = await import('./signavio-store.js');
});

const ORDER = 'a0000000000000000000000000000001';
const model = (id: string, name: string, revision: number): SignavioModel => ({
	id,
	name,
	bpmn: true,
	revision,
	link: `https://editor.signavio.com/p/hub/model/${id}`
});
const step = (id: string, name: string, kind: ProcessStep['kind'] = 'task'): ProcessStep => ({
	id,
	name,
	kind,
	element: kind === 'task' ? 'task' : 'startEvent',
	next: []
});
const outline = (...steps: ProcessStep[]): ProcessOutline => ({
	pools: [{ name: 'Order to cash', lanes: ['Sales'] }],
	steps
});
const FIRST = outline(step('s', 'Order received', 'start'), step('a', 'Create order'));

const atRevision = (revision: number, steps: ProcessOutline) => ({
	model: model(ORDER, 'Order to cash', revision),
	xml: '<a/>',
	outline: steps
});
const named = (id: string, name: string) => ({
	model: model(id, name, 1),
	xml: '<a/>',
	outline: FIRST
});

test('stores a process and lists it with its steps counted', () => {
	const at = new Date('2026-12-03T10:00:00Z');
	const result = store.storeProcess(
		{ model: model(ORDER, 'Order to cash', 7), xml: '<definitions/>', outline: FIRST },
		'Alex Example',
		at
	);
	expect(result).toEqual({
		replaced: false,
		process: {
			model: model(ORDER, 'Order to cash', 7),
			importedAt: '2026-12-03T10:00:00.000Z',
			importedBy: 'Alex Example',
			steps: 2,
			tasks: 1
		}
	});
	expect(store.importedProcesses()).toEqual([result.process]);
	expect(store.importedProcess(ORDER)).toEqual({ ...result.process, outline: FIRST });
	expect(store.importedProcess('a000000000000000000000000000ffff')).toBeUndefined();
});

test('an import of the same model replaces it and says what changed', () => {
	store.storeProcess({ model: model(ORDER, 'Order to cash', 7), xml: '<a/>', outline: FIRST });
	const second = outline(
		step('s', 'Order received', 'start'),
		step('a', 'Create sales order'),
		step('b', 'Check credit')
	);
	const result = store.storeProcess({
		model: model(ORDER, 'Order to cash (new)', 9),
		xml: '<b/>',
		outline: second
	});
	expect(result.replaced).toBe(true);
	expect(result.changes).toMatchObject({
		fromRevision: 7,
		toRevision: 9,
		added: [{ id: 'b' }],
		removed: [],
		changed: [{ id: 'a', differs: ['name'] }]
	});
	const [listed, ...others] = store.importedProcesses();
	expect(others).toEqual([]);
	expect(listed).toMatchObject({
		model: { name: 'Order to cash (new)', revision: 9 },
		steps: 3,
		tasks: 2,
		changes: { fromRevision: 7, toRevision: 9 }
	});
	expect(listed).not.toHaveProperty('importedBy');
});

test('an import that changes nothing keeps what the import before it changed', () => {
	store.storeProcess(atRevision(7, FIRST));
	store.storeProcess(atRevision(8, outline(step('s', 'Order received', 'start'))));
	const again = store.storeProcess(atRevision(8, outline(step('s', 'Order received', 'start'))));
	expect(again.changes).toEqual({
		fromRevision: 8,
		toRevision: 8,
		added: [],
		removed: [],
		changed: []
	});
	expect(again.process.changes).toMatchObject({
		fromRevision: 7,
		toRevision: 8,
		removed: [{ id: 'a' }]
	});
});

test('lists by name and removes one process', () => {
	store.storeProcess(named('a0000000000000000000000000000002', 'Procure to pay'));
	store.storeProcess(named(ORDER, 'Order to cash'));
	store.storeProcess(named('a0000000000000000000000000000003', 'auftrag anlegen'));
	store.storeProcess(named('a0000000000000000000000000000004', 'Übergabe'));
	expect(store.importedProcesses().map((p) => p.model.name)).toEqual([
		'auftrag anlegen',
		'Order to cash',
		'Procure to pay',
		'Übergabe'
	]);
	expect(store.removeProcess('a0000000000000000000000000000003')).toBe(true);
	expect(store.removeProcess('a0000000000000000000000000000004')).toBe(true);
	expect(store.removeProcess(ORDER)).toBe(true);
	expect(store.removeProcess(ORDER)).toBe(false);
	expect(store.importedProcesses().map((p) => p.model.name)).toEqual(['Procure to pay']);
});

const DIAGRAM = (documentation: string) =>
	`<definitions><process id="p"><task id="a" name="Create order">${documentation}</task></process></definitions>`;

test('a stored process is read from its diagram again, so it shows what the app reads now', async () => {
	// Stored by a version of the app that read no descriptions: the list has none.
	store.storeProcess({
		model: model(ORDER, 'Order to cash', 7),
		xml: DIAGRAM('<documentation>With VA01.</documentation>'),
		outline: outline(step('a', 'Create order'))
	});
	expect(store.importedProcess(ORDER)?.outline.steps).toMatchObject([
		{ id: 'a', details: { documentation: 'With VA01.' } }
	]);

	// The same diagram imported again has no change: the earlier one is compared as it reads now.
	const xml = DIAGRAM('<documentation>With VA01.</documentation>');
	const same = store.storeProcess({
		model: model(ORDER, 'Order to cash', 7),
		xml,
		outline: (await import('./signavio-bpmn.js')).processOutline(xml)
	});
	expect(same.changes).toMatchObject({ added: [], removed: [], changed: [] });
});
