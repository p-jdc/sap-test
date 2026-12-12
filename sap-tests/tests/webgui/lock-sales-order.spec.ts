// KI-generiert, geprüft von: <Name>
// Locking: while one sales user has a sales order open in VA02, a second one who opens it gets an
// error that names the first, and gets the order once the first has left. Both are test users
// with the role "sales" from "users" of the SAP system in systems.json (README, "Test users per
// role"); a test whose users are not set up is skipped. The order comes from the API and is
// deleted afterwards, so SAP_API_* must point at the same system and client as SAP_URL.
import { test, expect, type Page } from '../../sap-plugin/odata';
import { expectStatusBar, field, pressKey, runTransaction } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { createSalesOrder, newReference } from '../../helpers/sales-order';

/** The header of VA02's overview screen, as in VA03. */
const HEADER = 'usr/subSUBSCREEN_HEADER:SAPMV45A:4021';

const orderNumber = (page: Page) => page.getByRoleSID('text', { name: 'VBAK-VBELN', sub: HEADER });

/** Opens the order in VA02: its overview, or an error on the first screen. */
async function openForChange(page: Page, salesOrder: string) {
	await runTransaction(page, 'VA02');
	await field(page, 'VBAK-VBELN').fill(salesOrder);
	await pressKey(page, 'Enter');
}

/** Ends the transaction without saving: SAP releases the lock it holds. */
const leave = (page: Page) => runTransaction(page, '');

test.use({ user: { role: 'sales' } });

test('VA02: a second user is refused the order the first has open, and gets it once the first leaves', async ({
	page,
	sapUser,
	userPage,
	sapApi,
	salesOrder,
	cleanup
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	// The page's user: set, or the test was skipped before it starts.
	const first = sapUser!;
	// The message names the user as SAP stores it, in capitals.
	expect(first.name, `the user name of ${first.id}`).not.toBe('');
	const firstName = first.name.toUpperCase();
	// Before the order: without a second sales user the test skips or fails without creating data.
	const second = await userPage({ role: 'sales' });
	const { salesOrder: order } = await createSalesOrder(salesOrder, sapApi, cleanup, newReference());

	await test.step(`${first.id} opens order ${order} in VA02`, async () => {
		await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
		// Registered after the order's deletion, so it runs before it: a locked order cannot be
		// deleted.
		cleanup(`${first.id} leaves VA02`, () => leave(page));
		await openForChange(page, order);
		await expect(orderNumber(page)).toHaveValue(order);
	});

	await test.step(`${second.user.id} is refused: ${first.id} has it open`, async () => {
		await second.page.SAPLogin(
			process.env.SAP_USERNAME!,
			process.env.SAP_PASSWORD!,
			process.env.SAP_URL
		);
		cleanup(`${second.user.id} leaves VA02`, () => leave(second.page));
		await openForChange(second.page, order);
		await expectStatusBar(second.page, 'E', firstName);
		await expect(orderNumber(second.page)).toBeHidden();
	});

	await test.step(`${first.id} leaves, then ${second.user.id} gets the order`, async () => {
		await leave(page);
		// The first screen still holds the order number: Enter asks again.
		await pressKey(second.page, 'Enter');
		await expect(orderNumber(second.page)).toHaveValue(order);
	});
});
