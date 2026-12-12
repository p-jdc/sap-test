// Checks the fixtures that run a test as a test user (sap-plugin/index.ts: `user`, `sapUser`,
// `storageState`, `userPage`) without SAP: stand-in sessions for the SAP system's users of
// systems.json, each with a cookie that names its user. Runs
// tests/_plugin/fixtures/users/users.run.ts in a run of its own, which gets made-up settings for
// those users.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from '../../sap-plugin';
import { clearSession, removeSession, sessionFile } from '../../sap-plugin/session';
import { signInSystem } from '../../sap-plugin/systems';
import { userSessionKey } from '../../sap-plugin/users';

// A Playwright run with its own browser: on a busy computer that alone can take longer than the
// usual 30 seconds.
test.describe.configure({ timeout: 120_000 });

const root = join(import.meta.dirname, '..', '..');
const fixtures = join(import.meta.dirname, 'fixtures', 'users');
const cli = join(root, '..', 'node_modules', '@playwright', 'test', 'cli.js');

test('a test starts as the test user it names, and userPage opens others', async () => {
	const system = signInSystem('sap');
	const users = system.users ?? [];
	// What the run needs of systems.json: two users with the role, so userPage finds one besides
	// the page's, and one without it.
	const sales = users.filter((user) => user.roles.includes('sales'));
	test.skip(
		sales.length < 2 || sales.length === users.length,
		'systems.json declares no two users with the role "sales" and one without it'
	);
	const keys = [system.id, ...users.map((user) => userSessionKey(system.id, user.id))];
	// The stand-ins take the places of real sessions: never while one is there, such as one of a
	// run in this checkout.
	const folder = dirname(sessionFile(system.id));
	const taken = existsSync(folder)
		? readdirSync(folder).filter(
				(name) => name.startsWith(`${system.id}-`) || name.startsWith(`${system.id}.`)
			)
		: [];
	test.skip(taken.length > 0, `sessions of ${system.id} are saved: ${taken.join(', ')}`);

	const dir = mkdtempSync(join(tmpdir(), 'users-'));
	const logFile = join(dir, 'log');
	const settings: Record<string, string> = { [system.env.url]: 'https://sap.example' };
	for (const user of users) {
		settings[user.env.user] = `STAND_IN_${user.id}`;
		settings[user.env.password] = 'stand-in';
	}
	try {
		for (const [i, key] of keys.entries()) {
			clearSession(key);
			const cookie = { name: 'who', value: i === 0 ? system.id : users[i - 1].id };
			writeFileSync(
				sessionFile(key),
				JSON.stringify({
					cookies: [
						{
							...cookie,
							domain: 'sap.example',
							path: '/',
							expires: -1,
							httpOnly: true,
							secure: true,
							sameSite: 'Lax'
						}
					],
					origins: []
				})
			);
		}
		const child = spawn(
			process.execPath,
			[
				cli,
				'test',
				'--config',
				join(fixtures, 'playwright.config.ts'),
				'--reporter',
				'line',
				// Its own output folder: the default one belongs to the run this test is part of.
				'--output',
				join(dir, 'results')
			],
			{ cwd: root, env: { ...process.env, ...settings, USERS_LOG: logFile } }
		);
		let output = '';
		child.stdout.on('data', (chunk: Buffer) => (output += chunk));
		child.stderr.on('data', (chunk: Buffer) => (output += chunk));
		const exited = await new Promise((done) => child.on('close', done));
		expect(exited, output).toBe(0);
		expect(output).toContain('2 passed');
		// Each context userPage opened is closed when its test ends, before the next one starts.
		const lines = readFileSync(logFile, 'utf8').trim().split('\n');
		expect(lines.at(-1), lines.join(', ')).toBe('next test');
		const closed = lines.slice(0, -1);
		expect(new Set(closed).size, lines.join(', ')).toBe(2);
		for (const line of closed) expect(users.map((user) => `closed ${user.id}`)).toContain(line);
	} finally {
		for (const key of keys) removeSession(key);
	}
});
