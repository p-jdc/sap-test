import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Fetch } from './github.js';

const git = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		env: {
			...process.env,
			GIT_CONFIG_GLOBAL: '/dev/null',
			GIT_CONFIG_NOSYSTEM: '1',
			GIT_AUTHOR_NAME: 'Dev',
			GIT_AUTHOR_EMAIL: 'dev@example.com',
			GIT_COMMITTER_NAME: 'Dev',
			GIT_COMMITTER_EMAIL: 'dev@example.com'
		}
	}).trim();

// paths.ts reads TEST_APP_DATA_DIR when it is first imported: each test gets its own database.
type Changes = typeof import('./changes.js');
type TestsGit = typeof import('./tests-git.js');
let changes: Changes;
let testsGit: TestsGit;

const URL_OF_REPO = 'https://github.com/org/sap-tests.git';
const settings = { TESTS_GIT_URL: URL_OF_REPO, TESTS_GIT_TOKEN: 'secret-token' };
const env = { TEST_APP_TESTS_GIT: 'commit' };
let root = '';
let remote = '';
let dir = '';

beforeEach(async () => {
	dir = mkdtempSync(join(tmpdir(), 'changes-'));
	vi.stubEnv('TEST_APP_DATA_DIR', join(dir, 'data'));
	vi.resetModules();
	changes = await import('./changes.js');
	testsGit = await import('./tests-git.js');
	const repo = join(dir, 'repo');
	remote = join(dir, 'remote.git');
	root = join(repo, 'sap-tests');
	mkdirSync(join(root, 'tests/fiori'), { recursive: true });
	git(dir, 'init', '-q', '--bare', remote);
	git(dir, 'init', '-q', '-b', 'main', repo);
	writeFileSync(join(root, 'tests/fiori/old.spec.ts'), 'old\n');
	git(repo, 'add', '.');
	git(repo, 'commit', '-q', '-m', 'start');
	// The repository's address leads to the bare repository here: the push is real, GitHub is not.
	git(repo, 'config', `url.${pathToFileURL(remote).href}.insteadOf`, URL_OF_REPO);
	return () => {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	};
});

async function saved(name: string) {
	const file = join(root, `tests/fiori/${name}.spec.ts`);
	writeFileSync(file, `${name}\n`);
	const result = await testsGit.commitTests(
		{ files: [file], message: `Record ${name}`, author: { name: 'Ana Tester', email: 'a@x' } },
		{ root, env }
	);
	if (result.outcome !== 'committed') throw new Error(JSON.stringify(result));
	return result;
}

const pull = (number: number, state: 'open' | 'closed', merged_at: string | null = null) => ({
	number,
	html_url: `https://github.com/org/sap-tests/pull/${number}`,
	state,
	merged_at
});

function github(...answers: { status: number; body?: unknown }[]) {
	const asked: string[] = [];
	const fetchFn: Fetch = (url, init) => {
		asked.push(`${init.method ?? 'GET'} ${url}`);
		const answer = answers.shift();
		if (!answer) return Promise.reject(new Error('GitHub is not reachable'));
		return Promise.resolve(Response.json(answer.body ?? null, { status: answer.status }));
	};
	return { asked, fetchFn };
}

const at = (iso: string) => () => new Date(iso);

/** Proposes the branch at that time, GitHub answering with the pull request. */
function propose(branch: string, when: string, answer: ReturnType<typeof pull>) {
	return changes.proposeChange(branch, settings, undefined, {
		root,
		env,
		allowLocal: true,
		fetchFn: github(
			{ status: 200, body: { default_branch: 'main' } },
			{ status: 201, body: answer }
		).fetchFn,
		now: at(when)
	});
}

describe('proposeChange', () => {
	test('pushes the branch, opens a pull request and keeps it', async () => {
		const change = await saved('new');
		expect((await changes.changesList(settings, { root })).changes).toMatchObject([
			{ branch: change.branch, state: 'saved', files: ['tests/fiori/new.spec.ts'] }
		]);

		const gh = github(
			{ status: 200, body: { default_branch: 'main' } },
			{ status: 201, body: pull(12, 'open') }
		);
		const pr = await changes.proposeChange(change.branch, settings, 'Ben Reviewer', {
			root,
			env,
			allowLocal: true,
			fetchFn: gh.fetchFn,
			now: at('2026-12-18T10:00:00Z')
		});
		expect(pr).toMatchObject({ number: 12, state: 'open', base: 'main' });
		expect(git(remote, 'rev-parse', `refs/heads/${change.branch}`)).toBe(change.commit);

		// Read within the minute: GitHub is not asked again.
		const list = await changes.changesList(settings, {
			root,
			fetchFn: github().fetchFn,
			now: at('2026-12-18T10:00:30Z')
		});
		expect(list).toEqual({
			changes: [
				expect.objectContaining({
					branch: change.branch,
					state: 'proposed',
					pullRequest: { number: 12, url: 'https://github.com/org/sap-tests/pull/12' }
				})
			]
		});
	});

	test('a merged pull request makes the change published, and stays so', async () => {
		const change = await saved('new');
		await changes.proposeChange(change.branch, settings, undefined, {
			root,
			env,
			allowLocal: true,
			fetchFn: github(
				{ status: 200, body: { default_branch: 'main' } },
				{ status: 201, body: pull(3, 'open') }
			).fetchFn,
			now: at('2026-12-18T10:00:00Z')
		});
		const merged = github({ status: 200, body: pull(3, 'closed', '2026-12-18T11:00:00Z') });
		const later = { root, fetchFn: merged.fetchFn, now: at('2026-12-18T12:00:00Z') };
		expect((await changes.changesList(settings, later)).changes[0]?.state).toBe('published');
		expect(merged.asked).toEqual(['GET https://api.github.com/repos/org/sap-tests/pulls/3']);
		// Final: not asked about again.
		const again = github();
		await changes.changesList(settings, { ...later, fetchFn: again.fetchFn });
		expect(again.asked).toEqual([]);
	});

	test('when GitHub cannot be asked, the state stands as last read and the list says why', async () => {
		const change = await saved('new');
		await changes.proposeChange(change.branch, settings, undefined, {
			root,
			env,
			allowLocal: true,
			fetchFn: github(
				{ status: 200, body: { default_branch: 'main' } },
				{ status: 201, body: pull(3, 'open') }
			).fetchFn,
			now: at('2026-12-18T10:00:00Z')
		});
		const list = await changes.changesList(settings, {
			root,
			fetchFn: github().fetchFn,
			now: at('2026-12-18T12:00:00Z')
		});
		expect(list.changes[0]?.state).toBe('proposed');
		expect(list.problem).toMatch(/^GitHub could not be reached/);
	});

	test('a closed pull request is read again, and a reopened one shows so', async () => {
		const change = await saved('new');
		await propose(change.branch, '2026-12-18T10:00:00Z', pull(3, 'open'));
		const closed = github({ status: 200, body: pull(3, 'closed') });
		expect(
			(
				await changes.changesList(settings, {
					root,
					fetchFn: closed.fetchFn,
					now: at('2026-12-18T11:00:00Z')
				})
			).changes[0]?.state
		).toBe('closed');
		const reopened = github({ status: 200, body: pull(3, 'open') });
		expect(
			(
				await changes.changesList(settings, {
					root,
					fetchFn: reopened.fetchFn,
					now: at('2026-12-18T12:00:00Z')
				})
			).changes[0]?.state
		).toBe('proposed');
	});

	test('a closed change can be proposed again, as a new pull request', async () => {
		const change = await saved('new');
		await propose(change.branch, '2026-12-18T10:00:00Z', pull(3, 'open'));
		await changes.changesList(settings, {
			root,
			fetchFn: github({ status: 200, body: pull(3, 'closed') }).fetchFn,
			now: at('2026-12-18T11:00:00Z')
		});
		await propose(change.branch, '2026-12-18T11:30:00Z', pull(9, 'open'));
		const list = await changes.changesList(settings, {
			root,
			fetchFn: github().fetchFn,
			now: at('2026-12-18T11:30:10Z')
		});
		expect(list.changes[0]).toMatchObject({ state: 'proposed', pullRequest: { number: 9 } });
	});

	test('a pull request of another repository than the settings name now is not asked about', async () => {
		const change = await saved('new');
		await propose(change.branch, '2026-12-18T10:00:00Z', pull(3, 'open'));
		const moved = { ...settings, TESTS_GIT_URL: 'https://github.com/org/other' };
		const gh = github({ status: 200, body: pull(3, 'closed', '2026-12-18T11:00:00Z') });
		const list = await changes.changesList(moved, {
			root,
			fetchFn: gh.fetchFn,
			now: at('2026-12-18T12:00:00Z')
		});
		expect(gh.asked).toEqual([]);
		expect(list).toEqual({ changes: [expect.objectContaining({ state: 'proposed' })] });
	});

	test('lists only the newest, and says so', async () => {
		const change = await saved('new');
		const repo = join(root, '..');
		const refs = Array.from(
			{ length: changes.LISTED },
			(_, i) => `create refs/heads/tests/more-${String(i).padStart(3, '0')} ${change.commit}\n`
		).join('');
		execFileSync('git', ['update-ref', '--stdin'], { cwd: repo, input: refs });
		const list = await changes.changesList(settings, { root, fetchFn: github().fetchFn });
		expect(list.changes).toHaveLength(changes.LISTED);
		expect(list.newest).toBe(changes.LISTED);
	});

	test('is refused with git off, for a branch that is no change, and without settings', async () => {
		const change = await saved('new');
		const o = { root, allowLocal: true, fetchFn: github().fetchFn };
		await expect(
			changes.proposeChange(change.branch, settings, undefined, { ...o, env: {} })
		).rejects.toThrow(/TEST_APP_TESTS_GIT/);
		await expect(changes.proposeChange('main', settings, undefined, { ...o, env })).rejects.toThrow(
			/no change saved in the app/
		);
		await expect(
			changes.proposeChange(change.branch, { TESTS_GIT_URL: URL_OF_REPO }, undefined, { ...o, env })
		).rejects.toThrow(/TESTS_GIT_TOKEN/);
		expect(git(remote, 'for-each-ref')).toBe('');
	});
});

describe('changesSetup', () => {
	test('names the repository and the base branch, never the token', () => {
		const setup = changes.changesSetup({ ...settings, TESTS_GIT_BASE: 'release' }, env);
		expect(setup).toEqual({
			mode: 'commit',
			missing: [],
			repository: 'github.com/org/sap-tests (release)'
		});
		expect(changes.changesSetup({}, {})).toEqual({
			mode: 'off',
			missing: ['TESTS_GIT_URL', 'TESTS_GIT_TOKEN']
		});
		expect(
			changes.changesSetup({ ...settings, TESTS_GIT_URL: 'http://github.com/org/x' }, env).problem
		).toMatch(/https:\/\//);
	});
});
