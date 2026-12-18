import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, recordActivity } from '#lib/server/auth/access.js';
import { changesList, changesSetup, proposeChange, ProposeError } from '#lib/server/changes.js';
import { readTestEnv } from '#lib/server/env-file.js';
import { GitHubError } from '#lib/server/github.js';
import { TestsGitError, testsGitMode } from '#lib/server/tests-git.js';

/** What the app does in git with saved tests (TEST_APP_TESTS_GIT), for the navigation. */
export const getTestsGitMode = query(() => testsGitMode());

/** Whether the app keeps saved tests in git, and where it proposes them. */
export const getChangesSetup = query(async () => changesSetup(await readTestEnv()));

/** The saved changes with the state of their pull requests. */
export const getChanges = query(async () => changesList(await readTestEnv()));

/** A branch the app makes (tests-git.ts branchName). */
const branch = z
	.string()
	.max(200)
	.regex(/^tests\/[A-Za-z0-9][A-Za-z0-9._-]*$/);

/**
 * Pushes the change's branch and opens a pull request. Anyone who may save a test may propose it:
 * the pull request is where it is reviewed. A refusal or a failure of git or GitHub reaches the
 * page as its message.
 */
export const proposeTestChange = command(branch, async (name) => {
	const by = currentUser()?.name;
	try {
		const pr = await proposeChange(name, await readTestEnv(), by);
		await recordActivity({ key: 'testsProposed', branch: name, number: pr.number });
		await getChanges().refresh();
		return { number: pr.number, url: pr.url };
	} catch (e) {
		if (e instanceof ProposeError) error(409, e.message);
		await recordActivity(
			{ key: 'testsNotProposed', branch: name },
			e instanceof Error ? e.message : String(e)
		);
		// git's and GitHub's own words: what went wrong, without the token, which neither repeats.
		if (e instanceof GitHubError || e instanceof TestsGitError) error(502, e.message);
		throw e;
	}
});
