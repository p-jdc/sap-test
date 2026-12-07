// The login flow of page.SAPLogin, after the Playwright-SAP fork's client code (client/page.ts,
// Apache-2.0, Copyright Arpit Sureka). In a file of its own so that the recorder (record.mjs) can
// log in the same way without loading the selector engines.
import { expect } from '@playwright/test';
import type { Locator, Page, Response } from '@playwright/test';
import { fillSecret, typeQuietly } from './secret';

const netweaverUserField = (page: Page) => page.getByRole('textbox', { name: 'User Required' });
const fioriUserField = (page: Page) => page.getByRole('textbox', { name: 'User', exact: true });

/** The user field of a Fiori launchpad or NetWeaver login page: visible while signed out. */
export function sapLoginPage(page: Page): Locator {
	return netweaverUserField(page).or(fioriUserField(page)).first();
}

/** What the caller knows about where and whether a password may be typed. */
export type LoginRules = {
	/** Why no password may be typed in this browser context, if so. A saved session is still used. */
	refuse?: string;
	/** The origin of the system, for a call without `url`. */
	origin?: string;
	/** Hosts besides the system's own where its login page may be (systems.json, `loginHosts`). */
	loginHosts?: readonly string[];
};

/**
 * The login page must be where the caller meant to sign in: on the origin of the address that was
 * opened, or on one of the named login hosts over https. An address that sends the browser on to
 * another host gets no password.
 */
async function checkLoginOrigin(field: Locator, expected: string | undefined, rules: LoginRules) {
	if (!expected) return;
	const actual = new URL(await field.evaluate((element) => element.ownerDocument.location.href));
	if (actual.origin === expected) return;
	if (actual.protocol === 'https:' && rules.loginHosts?.includes(actual.hostname.toLowerCase()))
		return;
	throw new Error(
		`SAPLogin: the login page is at ${actual.origin}, not at ${expected}, the address that was opened. No password was typed. If the system signs in at an identity service, name its host in "loginHosts" of the system's signIn in systems.json.`
	);
}

export async function sapLogin(
	page: Page,
	username: string,
	password: string | undefined,
	url?: string,
	rules: LoginRules = {}
): Promise<Response | null> {
	// A test's browser context starts without cookies unless it was given a saved session.
	const fromSession = (await page.context().cookies()).length > 0;
	const response = url ? await page.goto(url) : null;
	const netweaverUser = netweaverUserField(page);
	const fioriUser = fioriUserField(page);
	const loginPage = sapLoginPage(page);
	if (fromSession) {
		// Typing the password here would put it into this test's trace.
		if (await loginPage.isVisible()) {
			throw new Error(
				'SAPLogin: the saved SAP session is no longer valid (a login page opened). Run the tests again: the sign-in setup saves a new one.'
			);
		}
		return response;
	}
	if (rules.refuse) throw new Error(rules.refuse);
	if (!password)
		throw new Error(
			'SAPLogin: no password. Tests start with the session the sign-in setup saved and get no password; this browser context has no session.'
		);
	await expect(loginPage, 'SAPLogin: no Fiori launchpad or NetWeaver login page found').toBeVisible(
		{
			timeout: 30_000
		}
	);
	await checkLoginOrigin(
		loginPage,
		url && URL.canParse(url) ? new URL(url).origin : rules.origin,
		rules
	);

	// The user name without `fill`, which would write it into the step's title in the report.
	if (await netweaverUser.isVisible()) {
		await typeQuietly(netweaverUser, username);
		await fillSecret(page.getByRole('textbox', { name: 'Password Required' }), password);
		await page.getByRole('button', { name: 'Log On Emphasized' }).click();
	} else {
		await typeQuietly(fioriUser, username);
		await fillSecret(page.getByRole('textbox', { name: 'Password', exact: true }), password);
		await page.getByRole('button', { name: 'Log On' }).click();
	}
	await page.waitForLoadState();
	return response;
}
