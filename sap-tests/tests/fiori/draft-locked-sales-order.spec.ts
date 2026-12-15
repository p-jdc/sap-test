// KI-generiert, geprüft von: <Name>
// Drafts and locks in Fiori elements: while one sales user edits a sales order in a draft, a second
// one who opens it sees it locked by the first and gets no draft of their own. The app is the one
// test data "fiori-draft-app-sales-order" names (test-data/catalog.ts); without it, or without two
// test users with the role "sales" (README, "Test users per role"), the test is skipped. The order
// comes from the API and is deleted afterwards, so SAP_API_* must point at the same system and
// client as SAP_URL. Written after standard Fiori elements behaviour and not yet run on SAP: record
// the steps again with the recorder if a locator does not fit the app.
import { test, expect, type Page } from '../../sap-plugin/odata';
import { button, visible } from '../../helpers/fiori';
import { requireEnv } from '../../helpers/env';
import { createSalesOrder, newReference } from '../../helpers/sales-order';

/** Where the launchpad is when the test data names no other path. */
const DEFAULT_LAUNCHPAD = '/sap/bc/ui2/flp';

/** Edit on the object page: a header action in Fiori elements for OData V2, a button in V4. */
const editButton = (page: Page) =>
	visible(
		page
			.getByRoleUI5('ObjectPageHeaderActionButton', { text: 'Edit' }, { exact: true })
			.or(page.getByRoleUI5('Button', { text: 'Edit' }, { exact: true }))
	);
const discardDraftButton = (page: Page) => visible(button(page, 'Discard Draft'));

/** Who holds the draft of the object the page shows, from the draft's administrative data. */
const draftHeldBy = (page: Page) =>
	page.ui5ModelProperty(
		page.getByRoleUI5('ObjectPageLayout'),
		'DraftAdministrativeData/InProcessByUser'
	);

test.use({ user: { role: 'sales' } });

test('a sales order one user edits in a draft is locked for a second one', async ({
	page,
	sapUser,
	userPage,
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const app = await testData('fiori-draft-app-sales-order');
	// The page's user: set, or the test was skipped before it starts.
	const first = sapUser!;
	expect(first.name, `the user name of ${first.id}`).not.toBe('');
	// Before the order: without a second sales user the test skips or fails without creating data.
	const second = await userPage({ role: 'sales' });
	const { salesOrder: order } = await createSalesOrder(salesOrder, sapApi, cleanup, newReference());

	// On the launchpad of SAP_URL's system: SAP_URL itself may name WebGUI or only the host.
	const sapUrl = new URL(process.env.SAP_URL!);
	const appUrl = new URL(app.launchpad ?? DEFAULT_LAUNCHPAD, sapUrl.origin);
	appUrl.search = sapUrl.search;
	appUrl.hash = `${app.intent}?${app.parameter}=${encodeURIComponent(order)}`;

	await test.step(`${first.id} edits order ${order}: a draft`, async () => {
		await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, appUrl.href);
		// Registered after the order's deletion, so it runs before it: SAP does not delete an order
		// someone holds a draft of. Before Edit, so a draft is discarded even when a check after Edit
		// fails; without a draft it does nothing.
		cleanup(`${first.id} discards the draft of order ${order}`, async () => {
			if (!(await discardDraftButton(page).isVisible())) return;
			await discardDraftButton(page).click();
			await page.getByRoleUI5('Button', { text: 'Discard' }, { exact: true }).click();
			await expect(editButton(page)).toBeVisible();
		});
		await editButton(page).click();
		await expect(discardDraftButton(page)).toBeVisible();
		await page.waitForUI5();
		expect(await draftHeldBy(page)).toBe(first.name.toUpperCase());
	});

	await test.step(`${second.user.id} finds it locked by ${first.id}`, async () => {
		await second.page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, appUrl.href);
		await expect(editButton(second.page)).toBeVisible();
		// The saved version, with the lock of the first user's draft (InProcessByUser holds the SAP
		// user name as SAP stores it, in capitals).
		await expect.poll(() => draftHeldBy(second.page)).toBe(first.name.toUpperCase());
		await expect(
			visible(second.page.getByRoleUI5('ObjectMarker')).filter({ hasText: 'Locked by' })
		).toBeVisible();
	});

	await test.step(`${second.user.id} cannot edit it`, async () => {
		await editButton(second.page).click();
		// Fiori elements refuses with a message box and opens no draft.
		await expect(second.page.getByRoleUI5('Dialog')).toBeVisible();
		await expect(discardDraftButton(second.page)).toBeHidden();
		await expect(second.page).not.toHaveURL(/IsActiveEntity=false/);
	});
});
