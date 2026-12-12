import { expect, test, type Browser, type Page } from '@playwright/test';
import { z } from 'zod';
import { choose } from './choose.js';

// Sign-in with passkeys, against the second preview server (playwright.config.ts): sign-in on,
// an empty data directory, a fixed setup token and a fixed recovery token. Chrome's virtual authenticator stands in for
// the passkey store of a computer (Touch ID, Windows Hello, a security key). It belongs to one
// page, so the admin keeps one page across these tests, which run in order.
// The port after the first server's (playwright.config.ts): 4181, or the one after E2E_PORT.
const APP = `http://localhost:${Number(process.env.E2E_PORT || 4180) + 1}`;
const SETUP = 'e2e-setup-token-0123456789abcdef';
const RECOVER = 'e2e-recovery-token-0123456789abcdef';

test.describe.configure({ mode: 'serial' });

/** A new browser window with its own passkey store, like another person's computer. */
async function person(browser: Browser): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true
		}
	});
	return page;
}

const button = (page: Page, text: string) => page.locator('ui5-button', { hasText: text });
const technical = (page: Page) => page.locator('ui5-switch[accessible-name="Technical details"]');
const signOutItem = (page: Page) =>
	page.locator('ui5-side-navigation-item[data-action="sign-out"]');

/**
 * A person whose session has ended is on the sign-in page after their next request. Their page can
 * get there by itself (any request answered with 401 sends it there), and in CI a reload here once
 * failed with "Not attached to an active page". So: reload only while the page is not there yet, and
 * again if a reload fails. A page that never gets there still fails the test.
 */
async function expectSentToSignIn(page: Page) {
	await expect(async () => {
		if (new URL(page.url()).pathname !== '/signin') await page.reload();
		await expect(page).toHaveURL(/\/signin/, { timeout: 2_000 });
	}).toPass();
}

let admin: Page;
test.beforeAll(async ({ browser }) => {
	admin = await person(browser);
});
test.afterAll(async () => {
	await admin.context().close();
});

test('signed out, the app shows only the sign-in page and answers data requests with 401', async ({
	page,
	request
}) => {
	await page.goto(`${APP}/settings`);
	await expect(page).toHaveURL(`${APP}/signin?redirect=%2Fsettings`);
	await expect(page.getByText('shows a link to create the first account')).toBeVisible();

	// From the app's own origin, past SvelteKit's cross-site check, to the sign-in check.
	const data = await request.post(`${APP}/_app/remote/any/getRuns`, {
		headers: { origin: APP },
		maxRedirects: 0
	});
	expect(data.status()).toBe(401);
	const file = await request.get(`${APP}/runs/20260101-000000-abcd/files/trace.zip`, {
		maxRedirects: 0
	});
	expect(file.status()).toBe(401);
	const state = await request.get(`${APP}/api/signin-state`);
	expect(await state.json()).toEqual({
		on: true,
		signedIn: false,
		needsSetup: true,
		setup: false,
		recover: false,
		invite: null
	});
});

test('the setup link registers the first admin, who signs out and in again with the passkey', async () => {
	// A wrong setup token gives no form.
	await admin.goto(`${APP}/signin#setup=wrong`);
	await expect(admin.getByText('shows a link to create the first account')).toBeVisible();

	await admin.goto(`${APP}/signin#setup=${SETUP}`);
	await admin.locator('#name').locator('input').fill('Ada Admin');
	await button(admin, 'Create a passkey').click();
	await expect(admin).toHaveURL(`${APP}/`);
	await expect(signOutItem(admin)).toHaveAttribute('text', 'Sign out: Ada Admin (admin)');

	await signOutItem(admin).click();
	await expect(admin).toHaveURL(`${APP}/signin`);
	await button(admin, 'Sign in with a passkey').click();
	await expect(admin).toHaveURL(`${APP}/`);
	await expect(signOutItem(admin)).toHaveAttribute('text', 'Sign out: Ada Admin (admin)');
});

test('the setup link is spent once someone is registered', async ({ browser }) => {
	const late = await person(browser);
	await late.goto(`${APP}/signin?setup=${SETUP}`);
	await expect(button(late, 'Sign in with a passkey')).toBeVisible();
	await expect(late.locator('#name')).toHaveCount(0);
	await late.context().close();
});

test('an admin invites a member, who registers once, cannot change settings, is blocked, promoted and removed', async ({
	browser
}) => {
	await admin.goto(`${APP}/settings`);
	await admin.locator('#invite-name').locator('input').fill('Max Member');
	await button(admin, 'Create invite link').click();
	const link = (await admin.locator('[data-invite-link]').textContent())?.trim() ?? '';
	expect(link.startsWith(`${APP}/signin#invite=`)).toBe(true);
	expect(link.slice(`${APP}/signin#invite=`.length)).toMatch(/^[\w-]{20,}$/);

	const member = await person(browser);
	await member.goto(link);
	await expect(member.getByText('Welcome, Max Member.')).toBeVisible();
	await button(member, 'Create a passkey').click();
	await expect(member).toHaveURL(`${APP}/`);
	await expect(signOutItem(member)).toHaveAttribute('text', 'Sign out: Max Member');
	// Home does not send a member to Settings, where they can change nothing.
	await expect(member.getByText('Getting started')).toBeVisible();
	await expect(member.getByRole('link', { name: /^(Open Settings|Change)$/ })).toHaveCount(0);

	// "Technical details" is kept with the person. It starts by role: on for the admin, off for a
	// member, who then sees no tools in the navigation.
	await expect(technical(admin)).toHaveAttribute('checked');
	await expect(technical(member)).not.toHaveAttribute('checked');
	await expect(member.locator('ui5-side-navigation-item[data-group="tools"]')).toHaveCount(0);
	// A choice is found again in a browser that does not know it.
	const saved = member.waitForResponse(
		(r) => r.url().includes('/_app/remote/') && r.request().method() === 'POST'
	);
	await technical(member).click();
	await saved;
	await expect(member.locator('ui5-side-navigation-item[data-group="tools"]')).toHaveCount(1);
	await member.evaluate(() => {
		localStorage.clear();
	});
	await member.reload();
	await expect(technical(member)).toHaveAttribute('checked');

	// So is the language.
	const language = member.waitForResponse(
		(r) => r.url().includes('/_app/remote/') && r.request().method() === 'POST'
	);
	await member.locator('ui5-select[data-language]').click();
	await member.locator('ui5-option[data-lang="de"]').click();
	await language;
	await member.evaluate(() => {
		localStorage.clear();
	});
	await member.reload();
	await expect(member.getByText('Erste Schritte')).toBeVisible();
	// Back to English, saved before the next page loads the person's choice again.
	const english = member.waitForResponse(
		(r) => r.url().includes('/_app/remote/') && r.request().method() === 'POST'
	);
	await member.locator('ui5-select[data-language]').click();
	await member.locator('ui5-option[data-lang="en"]').click();
	await english;
	await expect(member.getByText('Getting started')).toBeVisible();

	await member.goto(`${APP}/settings`);
	await expect(member.getByText('Only an admin can change these settings.')).toBeVisible();
	await expect(member.getByText('People')).toHaveCount(0);

	// The AI assistants' sessions show the application's screens: a member gets the reason on the
	// page, not the sessions and not an error.
	await member.goto(`${APP}/recorder?way=plan`);
	await expect(member.getByText(/^Only an admin can use the AI assistants/)).toBeVisible();
	await expect(member.locator('ui5-button', { hasText: 'Plan the tests' })).toHaveAttribute(
		'disabled'
	);
	await member.goto(`${APP}/recorder?way=write`);
	await expect(member.getByText(/^Only an admin can use the AI assistants/)).toBeVisible();
	await expect(member.locator('#write-plan')).toHaveCount(0);
	// Nor through the files of a run, where the healer keeps its sessions: refused before the app
	// looks whether the file exists, in any spelling of the folder. An admin gets as far as that.
	const healerFile = `${APP}/runs/20260101-000001-abcd/files/healer/abc123-def456.json`;
	expect((await member.request.get(healerFile)).status()).toBe(403);
	expect(
		(await member.request.get(healerFile.replace('/healer/', '/report/../Healer/'))).status()
	).toBe(403);
	expect((await admin.request.get(healerFile)).status()).toBe(404);

	// Recording is a member's work too, on the system's own address. The browser opens on the app's
	// computer, so a start page elsewhere is refused with the reason before anything starts;
	// another address is an admin's to give.
	await member.goto(`${APP}/recorder`);
	await choose(member.locator('#target'), member.locator('ui5-option[data-value="ariba"]'));
	await member.locator('#name').locator('input').fill('member flow');
	await member.locator('#url').locator('input').fill('https://example.org/');
	await button(member, 'Start recording').click();
	await expect(member.getByText(/only an admin can record on/i)).toBeVisible();
	await expect(button(member, 'Start recording')).toBeVisible();
	await member.goto(`${APP}/settings`);

	// The invite works once.
	const again = await person(browser);
	await again.goto(link);
	await expect(again.getByText('This invite link is not valid any more.')).toBeVisible();
	await again.context().close();

	const row = admin.locator('[data-person="Max Member"]');
	const action = (text: string) => row.locator('ui5-button', { hasText: text });

	// Blocked, the member is signed out and cannot sign in again until unblocked.
	await admin.reload();
	await action('Block').click();
	await expect(row).toContainText('Max Member (blocked)');
	await expectSentToSignIn(member);
	await button(member, 'Sign in with a passkey').click();
	await expect(member.getByText('Your access is blocked.')).toBeVisible();
	await action('Unblock').click();
	await expect(row).not.toContainText('(blocked)');
	await button(member, 'Sign in with a passkey').click();
	// Back where they were.
	await expect(member).toHaveURL(`${APP}/settings`);

	// Promoted, the member is an admin at their next page.
	await action('Make admin').click();
	// The button turns once the role has changed ("admin" alone is also in "Make admin").
	await expect(action('Make member')).toBeVisible();
	await member.reload();
	await expect(signOutItem(member)).toHaveAttribute('text', 'Sign out: Max Member (admin)');
	await action('Make member').click();

	// Better Auth's own admin endpoints answer only the People settings: not a role given as a
	// list (an admin for Better Auth, a member for the app), not the last admin giving up the role.
	const me = await admin.request.get(`${APP}/api/auth/get-session`);
	const myId = z.object({ user: z.object({ id: z.string() }) }).parse(await me.json()).user.id;
	const setRole = async (role: string | string[]) => {
		const direct = await admin.request.post(`${APP}/api/auth/admin/set-role`, {
			headers: { origin: APP },
			data: { userId: myId, role }
		});
		return { status: direct.status(), text: await direct.text() };
	};
	const refused = { status: 403, text: expect.stringContaining('Use the People settings.') };
	expect(await setRole('member')).toEqual(refused);
	expect(await setRole(['member', 'admin'])).toEqual(refused);
	// In the language the browser sends, as every message of the server.
	const inGerman = { name: 'sap-test-lab.language', value: 'de', url: APP };
	await admin.context().addCookies([inGerman]);
	expect(await setRole('member')).toEqual({
		status: 403,
		text: expect.stringContaining('Verwende dafür die Einstellungen unter „Personen“.')
	});
	await admin.context().clearCookies({ name: inGerman.name });
	// Nobody renames themselves: the activity log shows the name an admin invited.
	const rename = await member.request.post(`${APP}/api/auth/update-user`, {
		headers: { origin: APP },
		data: { name: 'Ada Admin' }
	});
	expect(rename.status()).toBe(403);

	// An invite that is not used can be revoked; its link stops working.
	await admin.locator('#invite-name').locator('input').fill('Nora Never');
	await button(admin, 'Create invite link').click();
	const unused = (await admin.locator('[data-invite-link]').textContent())?.trim() ?? '';
	const open = admin.locator('[data-invite="Nora Never"]');
	await expect(open).toContainText('Ada Admin');
	await open.locator('ui5-button', { hasText: 'Revoke' }).click();
	await expect(open).toHaveCount(0);
	await expect(admin.locator('[data-invite-link]')).toHaveCount(0);
	const revoked = await person(browser);
	await revoked.goto(unused);
	await expect(revoked.getByText('This invite link is not valid any more.')).toBeVisible();
	await revoked.context().close();

	// Removed, the member is signed out at their next request.
	admin.once('dialog', (dialog) => void dialog.accept());
	await admin.locator('[data-person="Max Member"] ui5-button', { hasText: 'Remove' }).click();
	await expect(admin.locator('[data-person="Max Member"]')).toHaveCount(0);
	await expectSentToSignIn(member);
	await member.context().close();

	// The activity log tells what happened.
	await admin.reload();
	await expect(admin.getByText('Registered: as admin', { exact: true })).toBeVisible();
	await expect(admin.getByText('Invited: Max Member as member', { exact: true })).toBeVisible();
	await expect(admin.getByText('Blocked: Max Member', { exact: true })).toBeVisible();
	await expect(admin.getByText('Made admin: Max Member', { exact: true })).toBeVisible();
	await expect(admin.getByText('Removed: Max Member', { exact: true })).toBeVisible();
	await expect(
		admin.getByText('Revoked invite: Nora Never as member', { exact: true })
	).toBeVisible();
	// In the reader's language, from what the log keeps; then back to English for the next test.
	const choiceSaved = () =>
		admin.waitForResponse(
			(r) => r.url().includes('/_app/remote/') && r.request().method() === 'POST'
		);
	const toGerman = choiceSaved();
	await admin.locator('ui5-select[data-language]').click();
	await admin.locator('ui5-option[data-lang="de"]').click();
	await toGerman;
	await expect(
		admin.getByText('Eingeladen: Max Member als Mitglied', { exact: true })
	).toBeVisible();
	await expect(admin.getByText('Gesperrt: Max Member', { exact: true })).toBeVisible();
	const toEnglish = choiceSaved();
	await admin.locator('ui5-select[data-language]').click();
	await admin.locator('ui5-option[data-lang="en"]').click();
	await toEnglish;
});

test('a recovery link registers a new admin once, for when no admin can sign in', async ({
	browser
}) => {
	// Another computer: the admin's passkey is lost.
	const again = await person(browser);
	await again.goto(`${APP}/signin#recover=wrong`);
	await expect(again.getByText('This recovery link is not valid any more.')).toBeVisible();

	await again.goto(`${APP}/signin#recover=${RECOVER}`);
	await expect(again.getByText('Recover admin access')).toBeVisible();
	await again.locator('#name').locator('input').fill('Ada Again');
	await button(again, 'Create a passkey').click();
	await expect(again).toHaveURL(`${APP}/`);
	await expect(signOutItem(again)).toHaveAttribute('text', 'Sign out: Ada Again (admin)');

	// The new admin removes the old account and sees in the activity log how they got in.
	await again.goto(`${APP}/settings`);
	again.once('dialog', (dialog) => void dialog.accept());
	await again.locator('[data-person="Ada Admin"] ui5-button', { hasText: 'Remove' }).click();
	await expect(again.locator('[data-person="Ada Admin"]')).toHaveCount(0);
	await expect(
		again.getByText('Registered: as admin with a recovery link', { exact: true })
	).toBeVisible();

	// The link works once.
	const other = await person(browser);
	await other.goto(`${APP}/signin?recover=${RECOVER}`);
	await expect(other.getByText('This recovery link is not valid any more.')).toBeVisible();
	await other.context().close();
	await again.context().close();
});
