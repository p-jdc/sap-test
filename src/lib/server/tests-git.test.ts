import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
	branchName,
	changedFiles,
	commitTests,
	committedNote,
	isChange,
	listChanges,
	pushBranch,
	readChange,
	testsGitMode,
	testsVersion,
	type Committed
} from './tests-git.js';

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

/** A repository with the test project in sap-tests/, as in this one, and a bare remote. */
let repo = '';
let root = '';
let remote = '';
const on = (mode: 'commit' | 'push') => ({ TEST_APP_TESTS_GIT: mode });

beforeEach(() => {
	const dir = mkdtempSync(join(tmpdir(), 'tests-git-'));
	repo = join(dir, 'repo');
	remote = join(dir, 'remote.git');
	root = join(repo, 'sap-tests');
	mkdirSync(join(root, 'tests/fiori'), { recursive: true });
	mkdirSync(join(root, 'test-data'), { recursive: true });
	git(dir, 'init', '-q', '--bare', remote);
	git(dir, 'init', '-q', '-b', 'main', repo);
	writeFileSync(join(repo, '.gitignore'), 'sap-tests/test-data/*.json\n*.recording.ts\n');
	writeFileSync(join(root, 'tests/fiori/old.spec.ts'), 'old\n');
	writeFileSync(join(repo, 'README.md'), 'readme\n');
	git(repo, 'add', '.');
	git(repo, 'commit', '-q', '-m', 'start');
	git(repo, 'remote', 'add', 'origin', remote);
	return () => {
		rmSync(dir, { recursive: true, force: true });
	};
});

/** The answer of a commit that was made; fails the test otherwise. */
function made(result: Committed) {
	if (result.outcome !== 'committed') throw new Error(JSON.stringify(result));
	return result;
}

const at = new Date('2026-12-17T14:30:05.123Z');
const person = { name: 'Ana Tester', email: 'ana@example.com' };

describe('testsGitMode', () => {
	test('is off unless commit or push is asked for', () => {
		expect(testsGitMode({})).toBe('off');
		expect(testsGitMode({ TEST_APP_TESTS_GIT: 'on' })).toBe('off');
		expect(testsGitMode({ TEST_APP_TESTS_GIT: ' Commit ' })).toBe('commit');
		expect(testsGitMode({ TEST_APP_TESTS_GIT: 'push' })).toBe('push');
	});
});

describe('branchName', () => {
	test('is the time and the first file', () => {
		expect(branchName(['/x/tests/fiori/Create Order.spec.ts'], at)).toBe(
			'tests/20261217-143005-create-order'
		);
		expect(branchName([], at)).toBe('tests/20261217-143005');
	});
});

describe('commitTests', () => {
	test('with the setting off, runs no git and leaves the repository alone', async () => {
		writeFileSync(join(root, 'tests/fiori/new.spec.ts'), 'new\n');
		const refs = git(repo, 'for-each-ref');
		expect(
			await commitTests(
				{ files: [join(root, 'tests/fiori/new.spec.ts')], message: 'm' },
				{ root, env: {} }
			)
		).toEqual({ outcome: 'off' });
		expect(git(repo, 'for-each-ref')).toBe(refs);
	});

	test('commits on a new branch beside the checkout, by the person', async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const head = git(repo, 'rev-parse', 'HEAD');
		const result = made(
			await commitTests(
				{ files: [file], message: 'Record tests/fiori/new.spec.ts', author: person },
				{ root, env: on('commit'), now: at }
			)
		);
		expect(result).toMatchObject({
			outcome: 'committed',
			branch: 'tests/20261217-143005-new',
			files: ['sap-tests/tests/fiori/new.spec.ts'],
			pushed: false
		});
		// The checkout is as it was: same branch, same commit, the new file still untracked.
		expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
		expect(git(repo, 'branch', '--show-current')).toBe('main');
		expect(git(repo, 'status', '--porcelain')).toBe('?? sap-tests/tests/fiori/new.spec.ts');
		// The commit is the checked-out one plus the file, by the person, committed by the app.
		expect(git(repo, 'rev-parse', `${result.commit}^`)).toBe(head);
		expect(git(repo, 'show', '-s', '--format=%an <%ae>|%cn|%s', result.commit)).toBe(
			'Ana Tester <ana@example.com>|SAP Test Lab|Record tests/fiori/new.spec.ts'
		);
		expect(git(repo, 'diff', '--name-only', head, result.commit)).toBe(
			'sap-tests/tests/fiori/new.spec.ts'
		);
		expect(git(repo, 'show', `${result.commit}:sap-tests/tests/fiori/new.spec.ts`)).toBe('new');
	});

	test('a file that is gone is removed in the commit', async () => {
		const file = join(root, 'tests/fiori/old.spec.ts');
		rmSync(file);
		const result = made(
			await commitTests({ files: [file], message: 'Delete' }, { root, env: on('commit'), now: at })
		);
		expect(git(repo, 'diff', '--name-status', 'HEAD', result.commit)).toBe(
			'D\tsap-tests/tests/fiori/old.spec.ts'
		);
	});

	test('never commits ignored files or files outside the test project', async () => {
		const secret = join(root, 'test-data/sap.json');
		const recording = join(root, 'tests/fiori/x.recording.ts');
		const outside = join(repo, 'README.md');
		writeFileSync(secret, '{"customer":"real"}');
		writeFileSync(recording, 'typed password');
		writeFileSync(outside, 'changed\n');
		const result = await commitTests(
			{ files: [secret, recording, outside, join(repo, '.git/config')], message: 'm' },
			{ root, env: on('commit'), now: at }
		);
		expect(result).toEqual({ outcome: 'unchanged' });
		expect(git(repo, 'branch', '--list', 'tests/*')).toBe('');
	});

	test('a file as in the checked-out commit makes no branch', async () => {
		const result = await commitTests(
			{ files: [join(root, 'tests/fiori/old.spec.ts')], message: 'm' },
			{ root, env: on('commit'), now: at }
		);
		expect(result).toEqual({ outcome: 'unchanged' });
	});

	test('a second save at the same second gets a branch of its own', async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'one\n');
		const first = await commitTests(
			{ files: [file], message: 'm' },
			{ root, env: on('commit'), now: at }
		);
		writeFileSync(file, 'two\n');
		const second = await commitTests(
			{ files: [file], message: 'm' },
			{ root, env: on('commit'), now: at }
		);
		expect(first).toMatchObject({ branch: 'tests/20261217-143005-new' });
		expect(second).toMatchObject({ branch: 'tests/20261217-143005-new-2' });
	});

	test('a git failure other than a taken name is passed on as git said it', async () => {
		// A branch `tests` leaves no room for branches under tests/.
		git(repo, 'branch', 'tests');
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const result = await commitTests(
			{ files: [file], message: 'm' },
			{ root, env: on('commit'), now: at }
		);
		expect(result.outcome).toBe('failed');
		expect(committedNote(result)).toMatch(/^Git: not committed: git update-ref: .*tests/);
		expect(git(repo, 'branch', '--list', 'tests/*')).toBe('');
	});

	test('with push, the branch reaches the remote', async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const result = made(
			await commitTests({ files: [file], message: 'm' }, { root, env: on('push'), now: at })
		);
		expect(result.pushed).toBe(true);
		expect(git(remote, 'rev-parse', `refs/heads/${result.branch}`)).toBe(result.commit);
	});

	test('a failed push keeps the commit and says so', async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const result = await commitTests(
			{ files: [file], message: 'm' },
			{ root, env: { ...on('push'), TEST_APP_TESTS_GIT_REMOTE: 'nowhere' }, now: at }
		);
		expect(result).toMatchObject({ outcome: 'failed', branch: 'tests/20261217-143005-new' });
		expect(committedNote(result)).toMatch(/^Git: committed on branch .*, but the push failed/);
	});

	test('outside a git repository, the save stands and the answer says why', async () => {
		const plain = mkdtempSync(join(tmpdir(), 'tests-plain-'));
		writeFileSync(join(plain, 'a.spec.ts'), 'a');
		const result = await commitTests(
			{ files: [join(plain, 'a.spec.ts')], message: 'm' },
			{ root: plain, env: on('commit') }
		);
		expect(result.outcome).toBe('failed');
		rmSync(plain, { recursive: true, force: true });
	});
});

describe('testsVersion', () => {
	test('names the checked-out commit and the changed files of the test project', () => {
		writeFileSync(join(root, 'tests/fiori/old.spec.ts'), 'changed\n');
		writeFileSync(join(root, 'tests/fiori/new.spec.ts'), 'new\n');
		writeFileSync(join(repo, 'README.md'), 'changed\n');
		const index = readFileSync(join(repo, '.git/index'));
		expect(testsVersion(root)).toEqual({
			commit: git(repo, 'rev-parse', 'HEAD'),
			changed: ['tests/fiori/new.spec.ts', 'tests/fiori/old.spec.ts']
		});
		// Read only: the index of the checkout is not rewritten.
		expect(readFileSync(join(repo, '.git/index')).equals(index)).toBe(true);
	});

	test('is undefined outside a git repository', () => {
		const plain = mkdtempSync(join(tmpdir(), 'tests-plain-'));
		expect(testsVersion(plain)).toBeUndefined();
		rmSync(plain, { recursive: true, force: true });
	});
});

describe('changedFiles', () => {
	test('skips the source of a rename', () => {
		const status = 'R  sap-tests/b.spec.ts\0sap-tests/a.spec.ts\0?? sap-tests/c.spec.ts\0';
		expect(changedFiles(status, '/r', '/r/sap-tests')).toEqual(['b.spec.ts', 'c.spec.ts']);
	});
});

describe('listChanges', () => {
	test('lists the branches the app made, newest first, with their files in the test project', async () => {
		const first = join(root, 'tests/fiori/first.spec.ts');
		writeFileSync(first, 'first\n');
		const a = made(
			await commitTests(
				{ files: [first], message: 'Record first', author: person },
				{ root, env: on('commit'), now: at }
			)
		);
		const second = join(root, 'tests/fiori/second.spec.ts');
		writeFileSync(second, 'second\n');
		git(repo, 'branch', 'feature/by-hand');
		// Later: for-each-ref sorts by the commit's time.
		vi.stubEnv('GIT_COMMITTER_DATE', '2030-01-01T00:00:00Z');
		const b = made(
			await commitTests(
				{ files: [second], message: 'Record second' },
				{ root, env: on('commit'), now: at }
			)
		);
		vi.unstubAllEnvs();
		const changes = await listChanges(root);
		expect(changes.map((c) => c.branch)).toEqual([b.branch, a.branch]);
		expect(changes[1]).toMatchObject({
			commit: a.commit,
			subject: 'Record first',
			author: 'Ana Tester',
			files: ['tests/fiori/first.spec.ts']
		});
		expect(await isChange(a.branch, root)).toBe(true);
		expect(await isChange('feature/by-hand', root)).toBe(false);
		expect(await isChange('tests/../main', root)).toBe(false);
		expect(await isChange('tests/none', root)).toBe(false);
	});

	test('is empty outside a git repository', async () => {
		const plain = mkdtempSync(join(tmpdir(), 'tests-plain-'));
		expect(await listChanges(plain)).toEqual([]);
		rmSync(plain, { recursive: true, force: true });
	});
});

describe('readChange', () => {
	test('reads the one branch, and nothing for a branch the app did not make', async () => {
		const file = join(root, 'tests/fiori/one.spec.ts');
		writeFileSync(file, 'one\n');
		const result = made(
			await commitTests(
				{ files: [file], message: 'Record one' },
				{ root, env: on('commit'), now: at }
			)
		);
		expect(await readChange(result.branch, root)).toMatchObject({
			branch: result.branch,
			commit: result.commit,
			files: ['tests/fiori/one.spec.ts']
		});
		expect(await readChange('main', root)).toBeUndefined();
		expect(await readChange('tests/none', root)).toBeUndefined();
	});
});

describe('pushBranch', () => {
	test("takes no part of the computer's git setup: no rewrite, no hook", async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const result = made(
			await commitTests({ files: [file], message: 'm' }, { root, env: on('commit'), now: at })
		);
		const url = pathToFileURL(remote).href;
		// A global rewrite to ssh, which the push may not use, and a hook that fails every push.
		const global = join(repo, '..', 'global.gitconfig');
		writeFileSync(global, `[url "ssh://nowhere/"]\n\tinsteadOf = ${url}\n`);
		vi.stubEnv('GIT_CONFIG_GLOBAL', global);
		mkdirSync(join(repo, '.git/hooks'), { recursive: true });
		writeFileSync(join(repo, '.git/hooks/pre-push'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
		await pushBranch(result.branch, { url, token: 't' }, { root, allowLocal: true });
		vi.unstubAllEnvs();
		expect(git(remote, 'rev-parse', `refs/heads/${result.branch}`)).toBe(result.commit);
	});

	test('pushes the branch to the address, not to a remote of the checkout', async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const result = made(
			await commitTests({ files: [file], message: 'm' }, { root, env: on('commit'), now: at })
		);
		git(repo, 'remote', 'remove', 'origin');
		await pushBranch(
			result.branch,
			{ url: pathToFileURL(remote).href, token: 't' },
			{ root, allowLocal: true }
		);
		expect(git(remote, 'rev-parse', `refs/heads/${result.branch}`)).toBe(result.commit);
		// Again: the branch is there with this commit, which is no error.
		await pushBranch(
			result.branch,
			{ url: pathToFileURL(remote).href, token: 't' },
			{ root, allowLocal: true }
		);
	});

	test('pushes over HTTPS only, unless local repositories are allowed', async () => {
		const file = join(root, 'tests/fiori/new.spec.ts');
		writeFileSync(file, 'new\n');
		const result = made(
			await commitTests({ files: [file], message: 'm' }, { root, env: on('commit'), now: at })
		);
		await expect(
			pushBranch(result.branch, { url: pathToFileURL(remote).href, token: 't' }, { root })
		).rejects.toThrow(/git push/);
	});
});
