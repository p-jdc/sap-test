// The saved test sets of the test project (sap-tests/test-sets.json, #317). The file is reviewed
// and versioned with the tests: the app writes it laid out as the formatter would, and the remote
// functions commit it like a saved test (tests-commit.ts).
import { texts } from '#lib/shared/i18n/catalogue.js';
import {
	SET_ID,
	selectTests,
	setIdFrom,
	type SetSelection,
	type TestSet
} from '#lib/shared/test-sets.js';
import type { SpecFile } from '#lib/shared/types.js';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { formatted } from './format-file.js';
import { TESTS_ROOT } from './paths.js';
import { requestLang } from './request-lang.js';
import { listSpecs } from './specs.js';

export const SETS_FILE = resolve(TESTS_ROOT, 'test-sets.json');

/** A path under tests/: relative, with forward slashes and without `..`. */
const testsPath = z
	.string()
	.min(1)
	.max(500)
	.refine(
		(p) =>
			!p.startsWith('/') &&
			!p.includes('\\') &&
			!p.includes('\0') &&
			!p.split('/').some((part) => part === '..' || part === ''),
		{ message: 'a path under tests/, with forward slashes and without ".."' }
	);

export const setRuleSchema = z.union([
	z.strictObject({ test: z.string().min(3).max(700) }),
	z.strictObject({ file: testsPath }),
	z.strictObject({ folder: testsPath }),
	z.strictObject({ tag: z.string().regex(/^@\S{1,100}$/) }),
	z.strictObject({
		process: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
		step: z
			.string()
			.regex(/^[\w.-]{1,200}$/)
			.optional()
	}),
	z.strictObject({ name: z.string().trim().min(1).max(200) })
]);

export const setIdSchema = z.string().regex(SET_ID);

export const testSetSchema = z.strictObject({
	id: setIdSchema,
	name: z.string().trim().min(1).max(100),
	description: z.string().max(2000).optional(),
	include: z.array(setRuleSchema).min(1).max(500),
	exclude: z.array(setRuleSchema).max(500).optional()
});

const setsFileSchema = z
	.strictObject({ sets: z.array(testSetSchema).max(500) })
	.superRefine(({ sets }, ctx) => {
		const ids = new Set<string>();
		const names = new Set<string>();
		for (const [i, s] of sets.entries()) {
			const name = s.name.toLowerCase();
			if (ids.has(s.id))
				ctx.addIssue({ code: 'custom', path: ['sets', i, 'id'], message: `"${s.id}" twice` });
			if (names.has(name))
				ctx.addIssue({ code: 'custom', path: ['sets', i, 'name'], message: `"${s.name}" twice` });
			ids.add(s.id);
			names.add(name);
		}
	});

export class TestSetError extends Error {}

/** The sets of the file, or what is wrong with it; no file is no sets. */
export function parseTestSets(text: string): { sets: TestSet[]; error?: string } {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch (e) {
		return { sets: [], error: e instanceof Error ? e.message : String(e) };
	}
	const parsed = setsFileSchema.safeParse(data);
	if (parsed.success) return { sets: parsed.data.sets };
	return {
		sets: [],
		error: parsed.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ')
	};
}

export function readTestSets(): { sets: TestSet[]; error?: string } {
	if (!existsSync(SETS_FILE)) return { sets: [] };
	return parseTestSets(readFileSync(SETS_FILE, 'utf8'));
}

export function findTestSet(id: string): TestSet | undefined {
	return readTestSets().sets.find((s) => s.id === id);
}

/** The tests of a set as the specs are now. */
export function selectionOf(set: TestSet, specs: SpecFile[] = listSpecs()): SetSelection {
	return selectTests(set, specs);
}

// One change of the file at a time: the formatter runs between reading and writing.
let writing: Promise<unknown> = Promise.resolve();

function change<T>(edit: (sets: TestSet[]) => { sets: TestSet[]; result: T }): Promise<T> {
	const next = writing.then(async () => {
		const read = readTestSets();
		if (read.error !== undefined)
			throw new TestSetError(texts(requestLang()).server.testSets.fileBroken(read.error));
		const { sets, result } = edit(read.sets);
		const text = await formatted(`${JSON.stringify({ sets }, null, '\t')}\n`, SETS_FILE);
		const temp = `${SETS_FILE}.${process.pid}.tmp`;
		writeFileSync(temp, text);
		renameSync(temp, SETS_FILE);
		return result;
	});
	writing = next.catch(() => {});
	return next;
}

/**
 * Saves a set: a new one, or `replaces` (its id) changed. A new set's id is chosen from its name,
 * and is none of `used` (the ids runs name, of sets deleted since); a changed one keeps its id, so
 * its runs and links stay. Names are unique, case aside.
 */
export function saveTestSet(
	set: Omit<TestSet, 'id'>,
	replaces?: string,
	used: readonly string[] = []
): Promise<{ id: string; created: boolean }> {
	return change<{ id: string; created: boolean }>((sets) => {
		const say = texts(requestLang()).server.testSets;
		const name = set.name.trim();
		if (sets.some((s) => s.id !== replaces && s.name.toLowerCase() === name.toLowerCase()))
			throw new TestSetError(say.nameTaken(name));
		const clean: Omit<TestSet, 'id'> = {
			name,
			...(set.description?.trim() ? { description: set.description.trim() } : {}),
			include: set.include,
			...(set.exclude?.length ? { exclude: set.exclude } : {})
		};
		if (replaces !== undefined) {
			const at = sets.findIndex((s) => s.id === replaces);
			if (at < 0) throw new TestSetError(say.gone);
			const next = sets.with(at, { id: replaces, ...clean });
			return { sets: next, result: { id: replaces, created: false } };
		}
		// "new" is the address of the editor of a new set (/sets/new).
		const id = setIdFrom(name, [...sets.map((s) => s.id), ...used, 'new']);
		return { sets: [...sets, { id, ...clean }], result: { id, created: true } };
	});
}

export function deleteTestSet(id: string): Promise<void> {
	return change((sets) => {
		if (!sets.some((s) => s.id === id))
			throw new TestSetError(texts(requestLang()).server.testSets.gone);
		return { sets: sets.filter((s) => s.id !== id), result: undefined };
	});
}
