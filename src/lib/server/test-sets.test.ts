/**
 * The saved test sets file (sap-tests/test-sets.json): read, checked, saved and deleted. Each test
 * works in a test project of its own (SAP_TESTS_DIR), so the sets of the repository stay as they are.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

const REPO_SETS = resolve(import.meta.dirname, '../../../sap-tests/test-sets.json');

const roots: string[] = [];

async function store(text?: string) {
	const root = mkdtempSync(join(tmpdir(), 'test-sets-'));
	roots.push(root);
	if (text !== undefined) writeFileSync(join(root, 'test-sets.json'), text);
	vi.stubEnv('SAP_TESTS_DIR', root);
	vi.resetModules();
	const sets = await import('./test-sets.js');
	return { root, file: () => readFileSync(join(root, 'test-sets.json'), 'utf8'), ...sets };
}

afterEach(() => {
	vi.unstubAllEnvs();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('the sets file of the repository', () => {
	test('is valid, and laid out as the app writes it', async () => {
		const { parseTestSets } = await store();
		const text = readFileSync(REPO_SETS, 'utf8');
		const read = parseTestSets(text);
		expect(read.error).toBeUndefined();
		expect(read.sets.length).toBeGreaterThan(0);
		// A set saved and deleted in the app leaves the file as it was.
		expect(`${JSON.stringify({ sets: read.sets }, null, '\t')}\n`).toBe(text);
	});
});

describe('test sets', () => {
	test('no file is no sets; a broken one says what is wrong, and nothing is saved over it', async () => {
		expect((await store()).readTestSets()).toEqual({ sets: [] });
		const broken = await store('{ "sets": [ { "id": "Smoke!", "name": "", "include": [] } ] }');
		const read = broken.readTestSets();
		expect(read.sets).toEqual([]);
		expect(read.error).toMatch(/sets\.0\.id/);
		expect(read.error).toMatch(/sets\.0\.include/);
		await expect(
			broken.saveTestSet({ name: 'Smoke', include: [{ tag: '@smoke' }] })
		).rejects.toThrow(/cannot be read/);
		expect(broken.file()).toContain('Smoke!');
		expect((await store('not json')).readTestSets().error).toBeDefined();
	});

	test('a new set gets its id from its name; a changed one keeps it; names are unique', async () => {
		const s = await store();
		expect(await s.saveTestSet({ name: ' O2C regression ', include: [{ tag: '@o2c' }] })).toEqual({
			id: 'o2c-regression',
			created: true
		});
		await expect(
			s.saveTestSet({ name: 'o2c REGRESSION', include: [{ tag: '@x' }] })
		).rejects.toThrow(/already/);
		expect(
			await s.saveTestSet(
				{
					name: 'O2C nightly',
					description: '  every night ',
					include: [{ tag: '@o2c' }],
					exclude: [{ tag: '@slow' }]
				},
				'o2c-regression'
			)
		).toEqual({ id: 'o2c-regression', created: false });
		// "new" is the address of the editor, never a set's.
		expect((await s.saveTestSet({ name: 'New', include: [{ folder: 'fiori' }] })).id).toBe('new-2');
		expect(s.readTestSets().sets).toEqual([
			{
				id: 'o2c-regression',
				name: 'O2C nightly',
				description: 'every night',
				include: [{ tag: '@o2c' }],
				exclude: [{ tag: '@slow' }]
			},
			{ id: 'new-2', name: 'New', include: [{ folder: 'fiori' }] }
		]);
		expect(s.file().endsWith('}\n')).toBe(true);
		await expect(s.saveTestSet({ name: 'X', include: [{ tag: '@x' }] }, 'gone')).rejects.toThrow(
			/no longer there/
		);
	});

	test('a new set does not get the id of a deleted set that runs still name', async () => {
		const s = await store();
		const saved = await s.saveTestSet({ name: 'Smoke', include: [{ tag: '@smoke' }] }, undefined, [
			'smoke'
		]);
		expect(saved.id).toBe('smoke-2');
	});

	test('a delete takes the set out; one that is gone says so', async () => {
		const s = await store();
		await s.saveTestSet({ name: 'Smoke', include: [{ tag: '@smoke' }] });
		await s.saveTestSet({ name: 'Nightly', include: [{ tag: '@nightly' }] });
		await s.deleteTestSet('smoke');
		expect(s.readTestSets().sets.map((set) => set.id)).toEqual(['nightly']);
		await expect(s.deleteTestSet('smoke')).rejects.toThrow(/no longer there/);
	});

	test('saves at the same time are all kept', async () => {
		const s = await store();
		await Promise.all(
			['A', 'B', 'C', 'D'].map((name) => s.saveTestSet({ name, include: [{ tag: `@${name}` }] }))
		);
		expect(s.readTestSets().sets.map((set) => set.id)).toEqual(['a', 'b', 'c', 'd']);
	});

	test('rules are checked: paths stay under tests/, tags start with @', async () => {
		const { setRuleSchema } = await store();
		const ok = (rule: unknown) => setRuleSchema.safeParse(rule).success;
		expect(ok({ folder: 'fiori/sales' })).toBe(true);
		expect(ok({ folder: '../secrets' })).toBe(false);
		expect(ok({ file: '/etc/passwd' })).toBe(false);
		expect(ok({ file: 'fiori//a.spec.ts' })).toBe(false);
		expect(ok({ tag: 'smoke' })).toBe(false);
		expect(ok({ tag: '@smoke', name: 'x' })).toBe(false);
		expect(ok({ process: 'abc123', step: 'Task_1' })).toBe(true);
	});
});
