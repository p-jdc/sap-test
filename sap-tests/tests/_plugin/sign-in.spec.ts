// Checks the sign-in methods of systems.json (sap-plugin/sign-in.ts) and the checks on that file
// (sap-plugin/systems.ts), against stand-in login pages: an application at app.test and an
// identity service at ias.test that sends the browser back to it.
import {
	test,
	expect,
	signIn,
	signingIn,
	signOut,
	testFiles,
	type Page,
	type SignInMethod,
	type SignInSystem
} from '../../sap-plugin';
import { parseSystems } from '../../sap-plugin/systems';
import { sapLogin } from '../../sap-plugin/login';
import { loginHostsFor, systemOfFile } from '../../sap-plugin/systems-schema';

const APP = 'https://app.test';
const IAS = 'https://ias.test';
const PASSWORD = 'pw "1"';

const env = { url: 'STANDIN_URL', user: 'STANDIN_USER', password: 'STANDIN_PASS' };
const system = (method: SignInMethod): SignInSystem => ({
	id: 'standin',
	title: 'Stand-in',
	signIn: method,
	env,
	tests: ['standin']
});

test.beforeEach(() => {
	process.env[env.url] = `${APP}/start`;
	process.env[env.user] = 'tester';
	process.env[env.password] = PASSWORD;
});
test.afterEach(() => {
	for (const name of Object.values(env)) delete process.env[name];
});

const html = (body: string) => ({ contentType: 'text/html', body: `<!doctype html>${body}` });
// Sends the browser on by script, as an identity service's SAML response does: Chromium does not
// route the target of a faked 302 back through page.route.
const redirect = (location: string, cookie?: string) => ({
	...html(`<script>location.replace(${JSON.stringify(location)})</script>`),
	headers: cookie ? { 'set-cookie': cookie } : {}
});

// SAP Cloud Identity Services, with the field names IAS uses. `userFirst` asks for the password on
// a second step, after the button.
const iasPage = (userFirst: boolean) =>
	html(`<form method="post" action="${IAS}/login"
	onsubmit="const pw = document.getElementById('pw'); if (pw.hidden) { event.preventDefault(); pw.hidden = false; }">
<label>E-Mail or User Name <input name="j_username" /></label>
<label ${userFirst ? 'hidden' : ''} id="pw">Password <input name="j_password" type="password" /></label>
<button id="logOnFormSubmit" type="submit">Continue</button>
</form>`);

const FORM_PAGE = html(`<form method="post" action="${APP}/login">
<label>User Name <input name="u" /></label><label>Password <input name="p" type="password" /></label>
<button>Login</button></form>`);

/** Routes both hosts. Sign-ins with the right password end on app.test/home with a session cookie. */
async function standIns(page: Page, login: 'ias' | 'ias-user-first' | 'form') {
	await page.route(`${APP}/**`, async (route) => {
		const url = new URL(route.request().url());
		if (url.pathname === '/start') {
			const signedIn = (await route.request().allHeaders()).cookie?.includes('APP_SESSION=ok');
			if (signedIn) return route.fulfill(html('<h1>Home</h1>'));
			return route.fulfill(login === 'form' ? FORM_PAGE : redirect(`${IAS}/saml2/idp/sso`));
		}
		if (url.pathname === '/login' || url.pathname === '/acs') {
			const body = new URLSearchParams(route.request().postData() ?? url.search);
			const ok = body.get('p') === PASSWORD || body.get('token') === 'ok';
			return route.fulfill(ok ? redirect(`${APP}/home`, 'APP_SESSION=ok; Path=/') : FORM_PAGE);
		}
		return route.fulfill(html('<h1>Home</h1>'));
	});
	await page.route(`${IAS}/**`, async (route) => {
		const request = route.request();
		if (request.method() !== 'POST') return route.fulfill(iasPage(login === 'ias-user-first'));
		const ok = new URLSearchParams(request.postData() ?? '').get('j_password') === PASSWORD;
		// oxlint-disable-next-line browser-security/no-credentials-in-query-params -- a stand-in for the redirect of a login page; "ok" is no credential
		return route.fulfill(ok ? redirect(`${APP}/acs?token=ok`) : iasPage(false));
	});
}

async function expectSignedIn(page: Page) {
	expect(new URL(page.url()).origin).toBe(APP);
	await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
	const cookies = await page.context().cookies(APP);
	expect(cookies.map((c) => c.name)).toContain('APP_SESSION');
}

test('signIn ias: signs in at the identity service and waits until it sends you back', async ({
	page
}) => {
	await standIns(page, 'ias');
	await signIn(page, system({ method: 'ias' }));
	await expectSignedIn(page);
});

test('signIn ias: a login page that asks for the user first', async ({ page }) => {
	await standIns(page, 'ias-user-first');
	await signIn(page, system({ method: 'ias' }));
	await expectSignedIn(page);
});

test('signIn form: finds the fields by their labels', async ({ page }) => {
	await standIns(page, 'form');
	await signIn(
		page,
		system({ method: 'form', user: 'User Name', password: 'Password', submit: 'Login' })
	);
	await expectSignedIn(page);
});

test('signIn: a wrong password names the variables to check and leaves no password', async ({
	page
}) => {
	process.env[env.password] = 'wrong';
	await standIns(page, 'ias');
	await expect(signingIn(page, () => signIn(page, system({ method: 'ias' })))).rejects.toThrow(
		'Still on the login page: check STANDIN_USER and STANDIN_PASS'
	);
	await expect(page.locator('input[name="j_password"]')).toHaveValue('');
});

test("signIn as a test user: types that user's name and names its settings", async ({ page }) => {
	const account = { user: 'STANDIN_SALES_USER', password: 'STANDIN_SALES_PASS' };
	process.env[account.user] = 'sales-tester';
	let typedUser: string | null = null;
	try {
		await standIns(page, 'ias');
		page.on('request', (request) => {
			if (request.method() === 'POST' && request.url().startsWith(IAS))
				typedUser = new URLSearchParams(request.postData() ?? '').get('j_username');
		});
		await signIn(page, system({ method: 'ias' }), PASSWORD, account);
		await expectSignedIn(page);
		expect(typedUser).toBe('sales-tester');

		await page.context().clearCookies();
		await expect(
			signingIn(page, () => signIn(page, system({ method: 'ias' }), 'wrong', account))
		).rejects.toThrow('Still on the login page: check STANDIN_SALES_USER and STANDIN_SALES_PASS');
		await expect(signIn(page, system({ method: 'ias' }), undefined, account)).rejects.toThrow(
			'STANDIN_SALES_PASS is not set.'
		);
	} finally {
		delete process.env[account.user];
	}
});

const table = (systems: unknown[]) => JSON.stringify({ systems });
const row = (extra: Record<string, unknown> = {}) => ({
	id: 'sap',
	title: 'SAP',
	signIn: { method: 'sapLogin' },
	env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
	tests: ['fiori'],
	...extra
});

test('systems.json: refuses rows that would not sign in or would run a test twice', () => {
	const bad: [unknown[], RegExp][] = [
		[[row({ signIn: { method: 'sso' } })], /method must be "sapLogin", "ias" or "form"/],
		[[row({ signIn: { method: 'form', user: 'User' } })], /needs "user", "password" and "submit"/],
		[
			[row({ env: { url: 'SAP_HOST', user: 'X_USER', password: 'X_PASS' } })],
			/env\.url must be a name that ends with _URL/
		],
		// A name of another shape could be any variable of the run, typed into a login page.
		[
			[row({ env: { url: 'SAP_URL', user: 'AWS_SECRET_ACCESS_KEY', password: 'X_PASS' } })],
			/env\.user must be a name that ends with _USER or _USERNAME/
		],
		[
			[row({ env: { url: 'SAP_URL', user: 'X_USER', password: 'X_TOKEN' } })],
			/env\.password must be a name that ends with _PASS or _PASSWORD/
		],
		[
			[row({ env: { url: 'GIT_PROXY_URL', user: 'X_USER', password: 'X_PASS' } })],
			/"GIT_PROXY_URL" is a variable other programs read/
		],
		[
			[row({ env: { url: 'SAP_URL', user: 'X_USER', password: 'LD_PASS' } })],
			/"LD_PASS" is a variable other programs read/
		],
		// A typo would change which tests start signed in without a word.
		[[row({ exlude: ['fiori/demokit'] })], /unknown key "exlude"/],
		[[row({ signIn: { method: 'sapLogin', user: 'User' } })], /signIn: unknown key "user"/],
		[
			[row({ env: { url: 'SAP_URL', user: 'X_USER', password: 'X_PASS', client: 'X' } })],
			/env: unknown key "client"/
		],
		// "@" starts a tag in a test title: another system's tag would run this sign-in there.
		[[row({ title: 'SAP @sign-in-ariba ' })], /title must not contain "@"/],
		[[row({ id: 'sap-sign-in' })], /not ending with -sign-in or -sign-out/],
		[
			[row({ target: { hosts: ['s4.example.com'], role: 'production' } })],
			/never run on a productive system/
		],
		[[row({ target: { hosts: [], role: 'test' } })], /target\.hosts must be a list of host names/],
		[
			[row({ target: { hosts: ['https://s4.example.com'], role: 'test' } })],
			/target\.hosts must be a list of host names/
		],
		[
			[row({ target: { hosts: ['s4.example.com'], client: '1', role: 'test' } })],
			/three digits of the client/
		],
		[
			[row({ target: { hosts: ['s4.example.com'], role: 'test', system: 'S4H' } })],
			/target: unknown key "system"/
		],
		[
			[row({ signIn: { method: 'ias', loginHosts: ['accounts.example.com/login'] } })],
			/loginHosts must be a list of host names/
		],
		[[row({ id: 'chromium' })], /not "chromium"/],
		[[row({ tests: ['../x'] })], /list of folders under tests/],
		[[row({ exclude: ['webgui/x'] })], /not inside one of its tests folders/],
		[[row(), row({ id: 'sap' })], /used twice/],
		// One variable for two systems would type one system's password into the other.
		[
			[
				row(),
				row({
					id: 'ariba',
					tests: ['ariba'],
					env: { url: 'ARIBA_URL', user: 'ARIBA_USER', password: 'SAP_PASSWORD' }
				})
			],
			/the setting SAP_PASSWORD is used twice/
		],
		[
			[row({ env: { url: 'SAP_API_URL', user: 'X_USER', password: 'X_PASS' } })],
			/SAP_API_URL is used twice/
		],
		[
			[row({ env: { url: 'SAP_URL', user: 'NODE_OPTIONS', password: 'X_PASS' } })],
			/"NODE_OPTIONS" is a variable other programs read/
		],
		[[row(), row({ id: 'other', tests: ['fiori/x'] })], /both claim tests\/fiori\/x/],
		[[row({ testData: 'example' })], /testData must be the name/],
		[[row({ testData: '/repo/sap-tests/test-data/example.json' })], /not called example\.json/],
		[[row({ testData: 'C:\\data\\Example.json' })], /not called example\.json/],
		[[row({ testData: 'QAS 100' })], /testData must be the name/],
		[[row({ testData: '../qas.json' })], /testData must be the name/],
		[[row({ testData: 7 })], /testData must be the name/]
	];
	for (const [systems, message] of bad) expect(() => parseSystems(table(systems))).toThrow(message);
	expect(parseSystems(table([row()]))).toEqual([row()]);
	const full = row({
		signIn: { method: 'ias', loginHosts: ['Accounts.Example.com'] },
		target: { hosts: ['S4-Test.example.com', '203.0.113.10'], client: '100', role: 'test' },
		testData: 'C:\\data\\qas-100.json'
	});
	expect(parseSystems(table([full]))).toEqual([
		{
			...full,
			signIn: { method: 'ias', loginHosts: ['accounts.example.com'] },
			target: { hosts: ['s4-test.example.com', '203.0.113.10'], client: '100', role: 'test' }
		}
	]);
});

test("signIn: an address that is not on the system's target hosts gets nothing typed", async ({
	page
}) => {
	await standIns(page, 'form');
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));
	const how: SignInMethod = {
		method: 'form',
		user: 'User Name',
		password: 'Password',
		submit: 'Login'
	};
	await expect(
		signIn(page, { ...system(how), target: { hosts: ['s4-test.example.com'], role: 'test' } })
	).rejects.toThrow(
		/STANDIN_URL points at app\.test, which is not a host systems\.json allows for "standin"/
	);
	expect(requests).toEqual([]);
	// On an allowed host it signs in, in the target's client.
	await signIn(page, {
		...system(how),
		target: { hosts: ['app.test'], client: '100', role: 'test' }
	});
	await expectSignedIn(page);
	expect(requests[0]).toBe(`${APP}/start?sap-client=100`);
});

test('signIn: with loginHosts, a login page on another host gets nothing typed', async ({
	page
}) => {
	await standIns(page, 'ias');
	await expect(
		signIn(page, system({ method: 'ias', loginHosts: ['accounts.example.com'] }))
	).rejects.toThrow(
		/login page of Stand-in is at https:\/\/ias\.test, which is neither STANDIN_URL nor one of its "loginHosts"/
	);
	await expect(page.locator('input[name="j_username"]')).toHaveValue('');
	await expect(page.locator('input[name="j_password"]')).toHaveValue('');
	await signIn(page, system({ method: 'ias', loginHosts: ['ias.test'] }));
	await expectSignedIn(page);
});

// The NetWeaver login page as the SAP login finds it.
// oxlint-disable-next-line browser-security/no-credentials-in-query-params -- a stand-in for the redirect of a login page; "ok" is no credential
const SIGNED_IN = `${APP}/acs?token=ok`;
const SAP_LOGIN_PAGE = html(`<label>User <span>Required</span> <input id="user" /></label>
<label>Password <span>Required</span> <input id="password" type="password" /></label>
<button onclick="location.href = '${SIGNED_IN}'">Log On <span>Emphasized</span></button>`);

test("signIn sapLogin: the password goes to the system's own host or a named login host only", async ({
	page
}) => {
	// The system's address sends the browser to a login page on another host.
	await standIns(page, 'ias');
	await page.route(`${IAS}/**`, (route) => route.fulfill(SAP_LOGIN_PAGE));
	await expect(signIn(page, system({ method: 'sapLogin' }))).rejects.toThrow(
		/the login page is at https:\/\/ias\.test, not at https:\/\/app\.test/
	);
	await expect(page.locator('#user')).toHaveValue('');
	await expect(page.locator('#password')).toHaveValue('');
	await signIn(page, system({ method: 'sapLogin', loginHosts: ['ias.test'] }));
	await expectSignedIn(page);
});

test('signIn sapLogin as a user with a language: the login page is opened in it', async ({
	page
}) => {
	await standIns(page, 'ias');
	await page.route(`${IAS}/**`, (route) => route.fulfill(SAP_LOGIN_PAGE));
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));
	await signIn(page, system({ method: 'sapLogin', loginHosts: ['ias.test'] }), PASSWORD, env, 'DE');
	await expectSignedIn(page);
	expect(requests[0]).toBe(`${APP}/start?sap-language=DE`);
});

test('the recorder signs in on a login host its system names', async ({ page }) => {
	// record.mjs knows its system by the names of its settings (--env) and signs in with sapLogin.
	const systems = [
		system({ method: 'sapLogin', loginHosts: ['ias.test'] }),
		{ ...system({ method: 'sapLogin' }), env: { url: 'B_URL', user: 'B_USER', password: 'B_PASS' } }
	];
	expect(loginHostsFor(systems, { user: 'B_USER', password: 'B_PASS' })).toBeUndefined();
	expect(loginHostsFor(systems, { user: 'STANDIN_USER', password: 'B_PASS' })).toBeUndefined();
	const loginHosts = loginHostsFor(systems, env);
	expect(loginHosts).toEqual(['ias.test']);

	await standIns(page, 'ias');
	await page.route(`${IAS}/**`, (route) => route.fulfill(SAP_LOGIN_PAGE));
	await sapLogin(page, 'tester', PASSWORD, `${APP}/start`, { loginHosts });
	await expectSignedIn(page);
});

test('signOut: ends the session of a system with the SAP login, in its client', async ({
	page
}) => {
	const opened: string[] = [];
	await page.route(`${APP}/**`, (route) => {
		opened.push(route.request().url());
		return route.fulfill(html('<h1>Logged off</h1>'));
	});
	const sap = {
		...system({ method: 'sapLogin' }),
		target: { hosts: ['app.test'], client: '100', role: 'test' as const }
	};
	// Without a session there is nothing to end.
	expect(await signOut(page, sap)).toBe(false);
	await page.context().addCookies([{ name: 'SAP_SESSIONID', value: 'ok', url: APP }]);
	expect(await signOut(page, sap)).toBe(true);
	expect(opened).toEqual([`${APP}/sap/public/bc/icf/logoff?sap-client=100`]);
	// Applications with a login page of their own have no address in common for it.
	expect(await signOut(page, system({ method: 'ias' }))).toBe(false);
});

test('systems.json: a system holds the tests of its folders, without the excluded ones', () => {
	const files = testFiles({
		...system({ method: 'sapLogin' }),
		tests: ['fiori', '_reference'],
		exclude: ['fiori/demokit']
	});
	for (const file of ['/r/tests/fiori/a.spec.ts', String.raw`C:\r\tests\_reference\b.spec.ts`])
		expect(file).toMatch(files);
	for (const file of [
		'/r/tests/fiori/demokit/a.spec.ts',
		'/r/tests/fiori-x/a.spec.ts',
		'/r/tests/webgui/a.spec.ts'
	])
		expect(file).not.toMatch(files);
});

test('systems.json: the test app assigns each file to the system whose projects run it', () => {
	const sap = {
		...system({ method: 'sapLogin' }),
		tests: ['fiori', '_reference'],
		exclude: ['fiori/demokit']
	};
	const other = { ...system({ method: 'ias' }), id: 'other', tests: ['other'] };
	for (const file of [
		'fiori/a.spec.ts',
		'_reference/b.spec.ts',
		'fiori/demokit/a.spec.ts',
		'fiori-x/a.spec.ts',
		'other/c.spec.ts',
		'_demo/d.spec.ts'
	]) {
		const project = [sap, other].find((s) => `/r/tests/${file}`.match(testFiles(s)));
		expect(systemOfFile(file, [sap, other])?.id, file).toBe(project?.id);
	}
});
