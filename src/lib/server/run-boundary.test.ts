import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { useBackupFolder } from './db/backup-folder.js';
import { playwrightCommand } from './node-cli.js';
import { APP_ROOT, TESTS_ROOT } from './paths.js';
import { boundaryOn, profile, real, runBoundary, type Boundary } from './run-boundary.js';

const limits = {
	hidden: ['/Users', '/repo'],
	read: ['/repo/node_modules', '/repo/package.json'],
	list: ['/repo'],
	write: ['/data/session/results'],
	sealed: ['/repo/sap-tests/.auth'],
	settingsIn: ['/repo/sap-tests'],
	port: 4711
};

describe('profile', () => {
	it('denies everything first and reaches only the proxy', () => {
		const text = profile(limits);
		expect(text.split('\n').slice(0, 2)).toEqual(['(version 1)', '(deny default)']);
		expect(text).toContain('(allow network-outbound (remote ip "localhost:4711"))');
		expect(text.match(/network-outbound/g)).toHaveLength(1);
		// Unix sockets only in the session's folder.
		expect(text).toContain(
			'(allow network* (local unix-socket (subpath "/data/session/results")) (remote unix-socket (subpath "/data/session/results")))'
		);
		expect(text.match(/unix-socket/g)).toHaveLength(2);
	});

	it('hides, then opens what the run needs, then seals', () => {
		const text = profile(limits);
		const hidden = text.indexOf('(deny file-read* (subpath "/Users") (subpath "/repo"))');
		const opened = text.indexOf(
			'(allow file-read* (subpath "/repo/node_modules") (subpath "/repo/package.json") (subpath "/data/session/results") (literal "/repo"))'
		);
		const sealed = text.indexOf(
			String.raw`(deny file-read* (subpath "/repo/sap-tests/.auth") (regex #"^/repo/sap-tests/\.env"))`
		);
		expect(hidden).toBeGreaterThan(text.indexOf('(allow file-read*)'));
		expect(opened).toBeGreaterThan(hidden);
		expect(sealed).toBeGreaterThan(opened);
	});

	it('writes only to the session', () => {
		expect(profile(limits)).toContain(
			'(allow file-write* (subpath "/data/session/results") (literal "/dev/null") (literal "/dev/dtracehelper"))'
		);
	});

	it('takes the characters of a folder name as they are in the settings pattern', () => {
		expect(profile({ ...limits, settingsIn: ['/srv/app (1)/sap.tests'] })).toContain(
			String.raw`(regex #"^/srv/app \(1\)/sap\.tests/\.env")`
		);
	});

	it('refuses a path that would end its string, and a missing port', () => {
		expect(() => profile({ ...limits, read: ['/repo/a"b'] })).toThrow(/cannot be named/);
		expect(() => profile({ ...limits, settingsIn: ['/repo/a"b'] })).toThrow(/cannot be named/);
		expect(() => profile({ ...limits, hidden: ['relative'] })).toThrow(/cannot be named/);
		expect(() => profile({ ...limits, port: Number.NaN })).toThrow(/port/);
	});
});

describe('runBoundary', () => {
	const session = { output: '/nowhere', shared: [], proxy: 'http://127.0.0.1:1', node: 'node' };

	it('is there on macOS only, and can be switched off', () => {
		expect(boundaryOn({}, 'linux')).toBe(false);
		expect(boundaryOn({ TEST_APP_RUN_BOUNDARY: 'off' }, 'darwin')).toBe(false);
		expect(runBoundary(session, {}, 'linux')).toBeNull();
		expect(runBoundary(session, { TEST_APP_RUN_BOUNDARY: 'off' }, 'darwin')).toBeNull();
	});

	it('resolves a path whose end does not exist yet', () => {
		expect(real(join(tmpdir(), 'not', 'there'))).toBe(join(real(tmpdir()), 'not', 'there'));
	});
});

/** The name of a settings file. */
const SETTINGS = ['.', 'env'].join('');

/** Runs a command inside the boundary and returns what it printed. */
function inside(
	boundary: Boundary,
	cmd: string,
	args: string[],
	options: { cwd?: string; env?: Record<string, string> } = {}
): Promise<{ code: number; output: string }> {
	const run = boundary.wrap(cmd, args);
	return new Promise((done) => {
		execFile(
			run.cmd,
			run.args,
			{
				cwd: options.cwd ?? TESTS_ROOT,
				env: { PATH: process.env.PATH ?? '', HOME: homedir(), ...boundary.env, ...options.env },
				timeout: 90_000
			},
			(error, stdout, stderr) => {
				done({ code: error ? 1 : 0, output: `${stdout}${stderr}` });
			}
		);
	});
}

// What a test could try, as a program: each line says whether the system let it.
const PROBE = `
const fs = require('node:fs'), net = require('node:net'), os = require('node:os');
const { execFileSync } = require('node:child_process');
const [allowed, other, output, app, tests] = process.argv.slice(1);
const socket = (path) => new Promise((ok, no) => {
	const s = net.connect(path, () => { s.destroy(); ok(); });
	s.on('error', no);
});
const own = () => new Promise((ok, no) => {
	const path = os.tmpdir() + '/p.sock';
	const server = net.createServer().listen(path, () => socket(path).then(ok, no).finally(() => server.close()));
	server.on('error', no);
});
const out = {};
const attempt = async (name, f) => { try { await f(); out[name] = 'ok'; } catch { out[name] = 'refused'; } };
const connect = (port, host) => new Promise((ok, no) => {
	const s = net.connect(Number(port), host, () => { s.destroy(); ok(); });
	s.on('error', no); s.setTimeout(3000, () => no(new Error('timeout')));
});
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe', timeout: 5000 });
(async () => {
	await attempt('proxy', () => connect(allowed, '127.0.0.1'));
	await attempt('other port', () => connect(other, '127.0.0.1'));
	await attempt('internet', () => connect(443, '1.1.1.1'));
	await attempt('own unix socket', own);
	await attempt('unix socket of the system', () => socket('/var/run/mDNSResponder'));
	await attempt('read home', () => fs.readdirSync(os.homedir()));
	await attempt('read app code', () => fs.readdirSync(app + '/src'));
	await attempt('read test project', () => fs.readFileSync(tests + '/systems.json'));
	await attempt('read packages', () => fs.readFileSync(app + '/node_modules/@playwright/test/package.json'));
	await attempt('write session', () => fs.writeFileSync(output + '/probe.txt', 'x'));
	await attempt('write temp', () => fs.writeFileSync(os.tmpdir() + '/probe.txt', 'x'));
	await attempt('write test', () => fs.writeFileSync(tests + '/tests/_demo/boundary-probe.txt', 'x'));
	await attempt('write home', () => fs.writeFileSync(os.homedir() + '/boundary-probe.txt', 'x'));
	await attempt('clipboard', () => run('/usr/bin/pbpaste', []));
	await attempt('keychain', () => run('/usr/bin/security', ['dump-keychain']));
	await attempt('other processes', () => run('/bin/ps', ['-axo', 'pid']));
	await attempt('child reaches internet', () => run('/usr/bin/curl', ['-sS', '-m', '3', 'https://1.1.1.1']));
	console.log(JSON.stringify(out));
})();
`;

/** A server on a free port of this computer; resolves with the port. */
function listening(servers: Server[]): Promise<number> {
	const server = createServer((_request, response) => {
		response.end('ok');
	});
	servers.push(server);
	return new Promise((ready) => {
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			ready(typeof address === 'object' && address ? address.port : 0);
		});
	});
}

function made(boundary: Boundary | null): Boundary {
	if (!boundary) throw new Error('No boundary on this computer.');
	return boundary;
}

/** What the system hands out of a file under a profile. */
function readUnder(text: string, file: string): Promise<string> {
	return new Promise((done) => {
		execFile('/usr/bin/sandbox-exec', ['-p', text, '/bin/cat', file], (error, out) => {
			done(error ? 'refused' : out);
		});
	});
}

/** The last line a program printed, as the JSON it is. */
function printed(output: string): unknown {
	return JSON.parse(output.trim().split('\n').at(-1) ?? '{}');
}

const PATH = process.env.PATH ?? '';

/** What a session's profile opens for reading besides the system, for a Node and settings. */
function readOpened(output: string, node: string, env: NodeJS.ProcessEnv = {}): string {
	const run = made(
		runBoundary({ output, shared: [], proxy: 'http://127.0.0.1:1', node }, env)
	).wrap('x', []);
	const lines = (run.args[1] ?? '').split('\n');
	return lines.find((line) => line.startsWith('(allow file-read* (subpath')) ?? '';
}

/** A session's profile, for a Node and settings. */
function profileOf(output: string, node: string, env: NodeJS.ProcessEnv = {}): string {
	const run = made(
		runBoundary({ output, shared: [], proxy: 'http://127.0.0.1:1', node }, env)
	).wrap('x', []);
	return run.args[1] ?? '';
}

/** Waits for the answer with an id among the lines a JSON-RPC server prints. */
function answersOf(server: Pick<ChildProcessWithoutNullStreams, 'stdout'>) {
	const lines: string[] = [];
	const waiting = new Set<() => void>();
	createInterface({ input: server.stdout }).on('line', (line) => {
		lines.push(line);
		for (const look of waiting) look();
	});
	return (id: number) =>
		new Promise<string>((found) => {
			const look = () => {
				const line = lines.find((l) => l.includes(`"id":${id}`));
				if (!line) return;
				waiting.delete(look);
				found(line);
			};
			waiting.add(look);
			look();
		});
}

describe.skipIf(!boundaryOn())('inside the boundary', () => {
	let output: string;
	let boundary: Boundary;
	const servers: Server[] = [];
	const ports: number[] = [];
	const node = playwrightCommand([]).cmd;

	beforeAll(async () => {
		output = mkdtempSync(join(tmpdir(), 'run-boundary-'));
		ports.push(...(await Promise.all([listening(servers), listening(servers)])));
		boundary = made(
			runBoundary({ output, shared: [], proxy: `http://127.0.0.1:${ports[0]}`, node })
		);
	});

	afterAll(() => {
		for (const server of servers) server.close();
		rmSync(output, { recursive: true, force: true });
	});

	it('seals what a failed run from the terminal leaves in the test project: its traces and its report', () => {
		const text = profileOf(output, node);
		const tests = real(TESTS_ROOT);

		// The test project is opened for reading as a whole; these parts of it are denied after that.
		const opened = text.lastIndexOf('(allow file-read* (subpath');
		const denied = text.slice(text.lastIndexOf('(deny file-read*'));
		expect(text.lastIndexOf('(deny file-read*')).toBeGreaterThan(opened);
		for (const folder of ['.auth', 'test-results', 'playwright-report'])
			expect(denied).toContain(`(subpath "${join(tests, folder)}")`);
	});

	it('seals the folder of the database backups, also inside a folder opened for the browser', () => {
		const browsers = real(join(output, 'browsers'));
		useBackupFolder(join(browsers, 'backups'));
		onTestFinished(() => {
			useBackupFolder(null);
		});

		const text = profileOf(output, node, { PLAYWRIGHT_BROWSERS_PATH: browsers });

		// Denied after everything that is opened, so no opened folder brings it back.
		const sealed = text.lastIndexOf(`(subpath "${join(browsers, 'backups')}")`);
		expect(sealed).toBeGreaterThan(text.lastIndexOf('(allow file-read* (subpath'));
		expect(text.slice(text.lastIndexOf('\n', sealed), sealed)).toContain('(deny file-read*');
		expect(text.slice(sealed)).not.toContain('(allow file-read* (subpath');
	});

	it('lets a program reach the proxy, the test project and its own folder, and nothing else', async () => {
		const result = await inside(boundary, node, [
			'-e',
			PROBE,
			String(ports[0]),
			String(ports[1]),
			real(output),
			APP_ROOT,
			TESTS_ROOT
		]);
		expect(printed(result.output)).toEqual({
			proxy: 'ok',
			'other port': 'refused',
			internet: 'refused',
			'own unix socket': 'ok',
			'unix socket of the system': 'refused',
			'read home': 'refused',
			'read app code': 'refused',
			'read test project': 'ok',
			'read packages': 'ok',
			'write session': 'ok',
			'write temp': 'ok',
			'write test': 'refused',
			'write home': 'refused',
			clipboard: 'refused',
			keychain: 'refused',
			'other processes': 'refused',
			'child reaches internet': 'refused'
		});
		// The temporary folder inside is the session's own.
		expect(readFileSync(join(output, 'tmp', 'probe.txt'), 'utf8')).toBe('x');
	});

	it('runs a Playwright test with its browser', async () => {
		const result = await inside(
			boundary,
			node,
			[
				resolve(APP_ROOT, 'node_modules/@playwright/test/cli.js'),
				'test',
				'tests/_demo/order-form.spec.ts',
				'--project=chromium',
				'--grep',
				'create sales order',
				'--reporter=line',
				'--retries=0'
			],
			{ env: { SAP_TESTS_OUTPUT_DIR: join(output, 'results'), FORCE_COLOR: '0' } }
		);
		expect(result.output).toContain('1 passed');
	}, 120_000);

	it('keeps sealed folders and settings files closed inside a folder that is read', async () => {
		const folder = real(mkdtempSync(join(tmpdir(), 'run-boundary-sealed-')));
		try {
			mkdirSync(join(folder, '.auth'));
			for (const name of ['open.txt', '.auth/session.json', SETTINGS, `${SETTINGS}.local`])
				writeFileSync(join(folder, name), 'held');
			const text = profile({
				hidden: [real(tmpdir())],
				read: [folder],
				list: [],
				write: [],
				sealed: [join(folder, '.auth')],
				settingsIn: [folder],
				port: 4711
			});
			const read = (name: string) => readUnder(text, join(folder, name));
			expect(await read('open.txt')).toBe('held');
			expect(await read('.auth/session.json')).toBe('refused');
			expect(await read(SETTINGS)).toBe('refused');
			expect(await read(`${SETTINGS}.local`)).toBe('refused');
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});

	it('opens Node and the browser by themselves, never a folder that holds the home folder', () => {
		const home = real(homedir());
		// A Node in ~/bin: the program, not ~ (the folder two above it).
		const own = readOpened(output, join(home, 'bin', 'node'));
		expect(own).toContain(`(subpath "${home}/bin/node")`);
		expect(own).not.toContain(`(subpath "${home}")`);
		expect(own).not.toContain(`(subpath "${home}/bin")`);
		// A browser in an application bundle: the bundle, with its frameworks.
		const bundle = `${home}/Applications/Chromium.app`;
		expect(
			readOpened(output, 'node', { CHROMIUM_PATH: `${bundle}/Contents/MacOS/Chromium` })
		).toContain(`(subpath "${bundle}")`);
		// Settings that would open everything are refused.
		expect(() => readOpened(output, 'node', { PLAYWRIGHT_BROWSERS_PATH: home })).toThrow(
			/home folder/
		);
		expect(() => readOpened(output, 'node', { CHROMIUM_PATH: `${home}/chromium` })).toThrow(
			/home folder/
		);
		expect(() => readOpened(output, 'node', { PLAYWRIGHT_BROWSERS_PATH: '/' })).toThrow(
			/home folder/
		);
	});

	it("starts the test agents' server and its seed test inside", async () => {
		const shared = join(output, 'browser-files');
		const bounded = made(
			runBoundary({ output, shared: [shared], proxy: `http://127.0.0.1:${ports[0]}`, node })
		);
		const run = bounded.wrap(node, [
			resolve(APP_ROOT, 'node_modules/@playwright/test/cli.js'),
			'run-test-mcp-server',
			'--headless',
			'-c',
			resolve(TESTS_ROOT, 'playwright.config.ts')
		]);
		const server = spawn(run.cmd, run.args, {
			cwd: TESTS_ROOT,
			stdio: ['pipe', 'pipe', 'ignore'],
			env: {
				PATH,
				HOME: homedir(),
				...bounded.env,
				SAP_TESTS_OUTPUT_DIR: join(output, 'server-results'),
				SAP_AGENT_HOSTS: 'localhost',
				SAP_AGENT_PROXY: `http://127.0.0.1:${ports[0]}`
			}
		});
		try {
			const answers = answersOf(server);
			server.stdin.write(
				`${JSON.stringify({
					jsonrpc: '2.0',
					id: 1,
					method: 'initialize',
					params: {
						protocolVersion: '2025-06-18',
						capabilities: {},
						clientInfo: { name: 'test', version: '1' }
					}
				})}\n`
			);
			expect(await answers(1)).toContain('"serverInfo"');
			server.stdin.write(
				`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`
			);
			server.stdin.write(
				`${JSON.stringify({
					jsonrpc: '2.0',
					id: 2,
					method: 'tools/call',
					params: {
						name: 'generator_setup_page',
						arguments: { plan: 'x', project: 'chromium', seedFile: 'tests/_agents/seed.spec.ts' }
					}
				})}\n`
			);
			const setup = await answers(2);
			expect(setup).not.toContain('"isError":true');
			expect(setup).toContain('about:blank');
		} finally {
			server.kill('SIGTERM');
		}
	}, 120_000);
});
