import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity } from '#lib/server/auth/access.js';
import { runsPage, setIdsOfRuns } from '#lib/server/runs-store.js';
import { listSpecs } from '#lib/server/specs.js';
import { commitSaved } from '#lib/server/tests-commit.js';
import {
	deleteTestSet as removeSet,
	findTestSet,
	readTestSets,
	saveTestSet as storeSet,
	selectionOf,
	SETS_FILE,
	setIdSchema,
	testSetSchema,
	TestSetError
} from '#lib/server/test-sets.js';

/** A failed save or delete as a message for the page, not a server error. */
async function act<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (e) {
		if (e instanceof TestSetError) error(409, e.message);
		throw e;
	}
}

/** The latest run of a set, and how many it has. */
function runsOfSet(id: string) {
	const { runs, total } = runsPage(undefined, 1, { set: id });
	return { runs: total, ...(runs[0] ? { lastRun: runs[0] } : {}) };
}

/** The saved test sets, each with how many tests it picks now; `error` when the file is broken. */
export const getTestSets = query(() => {
	const { sets, error: broken } = readTestSets();
	const specs = listSpecs();
	return {
		sets: sets.map((set) => {
			const chosen = selectionOf(set, specs);
			return Object.assign(
				{ tests: chosen.tests.length, unmatched: chosen.unmatched.length },
				set,
				runsOfSet(set.id)
			);
		}),
		...(broken === undefined ? {} : { error: broken })
	};
});

/** One set with the tests it picks now and the rules that match none; null when it is gone. */
export const getTestSet = query(setIdSchema, (id) => {
	const set = findTestSet(id);
	if (!set) return null;
	const chosen = selectionOf(set);
	return {
		set,
		tests: chosen.tests.map(({ key, file, title, line, dynamic, tags }) => ({
			key,
			file,
			title,
			line,
			...(dynamic ? { dynamic } : {}),
			...(tags?.length ? { tags } : {})
		})),
		entries: chosen.entries.length,
		unmatched: chosen.unmatched,
		...runsOfSet(id)
	};
});

export const saveTestSet = command(
	z.object({ set: testSetSchema.omit({ id: true }), replaces: setIdSchema.optional() }),
	async ({ set, replaces }) => {
		const saved = await act(() => storeSet(set, replaces, setIdsOfRuns()));
		await recordActivity(saved.created ? 'Saved a new test set' : 'Changed a test set', set.name);
		await commitSaved(
			[SETS_FILE],
			saved.created ? `Add test set ${set.name}` : `Change test set ${set.name}`
		);
		await Promise.all([getTestSets().refresh(), getTestSet(saved.id).refresh()]);
		return saved;
	}
);

export const deleteTestSet = command(setIdSchema, async (id) => {
	const name = findTestSet(id)?.name ?? id;
	await act(() => removeSet(id));
	await recordActivity('Deleted a test set', name);
	await commitSaved([SETS_FILE], `Delete test set ${name}`);
	await Promise.all([getTestSets().refresh(), getTestSet(id).refresh()]);
});
