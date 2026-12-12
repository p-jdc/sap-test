// The boundary around test code nobody has read. A test is a program: it can open files, start
// other programs and connect anywhere, whatever the rules for the agent's tool calls say. Here the
// operating system holds the limit. On macOS the test agents' MCP server, and with it the browser
// and every test it runs, starts under `sandbox-exec` with a profile that denies everything and
// allows what Playwright and Chromium need:
//
// - the network: only the session's proxy on this computer (agent-proxy.ts), which reaches the
//   session's hosts, and connections between the processes inside. Unix sockets only in the
//   session's own folders: the ssh-agent, the printer service and a Docker socket are such
//   sockets too;
// - files: no home folder, no other volume, no temporary files of other programs, and of this
//   repository only the packages and the test project, without its settings file and its saved
//   sign-in sessions. It writes to the session's own folder only (the browser tools' files too),
//   so not to a test either: the mask writes the generator's tests (test-writer.ts);
// - nothing else of the computer: no keychain, no clipboard, no Apple events, no other program's
//   processes, no starting an app outside the boundary.
//
// What it does not do. `sandbox-exec` is deprecated by Apple, though macOS itself still uses it.
// System folders stay readable, and the names of files anywhere can be asked for (not what is in
// them). On other systems there is no boundary here: on a server the pod and its network policy
// have to be it, and until then such a session runs no unread test.
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { backupFolderInUse } from './db/backup-folder.js';
import { APP_ROOT, DATA_DIR, PACKAGES_DIR, TESTS_ROOT } from './paths.js';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

/** What a profile allows; every path absolute and as the system resolves it (no symlink). */
export type ProfileLimits = {
	/** Folders nothing is read from, unless `read` or `write` name a part of them. */
	hidden: readonly string[];
	/** Folders and files that are read. */
	read: readonly string[];
	/** Folders whose list of names is read, not what is in them. */
	list: readonly string[];
	/** Folders that are read and written. */
	write: readonly string[];
	/** Folders that are not read even inside `read`. */
	sealed: readonly string[];
	/** Folders whose settings files (`.env`, `.env.local`, ...) are not read. */
	settingsIn: readonly string[];
	/** The one port of this computer that may be connected to: the session's proxy. */
	port: number;
};

/** A path as a string of the profile's language. */
function quoted(path: string): string {
	// oxlint-disable-next-line no-control-regex -- a line break would end the rule it stands in
	if (!path.startsWith('/') || /[\u0000-\u001F"]/.test(path))
		throw new Error(`The path ${JSON.stringify(path)} cannot be named in a sandbox profile.`);
	return `"${path.replaceAll('\\', '\\\\')}"`;
}

const subpaths = (paths: readonly string[]) => paths.map((path) => `(subpath ${quoted(path)})`);

/** A regular expression of the profile's language for the settings files of a folder. */
function settingsFiles(folder: string): string {
	quoted(folder);
	const literal = folder.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
	return String.raw`(regex #"^${literal}/\.env")`;
}

const rule = (verdict: 'allow' | 'deny', operation: string, filters: readonly string[]) =>
	filters.length > 0 ? [`(${verdict} ${operation} ${filters.join(' ')})`] : [];

/**
 * The sandbox profile. Later rules win over earlier ones: everything is denied, files are
 * readable, the hidden folders are not, the parts the run needs are again, and what is sealed
 * stays closed whatever came before.
 */
export function profile(limits: ProfileLimits): string {
	if (!Number.isInteger(limits.port) || limits.port < 1 || limits.port > 65_535)
		throw new Error('The run boundary needs the port of the session proxy.');
	return [
		'(version 1)',
		'(deny default)',
		'(import "system.sb")',
		'(allow process-fork)',
		'(allow process-exec)',
		// Only what runs inside: Playwright stops the browser by its process group.
		'(allow signal (target same-sandbox))',
		'(allow signal (target pgrp))',
		'(allow signal (target children))',
		'(allow process-info* (target same-sandbox))',
		'(allow sysctl-read)',
		'(allow ipc-posix-shm*)',
		'(allow ipc-posix-sem*)',
		// Chromium's own processes find each other by these names; without the power source's
		// state it does not start.
		String.raw`(allow mach-register (global-name-regex #"^org\.chromium\.Chromium\."))`,
		String.raw`(allow mach-lookup (global-name-regex #"^org\.chromium\.Chromium\."))`,
		'(allow iokit-open (iokit-user-client-class "RootDomainUserClient"))',
		'(allow file-read*)',
		...rule('deny', 'file-read*', subpaths(limits.hidden)),
		...rule('allow', 'file-read*', [
			...subpaths([...limits.read, ...limits.write]),
			...limits.list.map((folder) => `(literal ${quoted(folder)})`)
		]),
		...rule('deny', 'file-read*', [
			...subpaths(limits.sealed),
			...limits.settingsIn.map((folder) => settingsFiles(folder))
		]),
		// Whether a file exists and how large it is: Node and Chromium ask on the way to their own.
		'(allow file-read-metadata)',
		...rule('allow', 'file-write*', [
			...subpaths(limits.write),
			'(literal "/dev/null")',
			'(literal "/dev/dtracehelper")'
		]),
		// Unix sockets only where the session writes: any other belongs to a program outside.
		...rule(
			'allow',
			'network*',
			subpaths(limits.write).flatMap((folder) => [
				`(local unix-socket ${folder})`,
				`(remote unix-socket ${folder})`
			])
		),
		`(allow network-outbound (remote ip "localhost:${limits.port}"))`,
		// The processes inside talk to each other; nothing outside this computer reaches them.
		'(allow network-bind (local ip "localhost:*"))',
		'(allow network-inbound (local ip "localhost:*"))',
		''
	].join('\n');
}

/** A path as the system resolves it, also when its last parts do not exist yet. */
export function real(path: string): string {
	const full = resolve(path);
	try {
		return realpathSync(full);
	} catch {
		const parent = dirname(full);
		return parent === full ? full : join(real(parent), basename(full));
	}
}

/** A command that runs inside the boundary, and the settings it needs there. */
export type Boundary = {
	wrap: (cmd: string, args: readonly string[]) => { cmd: string; args: string[] };
	env: Record<string, string>;
};

/** Whether this computer can hold the boundary, and it is not switched off. */
export function boundaryOn(
	env: NodeJS.ProcessEnv = process.env,
	platform: string = process.platform
): boolean {
	return platform === 'darwin' && env.TEST_APP_RUN_BOUNDARY !== 'off' && existsSync(SANDBOX_EXEC);
}

/** Whether `folder` is `path` or a folder above it. */
const holds = (folder: string, path: string) =>
	path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

/** The folder of a browser: its application bundle (`….app`) where it is in one. */
function browserFolder(binary: string): string {
	const bundle = /^(.*?\.app)\//.exec(binary);
	return bundle?.[1] ?? dirname(binary);
}

/**
 * The boundary for one session, or null where this computer has none. `output` is the session's
 * own folder, `shared` what it writes besides, `proxy` the address of
 * its proxy and `node` the program its tests run on.
 */
export function runBoundary(
	session: { output: string; shared: readonly string[]; proxy: string; node: string },
	env: NodeJS.ProcessEnv = process.env,
	platform: string = process.platform
): Boundary | null {
	if (!boundaryOn(env, platform)) return null;
	const output = real(session.output);
	// Its own temporary folder: the user's holds what other programs put there.
	const temp = join(output, 'tmp');
	mkdirSync(temp, { recursive: true });
	const app = real(APP_ROOT);
	const tests = real(TESTS_ROOT);
	const home = real(homedir());
	const browsers = real(env.PLAYWRIGHT_BROWSERS_PATH || join(home, 'Library/Caches/ms-playwright'));
	// What is opened for the browser and for Node comes from settings: none of it may be a folder
	// that holds the home folder or this repository, which would open all of it.
	const opened = [
		browsers,
		...(env.CHROMIUM_PATH ? [browserFolder(real(env.CHROMIUM_PATH))] : []),
		// Node itself, where it is installed in the home folder (nvm, fnm, ...): the program alone,
		// by the name it is started with and the file that name leads to.
		...(session.node.startsWith('/') ? [resolve(session.node), real(session.node)] : [])
	];
	const wide = opened.find((folder) => holds(folder, home) || holds(folder, app));
	if (wide)
		throw new Error(
			`The browser or Node is set to a place (${wide}) that would open the home folder or this repository.`
		);
	const backups = backupFolderInUse();
	const text = profile({
		hidden: [
			'/Users',
			home,
			'/Volumes',
			'/private/tmp',
			'/private/var/tmp',
			// Every user's temporary files and caches; the session has its own temporary folder.
			'/private/var/folders',
			'/Library/Keychains',
			app,
			tests,
			real(DATA_DIR)
		],
		read: [
			real(PACKAGES_DIR),
			tests,
			// Node reads these on the way to a test file, to know how to load it.
			join(app, 'package.json'),
			join(app, 'tsconfig.json'),
			...new Set(opened)
		],
		// The bundler of the SAP locators looks for the packages folder from the test project up.
		list: [app],
		write: [output, ...session.shared.map((folder) => real(folder))],
		// The saved sessions, and what a run from the terminal leaves in the test project when a test
		// fails: its traces and its report hold the requests of the signed-in pages, cookies included
		// (playwright.config.ts names the two folders). A session's own runs write elsewhere.
		// The copies of the database (db/backup.ts) lie outside the data directory. Sealed, not
		// hidden: also where the folder lies inside one that is opened for the browser or Node.
		sealed: [
			join(tests, '.auth'),
			join(tests, 'test-results'),
			join(tests, 'playwright-report'),
			...(backups ? [backups] : [])
		],
		settingsIn: [...new Set([tests, app])],
		port: Number(new URL(session.proxy).port)
	});
	return {
		wrap: (cmd, args) => ({ cmd: SANDBOX_EXEC, args: ['-p', text, cmd, ...args] }),
		env: { TMPDIR: temp }
	};
}
