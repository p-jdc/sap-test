// Tests whose sessions tests/_plugin/user-fixtures.spec.ts sets up: each saved session there holds
// one cookie, `who`, that names whose session it is. Each page here tells by it whose session it
// started with. USERS_LOG gets a line when a browser context of `userPage` closes, which happens
// after the test, where only another run can see it, and one when the next test starts: the
// contexts must be closed by then, not only when the worker ends.
import { appendFileSync } from 'node:fs';
import { test, expect, type Page } from '../../../../sap-plugin';

const log = (line: string) => appendFileSync(process.env.USERS_LOG!, `${line}\n`);
const who = async (page: Page) =>
	(await page.context().cookies()).find((cookie) => cookie.name === 'who')?.value;

test.describe('as a test user', () => {
	test.use({ system: 'sap', user: { role: 'sales' } });

	test('the page and userPage start with the sessions of the users they name', async ({
		page,
		sapUser,
		userPage
	}) => {
		expect(sapUser?.roles).toContain('sales');
		expect(await who(page)).toBe(sapUser?.id);

		const other = await userPage({ role: 'sales' });
		expect(other.user.id, 'never the page user').not.toBe(sapUser?.id);
		expect(other.user.roles).toContain('sales');
		expect(await who(other.page)).toBe(other.user.id);

		const without = await userPage({ role: 'sales', without: true });
		expect(without.user.roles).not.toContain('sales');
		expect(await who(without.page)).toBe(without.user.id);

		for (const { page: opened, user } of [other, without])
			opened.context().on('close', () => log(`closed ${user.id}`));
	});
});

/** The logon language a page asks SAP for when it opens an address of the system. */
async function languageAsked(on: Page) {
	await on.route('https://sap.example/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<h1>SAP</h1>' })
	);
	await on.goto('https://sap.example/sap/bc/gui/sap/its/webgui');
	return new URL(on.url()).searchParams.get('sap-language');
}

test.describe('as a test user with a language', () => {
	test.use({ system: 'sap', user: { role: 'sales', language: 'DE' } });

	test('the page opens addresses of the system in its language, userPage in its own', async ({
		page,
		sapUser,
		userPage
	}) => {
		expect(sapUser?.language).toBe('DE');
		expect(await who(page)).toBe(sapUser?.id);
		expect(await languageAsked(page)).toBe('DE');

		const english = await userPage({ role: 'sales', language: 'EN' });
		expect(english.user.language).toBe('EN');
		expect(await who(english.page)).toBe(english.user.id);
		expect(await languageAsked(english.page)).toBe('EN');
		// A new tab of that user's page (a popup, window.open) follows its user, not the test's.
		expect(await languageAsked(await english.page.context().newPage())).toBe('EN');
		// One without a language opens addresses as they are, not in the test's language.
		const plain = await userPage({ role: 'sales' });
		expect(plain.user.language).toBeUndefined();
		expect(await languageAsked(plain.page)).toBeNull();
		expect(await languageAsked(await plain.page.context().newPage())).toBeNull();
	});
});

test.describe('as the system', () => {
	test.use({ system: 'sap' });

	test('the page starts with the system session', async ({ page, sapUser }) => {
		log('next test');
		expect(sapUser).toBeUndefined();
		expect(await who(page)).toBe('sap');
	});
});
