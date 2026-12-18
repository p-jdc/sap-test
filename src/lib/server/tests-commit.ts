// The commit of what a person just saved, from a remote function: they are its author, and the
// activity log says what became of it in git. With TEST_APP_TESTS_GIT off nothing happens.
import { resolve } from 'node:path';
import { currentUser, recordActivity } from './auth/access.js';
import { APP_ROOT, TESTS_ROOT } from './paths.js';
import { commitTests, committedNote, type Committed } from './tests-git.js';

/** Files named from the repository root (`sap-tests/tests/…`), as absolute paths. */
export const fromRepository = (files: readonly string[]) =>
	files.map((file) => resolve(APP_ROOT, file));

/** Files named from the test project (`tests/…`, `specs/…`), as absolute paths. */
export const fromTests = (files: readonly string[]) =>
	files.map((file) => resolve(TESTS_ROOT, file));

/** The plans and tests an import wrote or replaced, from the test project; the ones it kept are as they were. */
export function importedFiles(
	results: readonly {
		plan: { file: string; outcome: string };
		spec: { file: string; outcome: string };
	}[]
): string[] {
	return fromTests(
		results.flatMap((r) => [r.plan, r.spec]).flatMap((f) => (f.outcome === 'kept' ? [] : [f.file]))
	);
}

/**
 * Commits the saved files (absolute paths) on a branch of their own. The save stands whatever git
 * answers: a failure is in the activity log and the server's log, not an error for the page.
 */
export async function commitSaved(files: readonly string[], message: string): Promise<Committed> {
	const user = currentUser();
	const result = await commitTests({
		files,
		message,
		...(user ? { author: { name: user.name, email: user.email } } : {})
	});
	if (result.outcome === 'committed')
		await recordActivity({ key: 'testsCommitted', branch: result.branch, pushed: result.pushed });
	if (result.outcome === 'failed') {
		console.error(`${message}: ${committedNote(result)}`);
		await recordActivity(
			{ key: 'testsNotCommitted', ...(result.branch ? { branch: result.branch } : {}) },
			result.error
		);
	}
	return result;
}

const reader = () => currentUser()?.name;

/** Tests the generator wrote, once a person has read them and run or kept them. */
export function commitGenerated(files: readonly string[]): Promise<Committed> {
	const by = reader();
	return commitSaved(
		fromRepository(files),
		`Add tests written by the generator${by ? `, read by ${by}` : ''}`
	);
}

/** A repair of the healer, once a person has read it and run it. */
export function commitRepair(test: string, files: readonly string[]): Promise<Committed> {
	const by = reader();
	return commitSaved(
		fromRepository(files),
		`Repair ${test} (healer)${by ? `, read by ${by}` : ''}`
	);
}
