// Signs in to a system of systems.json with the method it names. Runs in setup/sign-in.setup.ts,
// which has no trace (see session.ts); the tests start with the session it saves.
import { expect, type Locator, type Page } from '@playwright/test';
import { sapLogin, sapLoginPage } from './login';
import { fillSecret, typeQuietly } from './secret';
import type { SignInSystem } from './systems';
import { targetProblem, withClient, withLanguage } from './target';

type Form = { user: Locator; password: Locator; submit: Locator };

/** The settings with the user name and password to sign in with: the system's own, or a test user's. */
export type Account = { user: string; password: string };

/**
 * SAP Cloud Identity Services. Found by the fields' names, which stay the same in every language
 * and with a tenant's own texts.
 */
const iasForm = (page: Page): Form => ({
	user: page.locator('input[name="j_username"]'),
	password: page.locator('input[name="j_password"]'),
	submit: page
		.locator('#logOnFormSubmit')
		.or(page.locator('button[type="submit"]'))
		.filter({ visible: true })
		.first()
});

const labelledForm = (
	page: Page,
	labels: { user: string; password: string; submit: string }
): Form => ({
	user: page.getByLabel(labels.user, { exact: true }),
	password: page.getByLabel(labels.password, { exact: true }),
	submit: page.getByRole('button', { name: labels.submit, exact: true })
});

/**
 * With `loginHosts` in systems.json: the login page must be on the system's own host or on one of
 * them, over https. A system's address that sends the browser to another page with a user and a
 * password field then gets neither.
 */
async function checkLoginHost(field: Locator, system: SignInSystem, home: string) {
	const { loginHosts } = system.signIn;
	if (!loginHosts) return;
	const actual = new URL(await field.evaluate((element) => element.ownerDocument.location.href));
	if (actual.origin === new URL(home).origin) return;
	if (actual.protocol === 'https:' && loginHosts.includes(actual.hostname.toLowerCase())) return;
	throw new Error(
		`The login page of ${system.title} is at ${actual.origin}, which is neither ${system.env.url} nor one of its "loginHosts" in systems.json (${loginHosts.join(', ')}). Nothing was typed there.`
	);
}

async function fillForm(
	page: Page,
	form: Form,
	system: SignInSystem,
	home: string,
	user: string,
	password: string,
	account: Account
) {
	await expect(
		form.user,
		`No login page of ${system.title} found at ${system.env.url}`
	).toBeVisible({
		timeout: 30_000
	});
	const loginOrigin = new URL(page.url()).origin;
	await checkLoginHost(form.user, system, home);
	// Not with `fill`, which would write the user name into the step's title in the report.
	await typeQuietly(form.user, user);
	// A page that asks for the user first shows the password field only after the button.
	if (!(await form.password.isVisible())) {
		await form.submit.click();
		await expect(
			form.password,
			`No password field after the user name: check ${account.user}`
		).toBeVisible();
	}
	// Again: the step after the user name can be another page.
	await checkLoginHost(form.password, system, home);
	await fillSecret(form.password, password);
	await form.submit.click();
	await expect(
		form.password,
		`Still on the login page: check ${account.user} and ${account.password}`
	).toBeHidden();
	// Signed in at an identity service (another host than the system): wait until it has sent the
	// browser back, so the system's own session is in the saved state.
	if (loginOrigin !== new URL(home).origin)
		await page.waitForURL((url) => url.origin !== loginOrigin);
	await page.waitForLoadState();
}

/**
 * Signs in with the address from the system's environment variables and the user of `account`:
 * the system's own unless a test user's is given. The password is the one the caller got for the
 * sign-in (sign-in-broker.ts), or else the account's variable.
 */
export async function signIn(
	page: Page,
	system: SignInSystem,
	given?: string,
	account: Account = system.env,
	/** The logon language of a test user that has one (systems.json, a user's "language"). */
	language?: string
) {
	const { env, signIn: how } = system;
	// The account's own variable, never another's: a test user's name with the system's password
	// would be a sign-in as someone else, or a lock of that user.
	const password = given ?? process.env[account.password];
	const address = process.env[env.url]!;
	const user = process.env[account.user]!;
	// Before anything is opened or typed: the address must be one this system's tests may run on.
	const problem = targetProblem(system, address);
	if (problem) throw new Error(problem);
	// oxlint-disable-next-line secure-coding/no-sensitive-data-exposure -- the name of the setting, not its value
	if (!password) throw new Error(`${account.password} is not set.`);
	const url = withLanguage(withClient(address, system), language, address);
	if (how.method === 'sapLogin') {
		await sapLogin(page, user, password, url, { loginHosts: how.loginHosts });
		await expect(
			sapLoginPage(page),
			`Still on the login page: check ${account.user} and ${account.password}`
		).toBeHidden();
		return;
	}
	await page.goto(url);
	await fillForm(
		page,
		how.method === 'ias' ? iasForm(page) : labelledForm(page, how),
		system,
		url,
		user,
		password,
		account
	);
}

/** Where an SAP system ends the session of the browser that opens it. */
const LOGOFF = '/sap/public/bc/icf/logoff';
const LOGOFF_TIMEOUT = 15_000;

/**
 * Ends the session the tests ran with, for a system that signs in with the SAP login: its cookies,
 * which a trace of a failed test holds, are then worth nothing. Returns false for the other
 * methods, whose applications have no address in common for it.
 */
export async function signOut(page: Page, system: SignInSystem): Promise<boolean> {
	if (system.signIn.method !== 'sapLogin') return false;
	const address = process.env[system.env.url];
	if (!address || !URL.canParse(address)) return false;
	if ((await page.context().cookies()).length === 0) return false;
	// Only the request has to arrive: a logoff page that never finishes loading, or a system that
	// no longer answers, must not hold the run until the test's own time limit.
	await page.goto(withClient(new URL(LOGOFF, address).href, system), {
		timeout: LOGOFF_TIMEOUT,
		waitUntil: 'commit'
	});
	return true;
}
