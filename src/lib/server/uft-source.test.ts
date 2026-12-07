import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	closeSync,
	existsSync,
	ftruncateSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { must } from '../../test/must.js';
import { UFT_LIMITS } from '#lib/shared/uft.js';

let data = '';

/** Where the upload `id` of `owner` lies. */
const uploadPath = (owner: string, id: string) =>
	join(
		data,
		'uft/uploads',
		`u-${createHash('sha256').update(owner).digest('hex').slice(0, 32)}`,
		id
	);

function source() {
	vi.resetModules();
	return import('./uft-source.js');
}

beforeEach(() => {
	vi.unstubAllEnvs();
	data = mkdtempSync(join(tmpdir(), 'uft-data-'));
	vi.stubEnv('TEST_APP_DATA_DIR', data);
});

describe('upload', () => {
	test('keeps the text files of UFT, appends parts, and reads them back', async () => {
		const { addToUpload, startUpload, uploadFiles } = await source();
		const id = startUpload();
		addToUpload(id, [
			{ path: 'T/Action1/Script.mts', text: 'Wait ' },
			{ path: 'T/Action1/Script.mts', text: '1' },
			{ path: 'T/Default.xls', text: 'binary' }
		]);
		expect(uploadFiles(id)).toEqual([{ path: 'T/Action1/Script.mts', text: 'Wait 1' }]);
	});

	test('refuses a path outside the upload and an unknown upload', async () => {
		const { addToUpload, startUpload } = await source();
		const id = startUpload();
		expect(() => {
			addToUpload(id, [{ path: '../../x.mts', text: '' }]);
		}).toThrow('Not a file inside the upload');
		expect(() => {
			addToUpload('00000000-0000-0000-0000-000000000000', []);
		}).toThrow('no longer there');
		expect(() => {
			addToUpload('../uploads', []);
		}).toThrow('no longer there');
	});

	test('removes uploads older than a day when a new one starts', async () => {
		const { startUpload } = await source();
		const old = startUpload(Date.now());
		startUpload(Date.now() + 25 * 60 * 60 * 1000);
		expect(existsSync(uploadPath('local', old))).toBe(false);
		expect(existsSync(join(data, 'uft/uploads'))).toBe(true);
	});

	test('a stray file among the uploads does not stop a new upload', async () => {
		const { startUpload, uploadFiles } = await source();
		const first = startUpload();
		writeFileSync(join(data, 'uft/uploads/.DS_Store'), 'x');
		writeFileSync(join(uploadPath('local', first), '../.DS_Store'), 'x');
		const second = startUpload();
		expect(uploadFiles(second)).toEqual([]);
		expect(existsSync(uploadPath('local', first))).toBe(true);
		expect(existsSync(join(data, 'uft/uploads/.DS_Store'))).toBe(true);
	});
});

describe('uploads of several people', () => {
	test('an upload is there for the person who started it only', async () => {
		const { addToUpload, startUpload, uploadFiles } = await source();
		const id = startUpload(Date.now(), 'alice');
		addToUpload(id, [{ path: 'T/Action1/Script.mts', text: 'Wait 1' }], 'alice');
		expect(uploadFiles(id, 'alice')).toHaveLength(1);
		expect(() => uploadFiles(id, 'bob')).toThrow('no longer there');
		expect(() => {
			addToUpload(id, [{ path: 'T/Action1/Script.mts', text: 'x' }], 'bob');
		}).toThrow('no longer there');
		// Nor without a name (sign-in off), nor under a name that is a path.
		expect(() => uploadFiles(id)).toThrow('no longer there');
		expect(() => uploadFiles(id, '../alice')).toThrow('no longer there');
	});

	test("many new uploads of one person remove their own oldest, nobody else's", async () => {
		const { startUpload, uploadFiles } = await source();
		const now = Date.now();
		const others = startUpload(now, 'alice');
		const started: string[] = [];
		for (let i = 0; i < 11; i++) started.push(startUpload(now + 1 + i, 'bob'));
		expect(uploadFiles(others, 'alice')).toEqual([]);
		expect(uploadFiles(must(started.at(-1)), 'bob')).toEqual([]);
		// Five of bob's at most.
		expect(started.filter((id) => existsSync(uploadPath('bob', id)))).toHaveLength(5);
	});

	test('an upload of another person older than a day is removed all the same', async () => {
		const { startUpload, uploadFiles } = await source();
		const old = startUpload(Date.now(), 'alice');
		startUpload(Date.now() + 25 * 60 * 60 * 1000, 'bob');
		expect(() => uploadFiles(old, 'alice')).toThrow('no longer there');
	});
});

describe('readFolder', () => {
	test('a file too large is left out by its size, without being read', async () => {
		const { readFolder } = await source();
		const root = mkdtempSync(join(tmpdir(), 'uft-folder-'));
		writeFileSync(join(root, 'Small.mts'), 'Wait 1');
		// One byte more than a file of the most characters can have (four bytes each).
		const big = openSync(join(root, 'Big.mts'), 'w');
		ftruncateSync(big, UFT_LIMITS.fileChars * 4 + 1);
		closeSync(big);
		expect(readFolder(root)).toEqual([{ path: 'Small.mts', text: 'Wait 1' }]);
	});

	test('a folder of more bytes than the importer reads is refused before it is all read', async () => {
		const { readFolder } = await source();
		const root = mkdtempSync(join(tmpdir(), 'uft-folder-'));
		// Sparse files: 21 of the largest size a file may have are more than a folder may hold.
		for (let i = 0; i < 21; i++) {
			const file = openSync(join(root, `F${i}.mts`), 'w');
			ftruncateSync(file, UFT_LIMITS.fileChars * 4);
			closeSync(file);
		}
		expect(() => readFolder(root)).toThrow('more than the importer reads at once');
	});
});

/** The git settings an environment carries (GIT_CONFIG_KEY_n, GIT_CONFIG_VALUE_n). */
function settings(env: NodeJS.ProcessEnv): Map<string, string> {
	const found = new Map<string, string>();
	for (let i = 0; i < Number(env.GIT_CONFIG_COUNT); i++)
		found.set(env[`GIT_CONFIG_KEY_${i}`] ?? '', env[`GIT_CONFIG_VALUE_${i}`] ?? '');
	return found;
}

describe('gitEnv', () => {
	test("the token is a header for the repository's host only, and redirects stay as git has them", async () => {
		const { gitEnv } = await source();
		const config = settings(
			gitEnv({ url: 'https://git.example.com:8443/org/uft.git', user: 'me', token: 't0ken' }, false)
		);
		expect(config.get('http.https://git.example.com:8443/.extraHeader')).toBe(
			`Authorization: Basic ${Buffer.from('me:t0ken').toString('base64')}`
		);
		// Not for every host, as plain http.extraHeader would be.
		expect([...config.keys()].map((k) => k.toLowerCase())).not.toContain('http.extraheader');
		// git's own default (initial): an address the server sends on still works.
		expect(config.has('http.followRedirects')).toBe(false);
	});

	test("git gives the header to the repository's host and to no other", async () => {
		const { gitEnv } = await source();
		const env = gitEnv({ url: 'https://git.example.com/org/uft.git', token: 't0ken' }, false);
		const header = (url: string) =>
			execFileSync('git', ['config', '--get-urlmatch', 'http.extraHeader', url], {
				env,
				encoding: 'utf8'
			}).trim();
		expect(header('https://git.example.com/org/uft.git/info/refs')).toContain(
			'Authorization: Basic'
		);
		// git config ends with status 1 when no setting matches the address.
		expect(() => header('https://evil.example.net/org/uft.git/info/refs')).toThrow(
			'Command failed'
		);
	});
});

describe('gitUrlProblem', () => {
	test('takes HTTPS without credentials only', async () => {
		const { gitUrlProblem } = await source();
		expect(gitUrlProblem('https://git.example.com/org/uft.git')).toBeUndefined();
		expect(gitUrlProblem('http://git.example.com/org/uft.git')).toContain('https://');
		// oxlint-disable-next-line browser-security/no-password-in-url -- the address that must be refused
		expect(gitUrlProblem('https://me:token@git.example.com/org/uft.git')).toContain(
			'UFT_GIT_TOKEN'
		);
		expect(gitUrlProblem('git@github.com:org/uft.git')).toContain('HTTPS address');
		expect(gitUrlProblem('file:///tmp/repo')).toContain('https://');
	});
});

/** Runs git in a stand-in repository, without this computer's git settings. */
const run = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, {
		cwd,
		env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
	});

describe('fetchRepository', () => {
	test('checks out only the text files of the tests, and a new commit on the next read', async () => {
		const repo = mkdtempSync(join(tmpdir(), 'uft-repo-'));
		run(repo, 'init', '-q', '-b', 'main');
		run(repo, 'config', 'user.email', 'test@example.com');
		run(repo, 'config', 'user.name', 'Test');
		run(repo, 'config', 'uploadpack.allowFilter', 'true');
		mkdirSync(join(repo, 'Sales/VA01/Action1'), { recursive: true });
		writeFileSync(join(repo, 'Sales/VA01/Action1/Script.mts'), 'Wait 1');
		writeFileSync(join(repo, 'Sales/VA01/Action1/ObjectRepository.bdb'), 'binary');
		run(repo, 'add', '.');
		run(repo, 'commit', '-q', '-m', 'one');

		const { checkoutFiles, fetchRepository } = await source();
		expect(await checkoutFiles()).toBeUndefined();
		const first = await fetchRepository({ url: `file://${repo}` }, true);
		expect(first.branch).toBe('main');
		const read = await checkoutFiles();
		expect(read?.files).toEqual([{ path: 'Sales/VA01/Action1/Script.mts', text: 'Wait 1' }]);
		expect(read?.commit).toBe(first.commit);
		expect(existsSync(join(data, 'uft/git/Sales/VA01/Action1/ObjectRepository.bdb'))).toBe(false);

		writeFileSync(join(repo, 'Sales/VA01/Action1/Script.mts'), 'Wait 2');
		run(repo, 'commit', '-q', '-am', 'two');
		const second = await fetchRepository({ url: `file://${repo}`, branch: 'main' }, true);
		expect(second.commit).not.toBe(first.commit);
		expect((await checkoutFiles())?.files[0]?.text).toBe('Wait 2');
	});

	test('a symbolic link in the repository is not followed', async () => {
		const repo = mkdtempSync(join(tmpdir(), 'uft-repo-'));
		const secret = join(data, 'secret.env');
		writeFileSync(secret, 'SAP_PASSWORD=secret');
		run(repo, 'init', '-q', '-b', 'main');
		run(repo, 'config', 'user.email', 'test@example.com');
		run(repo, 'config', 'user.name', 'Test');
		run(repo, 'config', 'uploadpack.allowFilter', 'true');
		mkdirSync(join(repo, 'T/Action1'), { recursive: true });
		symlinkSync(secret, join(repo, 'T/Action1/Script.mts'));
		run(repo, 'add', '.');
		run(repo, 'commit', '-q', '-m', 'link');

		const { checkoutFiles, fetchRepository } = await source();
		await fetchRepository({ url: `file://${repo}` }, true);
		expect(JSON.stringify((await checkoutFiles())?.files)).not.toContain('SAP_PASSWORD');
	});

	test('the folder reader skips symbolic links', async () => {
		const { readFolder } = await source();
		const root = mkdtempSync(join(tmpdir(), 'uft-folder-'));
		writeFileSync(join(data, 'secret.mts'), 'SAP_PASSWORD=secret');
		symlinkSync(join(data, 'secret.mts'), join(root, 'Script.mts'));
		expect(readFolder(root)).toEqual([]);
	});

	test('names what git says when the repository cannot be read', async () => {
		const { fetchRepository } = await source();
		await expect(fetchRepository({ url: `file://${join(data, 'missing')}` }, true)).rejects.toThrow(
			/^Git: /
		);
	});
});
