// Checks test users per role (sap-plugin/users.ts): their rows in systems.json, which user a test
// gets for a role, and the notes the sign-in leaves beside a user's session (session.ts).
import { randomUUID } from 'node:crypto';
import { test, expect } from '../../sap-plugin';
import {
	clearSession,
	hasSession,
	noteSignInFailure,
	removeSession,
	sessionFile,
	signInFailure
} from '../../sap-plugin/session';
import { parseSystems } from '../../sap-plugin/systems';
import { signInAccounts, type SystemUser } from '../../sap-plugin/systems-schema';
import {
	chooseUser,
	testUser,
	userSessionKey,
	userSetUp,
	type UserStatus
} from '../../sap-plugin/users';
import { writeFileSync } from 'node:fs';

const user = (id: string, roles: string[]): SystemUser => ({
	id,
	roles,
	env: {
		user: `SAP_${id.toUpperCase().replaceAll('-', '_')}_USERNAME`,
		password: `SAP_${id.toUpperCase().replaceAll('-', '_')}_PASSWORD`
	}
});

const row = (users: unknown) =>
	JSON.stringify({
		systems: [
			{
				id: 'sap',
				title: 'SAP',
				signIn: { method: 'sapLogin' },
				env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
				tests: ['fiori'],
				users
			}
		]
	});

test('systems.json: test users with their roles and settings', () => {
	const users = [user('sales-1', ['sales']), user('no-role', [])];
	const [system] = parseSystems(row(users));
	expect(system.users).toEqual(users);
	// Their passwords are held away from the workers like the system's own.
	expect(signInAccounts([system]).map((a) => a.env.password)).toEqual([
		'SAP_PASSWORD',
		'SAP_SALES_1_PASSWORD',
		'SAP_NO_ROLE_PASSWORD'
	]);
	expect(parseSystems(row(undefined))[0].users).toBeUndefined();
});

test('systems.json: refuses test users that would sign in as someone else or not at all', () => {
	const env = { user: 'SAP_A_USERNAME', password: 'SAP_A_PASSWORD' };
	const bad: [unknown, RegExp][] = [
		[{ id: 'a' }, /users must be a list/],
		[[{ id: 'Sales 1', roles: [], env }], /users\[0\]\.id must be lower case/],
		[[{ id: 'a', roles: ['Sales'], env }], /users\[0\]\.roles must be a list of role keys/],
		[[{ id: 'a', env }], /users\[0\]\.roles must be a list/],
		[[{ id: 'a', roles: [], env, role: 'x' }], /users\[0\]: unknown key "role"/],
		[[{ id: 'a', roles: [], env: { ...env, url: 'X_URL' } }], /users\[0\]\.env: unknown key "url"/],
		// A name of another shape could be any variable of the run, typed into a login page.
		[
			[{ id: 'a', roles: [], env: { ...env, password: 'AWS_SECRET_ACCESS_KEY' } }],
			/users\[0\]\.env\.password must be a name that ends with _PASS or _PASSWORD/
		],
		[
			[{ id: 'a', roles: [], env: { ...env, user: 'NODE_USER' } }],
			/"NODE_USER" is a variable other programs read/
		],
		[
			[
				{ id: 'a', roles: [], env },
				{ id: 'a', roles: [], env: { user: 'SAP_B_USER', password: 'SAP_B_PASS' } }
			],
			/the id "a" is used twice/
		],
		// One name for two values would sign in one user with another's password.
		[
			[{ id: 'a', roles: [], env: { user: 'SAP_A_USER', password: 'SAP_PASSWORD' } }],
			/the setting SAP_PASSWORD is used twice/
		],
		[
			[
				{ id: 'a', roles: [], env },
				{ id: 'b', roles: [], env: { user: 'SAP_B_USER', password: 'SAP_A_PASSWORD' } }
			],
			/the setting SAP_A_PASSWORD is used twice/
		]
	];
	for (const [users, message] of bad)
		expect(() => parseSystems(row(users)), JSON.stringify(users)).toThrow(message);
});

test('systems.json: a test user may sign in with a language of its own', () => {
	const german = { ...user('sales-de', ['sales']), language: 'DE' };
	expect(parseSystems(row([german]))[0].users).toEqual([german]);
	const env = { user: 'SAP_A_USERNAME', password: 'SAP_A_PASSWORD' };
	for (const language of ['de', 'GER', 'D', 1, ''])
		expect(
			() => parseSystems(row([{ id: 'a', roles: [], env, language }])),
			String(language)
		).toThrow(/users\[0\]\.language must be a two-letter language key in upper case/);
});

test('systems.json: test users only on a system with the SAP login, which ends their sessions', () => {
	const users = [
		{ id: 'a', roles: [], env: { user: 'SAP_A_USERNAME', password: 'SAP_A_PASSWORD' } }
	];
	const withMethod = (signIn: unknown) => {
		const parsed: { systems: Record<string, unknown>[] } = JSON.parse(row(users));
		parsed.systems[0].signIn = signIn;
		return JSON.stringify(parsed);
	};
	expect(() => parseSystems(withMethod({ method: 'ias' }))).toThrow(
		/users: test users need signIn method "sapLogin"/
	);
	expect(() => parseSystems(row(users))).not.toThrow();
});

const system = {
	id: 'sap',
	title: 'SAP test system',
	env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
	users: [user('sales-1', ['sales']), user('sales-2', ['sales', 'billing']), user('no-role', [])]
};
const all = (status: UserStatus) => () => status;
const signedIn = all({ signedIn: true });

test('chooseUser: a signed-in user with the role, or without it', () => {
	expect(chooseUser(system, { role: 'billing' }, { status: signedIn })).toEqual({
		user: system.users[1]
	});
	expect(chooseUser(system, { role: 'billing', without: true }, { status: signedIn })).toEqual({
		user: system.users[0]
	});
	// Tests side by side get different users of the role, by their worker's index.
	const picked = [0, 1, 2, 3].map((spread) =>
		chooseUser(system, { role: 'sales' }, { spread, status: signedIn })
	);
	expect(picked.map((p) => ('user' in p ? p.user.id : p))).toEqual([
		'sales-1',
		'sales-2',
		'sales-1',
		'sales-2'
	]);
	// Never the user the test already runs as: a lock test gets a second one.
	expect(chooseUser(system, { role: 'sales' }, { exclude: ['sales-1'], status: signedIn })).toEqual(
		{ user: system.users[1] }
	);
	// One whose sign-in failed is passed over while another is signed in.
	expect(
		chooseUser(
			system,
			{ role: 'sales' },
			{
				status: (u) =>
					u.id === 'sales-1' ? { signedIn: false, failure: 'wrong password' } : { signedIn: true }
			}
		)
	).toEqual({ user: system.users[1] });
});

test('chooseUser: a user with a language only for a test that asks for it', () => {
	const german = { ...user('sales-de', ['sales']), language: 'DE' };
	const withGerman = { ...system, users: [...system.users, german] };
	// Without a language, never the German one, which would show the test other texts.
	const picked = [0, 1, 2].map((spread) =>
		chooseUser(withGerman, { role: 'sales' }, { spread, status: signedIn })
	);
	expect(picked.map((p) => ('user' in p ? p.user.id : p))).toEqual([
		'sales-1',
		'sales-2',
		'sales-1'
	]);
	expect(chooseUser(withGerman, { role: 'sales', language: 'DE' }, { status: signedIn })).toEqual({
		user: german
	});
	expect(chooseUser(withGerman, { role: 'sales', language: 'FR' }, { status: signedIn })).toEqual({
		fail: expect.stringContaining(
			'systems.json declares no user of "sap" with the role "sales" and the language FR'
		)
	});
	expect(testUser(german).language).toBe('DE');
	expect(testUser(system.users[0])).not.toHaveProperty('language');
});

test('chooseUser: one user by its id, whatever its roles and language', () => {
	const german = { ...user('sales-de', ['sales']), language: 'DE' };
	const withGerman = { ...system, users: [...system.users, german] };
	expect(chooseUser(withGerman, { id: 'sales-de' }, { status: signedIn })).toEqual({
		user: german
	});
	// The same one whatever the worker: the spread picks among several, and an id names one.
	expect(chooseUser(withGerman, { id: 'sales-2' }, { spread: 1, status: signedIn })).toEqual({
		user: system.users[1]
	});
	expect(chooseUser(withGerman, { id: 'nobody' }, { status: signedIn })).toEqual({
		fail: expect.stringContaining('systems.json declares no user of "sap" with the id "nobody"')
	});
	expect(
		chooseUser(withGerman, { id: 'sales-1' }, { exclude: ['sales-1'], status: signedIn })
	).toEqual({ fail: expect.stringContaining('with the id "sales-1" besides sales-1') });
	expect(chooseUser(withGerman, { id: 'sales-1' }, { status: all({ signedIn: false }) })).toEqual({
		skip: expect.stringContaining(
			'no user with the id "sales-1" is set up for SAP test system: set SAP_SALES_1_USERNAME and SAP_SALES_1_PASSWORD'
		)
	});
});

test('chooseUser: fails without a declared user or a working sign-in, skips one not set up', () => {
	expect(chooseUser(system, { role: 'admin' }, { status: signedIn })).toEqual({
		fail: expect.stringContaining('systems.json declares no user of "sap" with the role "admin"')
	});
	expect(
		chooseUser(system, { role: 'billing' }, { exclude: ['sales-2'], status: signedIn })
	).toEqual({ fail: expect.stringContaining('with the role "billing" besides sales-2') });
	expect(
		chooseUser(
			system,
			{ role: 'sales' },
			{ status: all({ signedIn: false, failure: 'Still on the login page' }) }
		)
	).toEqual({
		fail: expect.stringContaining('the sign-in of sales-1 failed (Still on the login page)')
	});
	expect(chooseUser(system, { role: 'sales' }, { status: all({ signedIn: false }) })).toEqual({
		skip: expect.stringContaining(
			'set SAP_SALES_1_USERNAME and SAP_SALES_1_PASSWORD, or SAP_SALES_2_USERNAME and SAP_SALES_2_PASSWORD'
		)
	});
});

test('testUser: the user name from its setting, never the password', () => {
	const sales = user('sales-1', ['sales']);
	process.env[sales.env.user] = 'TESTER1';
	process.env[sales.env.password] = 'secret';
	try {
		const seen = testUser(sales);
		expect(seen).toEqual({ id: 'sales-1', roles: ['sales'], name: 'TESTER1' });
		expect(JSON.stringify(seen)).not.toContain('secret');
	} finally {
		delete process.env[sales.env.user];
		delete process.env[sales.env.password];
	}
});

test("a test user's session: empty after clearing, a note when its sign-in failed", () => {
	const key = userSessionKey(`plugin-test-${randomUUID().slice(0, 8)}`, 'sales-1');
	try {
		clearSession(key);
		expect(hasSession(key)).toBe(false);
		noteSignInFailure(key, 'Still on the login page: check SAP_SALES_1_USERNAME');
		expect(signInFailure(key)).toBe('Still on the login page: check SAP_SALES_1_USERNAME');
		// A new sign-in starts without the note of the last one.
		clearSession(key);
		expect(signInFailure(key)).toBeUndefined();
		writeFileSync(sessionFile(key), JSON.stringify({ cookies: [{ name: 'SAP' }], origins: [] }));
		expect(hasSession(key)).toBe(true);
	} finally {
		removeSession(key);
	}
	expect(hasSession(key)).toBe(false);
	expect(signInFailure(key)).toBeUndefined();
});

test('a test user counts as set up with the system address, its name and its password', () => {
	const sales = user('sales-1', ['sales']);
	const settings = { SAP_URL: 'https://sap.example', SAP_SALES_1_USERNAME: 'TESTER1' };
	expect(userSetUp(system, sales, { ...settings, SAP_SALES_1_PASSWORD: 'secret' })).toBe(true);
	// In a test worker the password is held by the main process (sign-in-broker.ts).
	expect(userSetUp(system, sales, { ...settings, SAP_SIGNIN_HELD: 'SAP_SALES_1_PASSWORD' })).toBe(
		true
	);
	expect(userSetUp(system, sales, settings)).toBe(false);
	expect(
		userSetUp(system, sales, { SAP_SALES_1_USERNAME: 'TESTER1', SAP_SALES_1_PASSWORD: 'secret' })
	).toBe(false);
});

test('chooseUser: a session an earlier run left counts for nothing once the user is not set up', () => {
	const own = { ...system, id: `plugin-test-${randomUUID().slice(0, 8)}` };
	const key = userSessionKey(own.id, 'sales-1');
	const names = ['SAP_URL', 'SAP_SALES_1_USERNAME', 'SAP_SALES_1_PASSWORD'];
	const before = names.map((name) => process.env[name]);
	try {
		// Creates the folder too: this test may run alone, in a checkout without one.
		clearSession(key);
		writeFileSync(sessionFile(key), JSON.stringify({ cookies: [{ name: 'SAP' }], origins: [] }));
		for (const name of names) delete process.env[name];
		expect(chooseUser(own, { role: 'sales' }, { exclude: ['sales-2'] })).toEqual({
			skip: expect.stringContaining('set SAP_SALES_1_USERNAME and SAP_SALES_1_PASSWORD')
		});
		Object.assign(process.env, {
			SAP_URL: 'https://sap.example',
			SAP_SALES_1_USERNAME: 'TESTER1',
			SAP_SALES_1_PASSWORD: 'secret'
		});
		expect(chooseUser(own, { role: 'sales' }, { exclude: ['sales-2'] })).toEqual({
			user: own.users[0]
		});
	} finally {
		names.forEach((name, i) => {
			if (before[i] === undefined) delete process.env[name];
			else process.env[name] = before[i];
		});
		removeSession(key);
	}
});
