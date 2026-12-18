/**
 * The changes the app saved in git (#344), as the Changes page shows them: each a branch of its
 * own (src/lib/server/tests-git.ts), proposed as a pull request on GitHub, published once merged.
 */

/**
 * The GitHub repository a change is proposed on: its HTTPS address, the branch pull requests go
 * to (empty: the repository's default branch), and a user and token that may push and open pull
 * requests. Only the app reads them: test runs and recordings never get them.
 */
export const TESTS_REPOSITORY_SETTINGS = [
	'TESTS_GIT_URL',
	'TESTS_GIT_BASE',
	'TESTS_GIT_USER',
	'TESTS_GIT_TOKEN'
] as const;

/** What became of a saved change: only saved, proposed in an open pull request, merged, or closed unmerged. */
export type ChangeState = 'saved' | 'proposed' | 'published' | 'closed';

export interface TestChange {
	/** The branch, e.g. `tests/20261217-143005-create-order`. Also the change's key. */
	branch: string;
	commit: string;
	/** The commit's subject: what was saved. */
	subject: string;
	author: string;
	/** When it was saved, ISO 8601. */
	savedAt: string;
	/** The files it changes, relative to the test project. */
	files: string[];
	state: ChangeState;
	pullRequest?: { number: number; url: string };
}

export interface ChangesSetup {
	/** What the app does in git (TEST_APP_TESTS_GIT). */
	mode: 'off' | 'commit' | 'push';
	/** The repository to propose on: host and path, or what is missing or wrong in its settings. */
	repository?: string;
	missing: string[];
	problem?: string;
}

export interface ChangesList {
	changes: TestChange[];
	/** Set when there are more: only this many, the newest, are listed. */
	newest?: number;
	/** Why the state of some pull requests could not be read now; they show as last read. */
	problem?: string;
}
