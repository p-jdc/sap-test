// Checks what keeps passwords and sessions where they belong: the test workers' environment has no
// password (sap-plugin/sign-in-broker.ts), the saved session is its owner's alone (session.ts),
// fillSecret gives the password to the field's own frame and to https only (secret.ts), the tests
// run only where systems.json allows (target.ts), and the certificate check is switched off only
// for a host that cannot have a proper certificate (self-signed.ts).
import { readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import {
	test,
	expect,
	clearSession,
	fillSecret,
	removeSession,
	saveSession,
	signingIn,
	signInSystems
} from '../../sap-plugin';
import { acceptsSelfSigned, selfSignedHostProblem } from '../../sap-plugin/self-signed';
import { ownsSession, sessionFile } from '../../sap-plugin/session';
import {
	forgetBroker,
	isHeld,
	signInPassword,
	startBroker,
	withoutPasswords
} from '../../sap-plugin/sign-in-broker';
import {
	apiTarget,
	targetProblem,
	targetWarning,
	withClient,
	withLanguage
} from '../../sap-plugin/target';
import { requireEnv } from '../../helpers/env';
import { signInAccounts } from '../../sap-plugin/systems-schema';

const html = (body: string) => ({ contentType: 'text/html', body: `<!doctype html>${body}` });
const PASSWORD_FIELD = '<input id="password" type="password" />';

const mode = (path: string) => statSync(path).mode & 0o777;

const one = { env: { password: 'ONE_PASS' } };
const two = { env: { password: 'TWO_PASS' } };

test('this worker has no password of a system or a test user and no way to ask for one', () => {
	for (const account of signInAccounts(signInSystems()))
		expect(process.env[account.env.password], account.env.password).toBeUndefined();
	expect(process.env.SAP_SIGNIN_BROKER).toBeUndefined();
});

test('the run holds the passwords: out of the environment, and back when it ends', async () => {
	const env: NodeJS.ProcessEnv = { ONE_PASS: 'pw "1"', TWO_PASS: '', OTHER: 'stays' };
	const stop = await startBroker([one, two], env);
	try {
		expect(env.ONE_PASS).toBeUndefined();
		expect(env.OTHER).toBe('stays');
		// Whether it is set can still be told, so tests are skipped as before without it.
		expect(isHeld('ONE_PASS', env)).toBe(true);
		expect(isHeld('TWO_PASS', env)).toBe(false);
		// The sign-in gets it; a setting without a value has none.
		expect(await signInPassword(one, env)).toBe('pw "1"');
		expect(await signInPassword(two, env)).toBeUndefined();
		// Not without the run's token, and no other name.
		const [port, runToken] = env.SAP_SIGNIN_BROKER!.split(':');
		const ask = (name: string, token: string) =>
			fetch(`http://127.0.0.1:${port}/${name}`, { headers: { authorization: `Bearer ${token}` } });
		expect((await ask('ONE_PASS', 'guess')).status).toBe(404);
		expect((await ask('OTHER', runToken ?? '')).status).toBe(404);
		// A path that cannot be decoded is an unknown name, with or without the token: an error in
		// the handler would end the process that runs the tests.
		expect((await ask('%', 'guess')).status).toBe(404);
		expect((await ask('%E0%A4%A', runToken ?? '')).status).toBe(404);
		expect(await signInPassword(one, env)).toBe('pw "1"');

		// A worker loads the environment file again: what it brings back is taken out again.
		const worker: NodeJS.ProcessEnv = { ...env, TEST_WORKER_INDEX: '0', ONE_PASS: 'from the file' };
		withoutPasswords([one, two], worker);
		expect(worker.ONE_PASS).toBeUndefined();
		// A worker that runs tests cannot ask either.
		forgetBroker([one, two], worker);
		expect(worker.SAP_SIGNIN_BROKER).toBeUndefined();
		expect(await signInPassword(one, worker)).toBeUndefined();
	} finally {
		await stop();
	}
	expect(env.ONE_PASS).toBe('pw "1"');
	expect(env.SAP_SIGNIN_BROKER).toBeUndefined();
});

test('without the global setup nothing changes: the sign-in reads the environment', async () => {
	const env: NodeJS.ProcessEnv = { TEST_WORKER_INDEX: '0', ONE_PASS: 'pw' };
	withoutPasswords([one], env);
	forgetBroker([one], env);
	expect(env.ONE_PASS).toBe('pw');
	expect(await signInPassword(one, env)).toBe('pw');
});

test('requireEnv: a password the run holds counts as set', () => {
	process.env.SAP_SIGNIN_HELD = 'HELD_PASS';
	try {
		// Would skip this test if it did not.
		requireEnv('HELD_PASS');
	} finally {
		delete process.env.SAP_SIGNIN_HELD;
	}
});

test('the saved session is readable by its owner only, and gone after the sign-out', async ({
	page
}) => {
	test.skip(process.platform === 'win32', 'Windows has no file modes.');
	const id = 'plugin-test';
	const file = sessionFile(id);
	try {
		clearSession(id);
		expect(mode(file)).toBe(0o600);
		expect(mode(dirname(file))).toBe(0o700);
		await page.context().addCookies([{ name: 'S', value: 'ok', url: 'https://sap.test' }]);
		await saveSession(page, id);
		expect(mode(file)).toBe(0o600);
		expect(readFileSync(file, 'utf8')).toContain('"name":"S"');
	} finally {
		removeSession(id);
	}
	expect(() => statSync(file)).toThrow();
});

test("fillSecret: only the field's own frame gets the password", async ({ page }) => {
	await page.route('https://sap.test/**', (route) =>
		route.fulfill(html(`${PASSWORD_FIELD}<iframe src="https://widget.test/"></iframe>`))
	);
	await page.route('https://widget.test/**', (route) => route.fulfill(html('<p>widget</p>')));
	await page.goto('https://sap.test/login');
	const widget = page.frames().find((frame) => frame.url().startsWith('https://widget.test'))!;
	// The widget asks first, through the same function fillSecret puts into every frame.
	const expose = page.exposeBinding.bind(page);
	let widgetGot: unknown;
	page.exposeBinding = async (name, callback) => {
		try {
			widgetGot = await callback({ context: page.context(), page, frame: widget });
		} catch (error) {
			widgetGot = error;
		}
		return expose(name, callback);
	};
	await expect(fillSecret(page.locator('#password'), 'pw-123')).rejects.toThrow(
		/another frame of the login page asked for the password/
	);
	expect(String(widgetGot)).toContain('not for this frame');
	expect(String(widgetGot)).not.toContain('pw-123');
});

test('fillSecret: refuses a frame without an address of its own inside an http page', async ({
	page
}) => {
	await page.route('http://sap.test/**', (route) =>
		route.fulfill(html(`<iframe srcdoc='${PASSWORD_FIELD}'></iframe>`))
	);
	await page.goto('http://sap.test/login');
	const field = page.frameLocator('iframe').locator('#password');
	await expect(fillSecret(field, 'pw-123')).rejects.toThrow(
		'fillSecret: http://sap.test is not https://'
	);
	await expect(field).toHaveValue('');
});

test('fillSecret: refuses a form that sends the password over http to another computer', async ({
	page
}) => {
	await page.route('https://sap.test/**', (route) =>
		// A field named "action" must not hide where the form sends to.
		route.fulfill(
			html(
				`<form method="post" action="http://collect.test/login">${PASSWORD_FIELD}<input name="action" /></form>`
			)
		)
	);
	await page.goto('https://sap.test/login');
	await expect(fillSecret(page.locator('#password'), 'pw-123')).rejects.toThrow(
		'fillSecret: http://collect.test is not https://'
	);
	await expect(page.locator('#password')).toHaveValue('');
});

test('signingIn: a failed sign-in leaves no password in a frame either', async ({ page }) => {
	await page.route('https://sap.test/**', (route) =>
		route.fulfill(html(`<iframe srcdoc='${PASSWORD_FIELD}'></iframe>`))
	);
	await page.goto('https://sap.test/login');
	const field = page.frameLocator('iframe').locator('#password');
	await expect(
		signingIn(page, async () => {
			await fillSecret(field, 'pw-123');
			await expect(field).toHaveValue('pw-123');
			throw new Error('login page did not go away');
		})
	).rejects.toThrow('login page did not go away');
	await expect(field).toHaveValue('');
});

const names = { url: 'S4_URL', user: 'S4_USER', password: 'S4_PASS' };
test('the sign-out leaves a session alone that another test run has saved since', async ({
	page
}) => {
	const id = 'plugin-test-owner';
	const mine: NodeJS.ProcessEnv = { SAP_SIGNIN_RUN: 'run-a' };
	const other: NodeJS.ProcessEnv = { SAP_SIGNIN_RUN: 'run-b' };
	try {
		// Nothing saved, or a session from before runs were noted: as before, it is ended.
		removeSession(id);
		expect(ownsSession(id, mine)).toBe(true);
		await saveSession(page, id, mine);
		expect(ownsSession(id, mine)).toBe(true);
		// The other run's sign-in starts by emptying the file: from then on it is that run's.
		clearSession(id, other);
		expect(ownsSession(id, mine)).toBe(false);
		await saveSession(page, id, other);
		expect(ownsSession(id, mine)).toBe(false);
		expect(ownsSession(id, other)).toBe(true);
		// Without the global setup no run has a name, and every process counts as the one.
		await saveSession(page, id, {});
		expect(ownsSession(id, {})).toBe(true);
		expect(mode(`${sessionFile(id)}.run`)).toBe(0o600);
	} finally {
		removeSession(id);
	}
	expect(() => statSync(`${sessionFile(id)}.run`)).toThrow();
});

const targeted = {
	id: 's4',
	env: names,
	target: { hosts: ['s4-test.example.com'], client: '100', role: 'test' as const }
};
const open = { id: 's4', env: names };

test('target: the sign-in goes on only at a host and client systems.json allows', () => {
	expect(targetProblem(targeted, 'https://s4-test.example.com/fiori')).toBeUndefined();
	expect(
		targetProblem(targeted, 'https://S4-Test.Example.com/fiori?sap-client=100')
	).toBeUndefined();
	expect(targetProblem(targeted, 'https://s4-prod.example.com/fiori')).toMatch(
		/S4_URL points at s4-prod\.example\.com, which is not a host systems\.json allows for "s4"/
	);
	// A look-alike is another host.
	expect(targetProblem(targeted, 'https://s4-test.example.com.evil.test/')).toMatch(/not a host/);
	expect(targetProblem(targeted, 'https://s4-test.example.com@evil.test/')).toMatch(/not a host/);
	expect(targetProblem(targeted, 'https://s4-test.example.com/?sap-client=200')).toMatch(
		/names client 200, but systems\.json allows only client 100/
	);
	expect(targetProblem(targeted, 'not an address')).toMatch(/S4_URL is not an address/);
	// A stand-in on this computer is never a productive system.
	expect(targetProblem(targeted, 'http://localhost:4010/')).toBeUndefined();
	// Without a target nothing is checked, and the person is told.
	expect(targetProblem(open, 'https://anything.example.com/')).toBeUndefined();
	expect(targetWarning(open, 'https://anything.example.com/')).toMatch(
		/"s4" has no "target".*"hosts": \["anything\.example\.com"\]/
	);
	expect(targetWarning(targeted, 'https://s4-test.example.com/')).toBeUndefined();
	expect(targetWarning(open, 'http://127.0.0.1:4010/')).toBeUndefined();
});

test('target: an address on the system gets its client', () => {
	expect(withClient('https://s4-test.example.com/fiori#Shell-home', targeted)).toBe(
		'https://s4-test.example.com/fiori?sap-client=100#Shell-home'
	);
	expect(withClient('https://other.example.com/x', targeted)).toBe('https://other.example.com/x');
	expect(withClient('https://s4-test.example.com/fiori', open)).toBe(
		'https://s4-test.example.com/fiori'
	);
	// An address without a host is read against the system's own, and gets the client as well.
	const home = 'https://s4-test.example.com/sap/bc/ui2/flp?sap-language=EN';
	expect(withClient('/sap/bc/gui/sap/its/webgui?~transaction=VA01', targeted, home)).toBe(
		'https://s4-test.example.com/sap/bc/gui/sap/its/webgui?%7Etransaction=VA01&sap-client=100'
	);
	expect(withClient('#Shell-home', targeted, home)).toBe(
		'https://s4-test.example.com/sap/bc/ui2/flp?sap-language=EN&sap-client=100#Shell-home'
	);
	// Not on a host of the target (a stand-in on this computer), or nothing to read it against.
	expect(withClient('/start', targeted, 'http://localhost:4010/')).toBe('/start');
	expect(withClient('/start', targeted)).toBe('/start');
	expect(withClient('/start', open, home)).toBe('/start');
});

test("target: an address on the system's host gets the user's logon language", () => {
	const home = 'https://s4-test.example.com/sap/bc/ui2/flp?sap-client=100';
	expect(withLanguage('https://s4-test.example.com/fiori#Shell-home', 'DE', home)).toBe(
		'https://s4-test.example.com/fiori?sap-language=DE#Shell-home'
	);
	// An address without a host is read against the system's own, and keeps what that has.
	expect(withLanguage('#Shell-home', 'DE', home)).toBe(
		'https://s4-test.example.com/sap/bc/ui2/flp?sap-client=100&sap-language=DE#Shell-home'
	);
	// One language only: the user's replaces another in the address.
	expect(withLanguage('/x?sap-language=EN', 'DE', home)).toBe(
		'https://s4-test.example.com/x?sap-language=DE'
	);
	// Not on the system's host (an identity service), without a language, or nothing to read it
	// against: as it is.
	expect(withLanguage('https://accounts.example.com/login', 'DE', home)).toBe(
		'https://accounts.example.com/login'
	);
	expect(withLanguage('/x', undefined, home)).toBe('/x');
	expect(withLanguage('/x', 'DE', undefined)).toBe('/x');
});

test('target: the API tests call the same system and client as the UI tests', () => {
	const systems = [targeted, { id: 'ariba', env: names }];
	expect(apiTarget(systems, 'https://s4-test.example.com', '100')).toEqual({ client: '100' });
	// The client of the one target is used when SAP_CLIENT is not set.
	expect(apiTarget(systems, 'https://s4-test.example.com', undefined)).toEqual({ client: '100' });
	expect(apiTarget(systems, 'https://s4-test.example.com', '200').problem).toMatch(
		/SAP_CLIENT is 200, but systems\.json allows only client 100/
	);
	expect(apiTarget(systems, 'https://s4-prod.example.com', '100').problem).toMatch(
		/SAP_API_URL points at s4-prod\.example\.com, which is not a host systems\.json allows/
	);
	// The local mock.
	expect(apiTarget(systems, 'http://127.0.0.1:4010', undefined)).toEqual({ client: undefined });
	// No system names a target: as before, with a warning.
	const result = apiTarget([open], 'https://s4-test.example.com', '100');
	expect(result.problem).toBeUndefined();
	expect(result.client).toBe('100');
	expect(result.warning).toMatch(/no system has a "target"/);
});

test('self-signed: only for an IP address or a name inside a network, over https', () => {
	for (const host of ['203.0.113.10', '10.0.0.5', '[fd00::1]', 's4h-trial', 'S4H.Corp.Internal'])
		expect(selfSignedHostProblem(host), host).toBeUndefined();
	for (const host of ['s4h.example.com', 'my-tenant.s4hana.cloud.sap'])
		expect(selfSignedHostProblem(host), host).toMatch(/public name/);
	expect(acceptsSelfSigned('https://203.0.113.10:44301/fiori', '203.0.113.10')).toBe(true);
	expect(acceptsSelfSigned('http://203.0.113.10/fiori', '203.0.113.10')).toBe(false);
	expect(acceptsSelfSigned('https://203.0.113.11/fiori', '203.0.113.10')).toBe(false);
	// A value from the environment file has passed no check of the Settings page.
	expect(acceptsSelfSigned('https://s4h.example.com/fiori', 's4h.example.com')).toBe(false);
	expect(acceptsSelfSigned('https://203.0.113.10/fiori', undefined)).toBe(false);
});
