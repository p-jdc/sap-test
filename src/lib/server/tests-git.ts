// What the app does in git with the test project it drives (#344). Off by default: in a developer's
// checkout people commit themselves, and the app only writes files. With TEST_APP_TESTS_GIT, every
// test a person saves in the app (a recording, an import, a plan, an IDoc file, AI-written code once
// read) becomes a commit on a branch of its own, for a pull request to bring it to the main branch.
//
// A commit is made beside the checkout, not in it: from the checked-out commit, with a temporary
// index, so the working tree, the index and the branch that is checked out stay as they are. Runs
// keep using the files on disk; what reaches the main branch is decided in the pull request.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { TESTS_ROOT, toPosix, within } from './paths.js';

export type TestsGitMode = 'off' | 'commit' | 'push';

/** What the setting asks for; anything but `commit` and `push` is off. */
export function testsGitMode(env: NodeJS.ProcessEnv = process.env): TestsGitMode {
	const value = env.TEST_APP_TESTS_GIT?.trim().toLowerCase();
	return value === 'commit' || value === 'push' ? value : 'off';
}

/** Who a commit is by. With sign-in off there is no person, and the app's own name stands. */
type Author = { name: string; email: string };

/** The app's name in git: the committer of every commit, and the author when no person is signed in. */
function appIdentity(env: NodeJS.ProcessEnv = process.env): Author {
	return {
		name: env.TEST_APP_GIT_NAME?.trim() || 'SAP Test Lab',
		email: env.TEST_APP_GIT_EMAIL?.trim() || 'sap-test-lab@localhost'
	};
}

export type Committed =
	/** The setting is off: the files are saved, and git is left to the people who work with it. */
	| { outcome: 'off' }
	/** The files hold what the checked-out commit holds: there is nothing to commit. */
	| { outcome: 'unchanged' }
	| { outcome: 'committed'; branch: string; commit: string; files: string[]; pushed: boolean }
	/** The files are saved, but not in git: why, in English. With `branch`, the commit was made and only the push failed. */
	| { outcome: 'failed'; error: string; branch?: string; commit?: string };

export type TestsChange = {
	/** Absolute paths of the files saved (or removed) in the test project. */
	files: readonly string[];
	/** The subject of the commit, e.g. "Record tests/fiori/create-order.spec.ts". */
	message: string;
	author?: Author;
};

type Options = { root?: string; env?: NodeJS.ProcessEnv; now?: Date };

export class TestsGitError extends Error {}

type GitCall = {
	/** Added to the environment (gitEnv). */
	env?: NodeJS.ProcessEnv;
	timeout?: number;
	/** Exit codes that are an answer, not a failure: the output stands as it is. */
	answers?: readonly number[];
	/** What git reads on stdin. */
	input?: string;
};

function git(args: string[], cwd: string, call: GitCall = {}): Promise<string> {
	return new Promise((done, fail) => {
		const child = execFile(
			'git',
			args,
			{ cwd, env: gitEnv(call.env ?? {}), timeout: call.timeout ?? 60_000, maxBuffer: 8_000_000 },
			(error, stdout, stderr) => {
				if (!error) {
					done(stdout.trim());
					return;
				}
				if (typeof error.code === 'number' && call.answers?.includes(error.code)) {
					done(stdout.trim());
					return;
				}
				if (error.code === 'ENOENT') {
					fail(new TestsGitError('git is not installed on the computer the app runs on.'));
					return;
				}
				fail(new TestsGitError(`git ${args[0]}: ${lastLines(stderr) || error.message}`));
			}
		);
		child.stdin?.end(call.input ?? '');
	});
}

/** The end of what git wrote to stderr, without its hints: what went wrong. */
function lastLines(stderr: string): string {
	return stderr
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith('hint:'))
		.slice(-3)
		.join(' ');
}

/**
 * The environment of git: the app's own, without prompts (no person sits at the app's terminal to
 * answer one), and with what the call adds. The configuration of the computer stays: a push uses
 * the credentials set up for the repository there.
 */
function gitEnv(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	// Set by git for hooks, and by a test run inside a hook: they would point git at another repository.
	for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[name];
	return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', ...extra };
}

/** A branch name from the time and the first file: `tests/20261217-143005-create-order`. */
export function branchName(files: readonly string[], now: Date): string {
	const stamp = now
		.toISOString()
		.replace(/\.\d+Z$/, '')
		.replaceAll(/[-:]/g, '')
		.replace('T', '-');
	const first = files[0] ? basename(files[0]).replace(/\.(spec\.ts|plan\.md|xml|xsd)$/, '') : '';
	const slug = first
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, '-')
		.replaceAll(/^-+|-+$/g, '')
		.slice(0, 40)
		.replace(/-+$/, '');
	return `tests/${stamp}${slug ? `-${slug}` : ''}`;
}

/** One commit at a time: each reads the checked-out commit and makes a branch. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Commits saved files of the test project on a new branch from the checked-out commit, and pushes
 * it with TEST_APP_TESTS_GIT=push. Files that are gone are removed in the commit. Files git ignores
 * (test-data/*.json with real values, *.recording.ts) and files outside the test project are never
 * committed. Never throws: the files are saved either way, and the answer says what became of them
 * in git.
 */
export function commitTests(change: TestsChange, o: Options = {}): Promise<Committed> {
	const env = o.env ?? process.env;
	const mode = testsGitMode(env);
	if (mode === 'off') return Promise.resolve({ outcome: 'off' });
	const next = queue.then(() => commitNow(change, mode, { ...o, env }));
	// commitNow answers every failure, so the queue goes on after each.
	queue = next;
	return next;
}

async function commitNow(
	change: TestsChange,
	mode: 'commit' | 'push',
	o: Options & { env: NodeJS.ProcessEnv }
): Promise<Committed> {
	const root = o.root ?? TESTS_ROOT;
	let made: { branch: string; commit: string } | undefined;
	try {
		const top = await git(['rev-parse', '--show-toplevel'], root);
		const paths = await committable(change.files, root, top);
		if (paths.length === 0) return { outcome: 'unchanged' };
		const base = await git(['rev-parse', '--verify', 'HEAD^{commit}'], top);
		const tree = await treeWith(top, base, paths);
		if (tree === (await git(['rev-parse', `${base}^{tree}`], top))) return { outcome: 'unchanged' };
		const committer = appIdentity(o.env);
		const author = change.author ?? committer;
		const commit = await git(
			[
				'commit-tree',
				'--no-gpg-sign',
				tree,
				'-p',
				base,
				'-m',
				commitMessage(change.message, paths)
			],
			top,
			{
				env: {
					GIT_AUTHOR_NAME: author.name,
					GIT_AUTHOR_EMAIL: author.email,
					GIT_COMMITTER_NAME: committer.name,
					GIT_COMMITTER_EMAIL: committer.email
				}
			}
		);
		const branch = await newBranch(top, branchName(paths, o.now ?? new Date()), commit);
		made = { branch, commit };
		const pushed = mode === 'push';
		if (pushed)
			await git(['push', remoteOf(o.env), `refs/heads/${branch}:refs/heads/${branch}`], top, {
				timeout: 180_000
			});
		return { outcome: 'committed', branch, commit, files: paths, pushed };
	} catch (error) {
		return {
			outcome: 'failed',
			error: error instanceof Error ? error.message : String(error),
			...made
		};
	}
}

/** The remote branches are pushed to: TEST_APP_TESTS_GIT_REMOTE, else `origin`. */
function remoteOf(env: NodeJS.ProcessEnv = process.env): string {
	return env.TEST_APP_TESTS_GIT_REMOTE?.trim() || 'origin';
}

/**
 * The files of the change that may go into a commit, relative to the repository's top folder: inside
 * the test project, not in .git, and not ignored by git. A file that is gone stays in: the commit
 * removes it.
 */
async function committable(files: readonly string[], root: string, top: string): Promise<string[]> {
	// git names its top folder by its real path (on macOS /private/var for /var): the files are
	// taken from the test project's real path too.
	const real = realpathSync(root);
	const inside = [
		...new Set(
			files
				.map((file) => relative(resolve(root), resolve(file)))
				.filter((rel) => rel !== '' && within(root, rel) !== null)
				.map((rel) => toPosix(relative(top, join(real, rel))))
				.filter((rel) => within(top, rel) !== null && !rel.split('/').includes('.git'))
		)
	].toSorted();
	if (inside.length === 0) return [];
	// The ignored ones among them; exit code 1 when there is none. A tracked file is never ignored.
	const listed = await git(['check-ignore', '-z', '--stdin'], top, {
		input: inside.map((rel) => `${rel}\0`).join(''),
		answers: [1]
	});
	const ignored = new Set(listed.split('\0'));
	return inside.filter((rel) => !ignored.has(rel));
}

/** The tree of `base` with the files as they are on disk now, made in an index of its own. */
async function treeWith(top: string, base: string, paths: readonly string[]): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), 'tests-git-'));
	const index = { GIT_INDEX_FILE: join(dir, 'index') };
	try {
		await git(['read-tree', base], top, { env: index });
		const present = paths.filter((rel) => existsSync(resolve(top, rel)));
		const gone = paths.filter((rel) => !existsSync(resolve(top, rel)));
		if (present.length > 0)
			await git(['update-index', '--add', '--', ...present], top, { env: index });
		if (gone.length > 0)
			await git(['update-index', '--force-remove', '--', ...gone], top, { env: index });
		return await git(['write-tree'], top, { env: index });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function commitMessage(subject: string, paths: readonly string[]): string {
	const line = subject.replaceAll(/\s+/g, ' ').trim().slice(0, 120) || 'Save tests';
	return `${line}\n\n${paths.map((rel) => `- ${rel}`).join('\n')}\n`;
}

/**
 * Makes the branch, with -2, -3 … when the name is taken. Never moves a branch that exists; any
 * other failure of git (a branch `tests` in the way, a lock) is passed on as git said it.
 */
async function newBranch(top: string, name: string, commit: string): Promise<string> {
	for (let n = 1; n <= 20; n++) {
		const candidate = n === 1 ? name : `${name}-${n}`;
		const ref = `refs/heads/${candidate}`;
		// oxlint-disable-next-line no-await-in-loop -- the next name only when this one is taken
		const taken = await git(['rev-parse', '--verify', '--quiet', ref], top, { answers: [1] });
		if (taken) continue;
		// The empty old value: create only, fail when the branch appeared in the meantime.
		// oxlint-disable-next-line no-await-in-loop -- as above
		await git(['update-ref', ref, commit, ''], top);
		return candidate;
	}
	throw new TestsGitError(`No free branch name for ${name}.`);
}

/** The prefix of every branch the app makes (branchName). */
const CHANGE_BRANCHES = 'refs/heads/tests/';

/** A branch the app made for a saved change, newest first in listChanges. */
export type SavedChange = {
	branch: string;
	commit: string;
	subject: string;
	author: string;
	/** Seconds since 1970, from the commit. */
	savedAt: number;
	/** The files it changes, relative to the test project. */
	files: string[];
};

/**
 * The branches the app made for saved changes (tests/…), newest first, at most `limit`. None when
 * the test project is no git repository. Read only: one for-each-ref and one diff-tree.
 */
export function listChanges(root: string = TESTS_ROOT, limit = 200): Promise<SavedChange[]> {
	return readChanges(root, CHANGE_BRANCHES, limit);
}

/** The saved change on this branch, or undefined when the branch is none the app made. */
export async function readChange(
	branch: string,
	root: string = TESTS_ROOT
): Promise<SavedChange | undefined> {
	if (!(await isChange(branch, root))) return undefined;
	const [change] = await readChanges(root, `refs/heads/${branch}`, 1);
	return change?.branch === branch ? change : undefined;
}

const READ_ONLY = { env: { GIT_OPTIONAL_LOCKS: '0' } };

async function readChanges(root: string, pattern: string, limit: number): Promise<SavedChange[]> {
	let listed: string;
	try {
		listed = await git(
			[
				'for-each-ref',
				'--sort=-creatordate',
				`--count=${limit}`,
				'--format=%(refname:strip=2)%00%(objectname)%00%(authorname)%00%(creatordate:unix)%00%(contents:subject)',
				pattern
			],
			root,
			READ_ONLY
		);
	} catch {
		return [];
	}
	const refs = listed
		.split('\n')
		.map((line) => line.split('\0'))
		.filter(([branch, commit]) => branch && commit);
	if (refs.length === 0) return [];
	const files = await filesOf(
		root,
		refs.map(([, commit]) => commit ?? '')
	);
	return refs.map(([branch = '', commit = '', author = '', at = '', subject = '']) => ({
		branch,
		commit,
		subject,
		author,
		savedAt: Number(at) || 0,
		files: files.get(commit) ?? []
	}));
}

/**
 * The files each commit changes against its parent, relative to the test project, in one git: on
 * stdin the commits, out each commit's name followed by its files.
 */
async function filesOf(root: string, commits: readonly string[]): Promise<Map<string, string[]>> {
	const wanted = new Set(commits);
	const out = await git(['diff-tree', '--stdin', '-r', '--name-only', '-z', '--relative'], root, {
		...READ_ONLY,
		input: [...wanted].map((c) => `${c}\n`).join('')
	});
	const files = new Map<string, string[]>();
	let current: string[] | undefined;
	for (const entry of out.split('\0')) {
		if (wanted.has(entry)) {
			current = [];
			files.set(entry, current);
		} else if (entry && current) current.push(entry);
	}
	return files;
}

/** Whether the branch is one the app made for a saved change, and is there. */
export async function isChange(branch: string, root: string = TESTS_ROOT): Promise<boolean> {
	if (!`refs/heads/${branch}`.startsWith(CHANGE_BRANCHES)) return false;
	try {
		await git(['check-ref-format', `refs/heads/${branch}`], root);
		return (
			(await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], root, {
				answers: [1]
			})) !== ''
		);
	} catch {
		return false;
	}
}

/** Where a change is pushed to for a pull request: the repository's HTTPS address and the token for it. */
export type PushTarget = { url: string; user?: string; token: string };

/**
 * Pushes the branch to the repository's address, with the token as a header for that host only
 * (not in the arguments, which the process list shows). Nothing of the computer's git setup takes
 * part: no global or system configuration (address rewrites, credential helpers), no header the
 * checkout keeps for the host (a CI checkout's), and no hook of the repository, which would run with
 * the token in its environment. A branch that is there already with this commit is no error.
 */
export async function pushBranch(
	branch: string,
	target: PushTarget,
	o: { root?: string; allowLocal?: boolean } = {}
): Promise<void> {
	const url = new URL(target.url);
	const config: [string, string][] = [
		['credential.helper', ''],
		['core.hooksPath', devNull]
	];
	if (url.protocol === 'https:') {
		const basic = Buffer.from(`${target.user || 'x-access-token'}:${target.token}`).toString(
			'base64'
		);
		const header = `http.${url.origin}/.extraHeader`;
		// The empty value first: it drops the headers the checkout's own configuration sets for the host.
		config.push([header, ''], [header, `Authorization: Basic ${basic}`]);
	}
	const ref = `refs/heads/${branch}`;
	await git(
		['push', '--porcelain', '--no-verify', target.url, `${ref}:${ref}`],
		o.root ?? TESTS_ROOT,
		{
			timeout: 180_000,
			env: {
				GIT_CONFIG_GLOBAL: devNull,
				GIT_CONFIG_NOSYSTEM: '1',
				GIT_ALLOW_PROTOCOL: o.allowLocal ? 'https:file' : 'https',
				GIT_CONFIG_COUNT: String(config.length),
				...Object.fromEntries(
					config.flatMap(([k, v], i) => [
						[`GIT_CONFIG_KEY_${i}`, k],
						[`GIT_CONFIG_VALUE_${i}`, v]
					])
				)
			}
		}
	);
}

/** The commit a run's tests came from, and the files of the test project that differed from it. */
export type TestsVersion = { commit: string; changed: string[] };

/**
 * The commit checked out in the test project and the files there that differ from it (relative to
 * the test project), or undefined when it is no git repository or git is missing. Read only, and
 * quick: a run calls it as it starts. Read whatever TEST_APP_TESTS_GIT says, so a run in a
 * developer's checkout also says what it ran.
 */
export function testsVersion(root: string = TESTS_ROOT): TestsVersion | undefined {
	const run = (args: string[]) =>
		execFileSync('git', args, {
			cwd: root,
			// No optional locks: a status must not write the index while a person works in the checkout.
			env: gitEnv({ GIT_OPTIONAL_LOCKS: '0' }),
			timeout: 5000,
			maxBuffer: 8_000_000,
			stdio: ['ignore', 'pipe', 'ignore'],
			encoding: 'utf8'
		});
	try {
		const commit = run(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
		const top = run(['rev-parse', '--show-toplevel']).trim();
		const status = run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']);
		return {
			commit,
			changed: changedFiles(status, top, realpathSync(root))
		};
	} catch {
		return undefined;
	}
}

/** The paths of `git status --porcelain=v1 -z`, relative to the test project. */
export function changedFiles(status: string, top: string, root: string): string[] {
	const entries = status.split('\0');
	const files: string[] = [];
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i] ?? '';
		if (entry.length < 4) continue;
		files.push(toPosix(relative(root, resolve(top, entry.slice(3)))));
		// A rename or copy is followed by the path it came from.
		if (/[RC]/.test(entry.slice(0, 2))) i++;
	}
	return [...new Set(files)].toSorted();
}

/** One line for a log or the activity list: what became of the saved files in git, or null with the setting off. */
export function committedNote(result: Committed): string | null {
	if (result.outcome === 'off') return null;
	if (result.outcome === 'unchanged')
		return 'Git: nothing to commit, the files are as in the checked-out commit.';
	if (result.outcome === 'committed')
		return `Git: committed on branch ${result.branch} (${result.commit.slice(0, 7)})${result.pushed ? ' and pushed' : ''}.`;
	return result.branch
		? `Git: committed on branch ${result.branch}, but the push failed: ${result.error}`
		: `Git: not committed: ${result.error}`;
}
