import { describe, expect, test } from 'vitest';
import {
	openPullRequest,
	pullRequestState,
	repositoryOf,
	repositoryUrlProblem,
	type Fetch,
	type GitHubConfig
} from './github.js';

type Call = { url: string; method: string; headers: Headers; body?: unknown };

/** A fetch that answers from a list, in order, and keeps what it was asked. */
function fakeGitHub(...answers: { status: number; body?: unknown }[]) {
	const calls: Call[] = [];
	const fetchFn: Fetch = (url, init) => {
		const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
		calls.push({
			url,
			method: init.method ?? 'GET',
			headers: new Headers(init.headers),
			...(body === undefined ? {} : { body })
		});
		const answer = answers.shift();
		if (!answer) return Promise.reject(new Error('no answer left'));
		return Promise.resolve(Response.json(answer.body ?? null, { status: answer.status }));
	};
	return { calls, fetchFn };
}

const cfg: GitHubConfig = { url: 'https://github.com/org/sap-tests.git', token: 'secret-token' };
const pull = (number: number, state: 'open' | 'closed', merged_at: string | null = null) => ({
	number,
	html_url: `https://github.com/org/sap-tests/pull/${number}`,
	state,
	merged_at
});
const change = { branch: 'tests/20261217-143005-new', title: 'Record new', body: 'files' };

describe('repositoryOf', () => {
	test('reads owner and name, with the API of github.com or of an Enterprise server', () => {
		expect(repositoryOf('https://github.com/org/sap-tests.git')).toEqual({
			api: 'https://api.github.com',
			owner: 'org',
			name: 'sap-tests'
		});
		expect(repositoryOf('https://git.example.com/org/sap-tests')).toEqual({
			api: 'https://git.example.com/api/v3',
			owner: 'org',
			name: 'sap-tests'
		});
		expect(repositoryOf('https://github.com/org')).toBeUndefined();
		expect(repositoryOf('https://github.com/org/repo/tree/main')).toBeUndefined();
	});
});

describe('repositoryUrlProblem', () => {
	test('wants the HTTPS address of a repository without credentials', () => {
		expect(repositoryUrlProblem('https://github.com/org/sap-tests')).toBeUndefined();
		expect(repositoryUrlProblem('http://github.com/org/sap-tests')).toMatch(/https:\/\//);
		// A user in the address, with no password: the token goes into TESTS_GIT_TOKEN.
		expect(repositoryUrlProblem('https://me@github.com/org/sap-tests')).toMatch(/TESTS_GIT_USER/);
		expect(repositoryUrlProblem('https://github.com/org')).toMatch(/GitHub repository/);
		expect(repositoryUrlProblem('not a url')).toMatch(/GitHub repository/);
	});
});

describe('openPullRequest', () => {
	test('opens it on the default branch, with the token for the API only', async () => {
		const gh = fakeGitHub(
			{ status: 200, body: { default_branch: 'main' } },
			{ status: 201, body: pull(7, 'open') }
		);
		const pr = await openPullRequest(cfg, change, gh.fetchFn);
		expect(pr).toEqual({
			number: 7,
			url: 'https://github.com/org/sap-tests/pull/7',
			state: 'open',
			base: 'main'
		});
		expect(gh.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
			'GET https://api.github.com/repos/org/sap-tests',
			'POST https://api.github.com/repos/org/sap-tests/pulls'
		]);
		expect(gh.calls[1]?.headers.get('authorization')).toBe('Bearer secret-token');
		expect(gh.calls[1]?.body).toEqual({
			head: change.branch,
			base: 'main',
			title: 'Record new',
			body: 'files'
		});
	});

	test('goes to the base branch of the settings when there is one', async () => {
		const gh = fakeGitHub({ status: 201, body: pull(8, 'open') });
		const pr = await openPullRequest({ ...cfg, base: 'release' }, change, gh.fetchFn);
		expect(pr.base).toBe('release');
		expect(gh.calls).toHaveLength(1);
	});

	test('a pull request open for the branch already is the answer', async () => {
		const gh = fakeGitHub(
			{ status: 422, body: { message: 'Validation Failed', errors: [{ message: 'exists' }] } },
			{ status: 200, body: [pull(5, 'open')] }
		);
		const pr = await openPullRequest({ ...cfg, base: 'main' }, change, gh.fetchFn);
		expect(pr.number).toBe(5);
		expect(gh.calls[1]?.url).toBe(
			'https://api.github.com/repos/org/sap-tests/pulls?head=org%3Atests%2F20261217-143005-new&state=all&per_page=1'
		);
	});

	test('another refusal is passed on as GitHub said it', async () => {
		const gh = fakeGitHub(
			{ status: 422, body: { message: 'Validation Failed', errors: [{ message: 'No commits' }] } },
			{ status: 200, body: [] }
		);
		await expect(openPullRequest({ ...cfg, base: 'main' }, change, gh.fetchFn)).rejects.toThrow(
			'GitHub answered 422: Validation Failed: No commits.'
		);
	});

	test('a token GitHub refuses, or one without rights, says what it needs', async () => {
		await expect(
			openPullRequest(
				cfg,
				change,
				fakeGitHub({ status: 401, body: { message: 'Bad credentials' } }).fetchFn
			)
		).rejects.toThrow('GitHub refused the token (401): Bad credentials.');
		await expect(
			openPullRequest(
				cfg,
				change,
				fakeGitHub({ status: 404, body: { message: 'Not Found' } }).fetchFn
			)
		).rejects.toThrow(/Contents and Pull requests/);
	});
});

describe('pullRequestState', () => {
	test('tells merged from closed', async () => {
		const merged = fakeGitHub({ status: 200, body: pull(3, 'closed', '2026-12-18T10:00:00Z') });
		expect((await pullRequestState(cfg, 3, merged.fetchFn)).state).toBe('merged');
		const closed = fakeGitHub({ status: 200, body: pull(4, 'closed') });
		expect((await pullRequestState(cfg, 4, closed.fetchFn)).state).toBe('closed');
	});
});
