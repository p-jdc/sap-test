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

test.describe('as the system', () => {
	test.use({ system: 'sap' });

	test('the page starts with the system session', async ({ page, sapUser }) => {
		log('next test');
		expect(sapUser).toBeUndefined();
		expect(await who(page)).toBe('sap');
	});
});
