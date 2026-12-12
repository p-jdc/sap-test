// KI-generiert, geprüft von: <Name>
// Drafts in a Fiori elements app, on SAP's public demo "Manage Products" with drafts (mock server in
// the page; needs internet access): Edit makes a draft of the product, leaving it with changes
// brings up the app's warning, a draft left for the list is resumed with its change, and a
// discarded draft is gone from the list. The mock server keeps its data until the page is reloaded,
// so each test starts from the demo's own data. It cannot save a draft as the product and has one
// user: that a second user finds the product locked runs only against SAP.
import { test, expect, type Page } from '../../../sap-plugin';
import { button, iconButton, visible } from '../../../helpers/fiori';

const PRODUCTS_WITH_DRAFTS =
	'https://ui5.sap.com/test-resources/sap/suite/ui/generic/template/demokit/demokit.html?responderOn=true&demoApp=sttaproducts';

// Fiori elements apps in the sandbox launchpad take a while to start.
const APP_START_TIMEOUT = 60_000;

// Static mock data shipped with the demo: a product without a draft, and its price.
const PRODUCT = 'HT-1000';
const PRICE = '956.00';
const NEW_PRICE = '1350';
const NEW_PRICE_SHOWN = '1,350.00';

const productRows = (page: Page) =>
	page.getByRoleUI5('ColumnListItem').filter({ hasText: PRODUCT });
/** Edit in the object page's header, shown for the saved version. */
const editButton = (page: Page) =>
	visible(page.getByRoleUI5('ObjectPageHeaderActionButton', { text: 'Edit' }, { exact: true }));
/**
 * The price in the object page's header while editing. Three more price fields are shown with it,
 * with the same properties and binding: this is the selector the recorder writes for it, with the
 * stable ID Fiori elements gives the field after its annotation.
 */
const priceField = (page: Page) =>
	page.locateUI5Control({
		id: 'STTA_MP::sap.suite.ui.generic.template.ObjectPage.view.Details::STTA_C_MP_Product--headerEditable::com.sap.vocabularies.UI.v1.Identification::Price::Field-input',
		interaction: { idSuffix: 'inner' }
	});

/** The page's own back button, to the list. */
const back = (page: Page) => visible(iconButton(page, 'sap-icon://nav-back')).click();

test.beforeEach(async ({ page }) => {
	await page.goto(PRODUCTS_WITH_DRAFTS);
	await expect(button(page, 'Go')).toBeVisible({ timeout: APP_START_TIMEOUT });
	await page.getByRoleUI5('SFBSearchField', { placeholder: 'Search' }).fill(PRODUCT);
	await button(page, 'Go').click();
	await expect(productRows(page)).toHaveCount(1);
});

/** Opens the product from its row in the list, then edits it: a draft of it. */
async function editProduct(page: Page) {
	await productRows(page).getByRoleUI5('SmartField').click();
	await editButton(page).click();
	await expectDraft(page);
}

async function expectDraft(page: Page) {
	await expect(page).toHaveURL(/IsActiveEntity=false/);
	await expect(visible(button(page, 'Save'))).toBeVisible();
	await expect(visible(button(page, 'Discard Draft'))).toBeVisible();
}

async function changePrice(page: Page) {
	await expect(priceField(page)).toHaveValue(PRICE);
	await priceField(page).fill(NEW_PRICE);
	await priceField(page).press('Tab');
	await expect(priceField(page)).toHaveValue(NEW_PRICE_SHOWN);
}

test('demo kit: a draft left for the list is resumed with its change', async ({ page }) => {
	await editProduct(page);
	await changePrice(page);

	await test.step('leaving it, the app warns of the changes; Cancel stays in the draft', async () => {
		await back(page);
		const warning = page.getByRoleUI5('Dialog', { title: 'Warning' });
		await expect(warning).toContainText("You've made changes to this object.");
		for (const choice of ['Save', 'Keep Draft', 'Discard Draft'])
			await expect(warning.getByRoleUI5('CustomListItem').filter({ hasText: choice })).toHaveCount(
				1
			);
		await warning.getByRoleUI5('Button', { text: 'Cancel' }, { exact: true }).click();
		await expect(warning).toBeHidden();
		await expectDraft(page);
		await expect(priceField(page)).toHaveValue(NEW_PRICE_SHOWN);
	});

	await test.step('back in the list, the product is marked as a draft', async () => {
		// The browser's back leaves the draft as it is, without asking. (Keep Draft in the warning
		// keeps it too, but the demo's list does not always read it again after that.)
		await page.goBack();
		// The row's marker says "Draft"; the demo adds a row for the saved version, marked as locked.
		const draftRow = productRows(page).filter({ hasText: 'Draft' });
		await expect(draftRow).toHaveCount(1);
		await draftRow.getByRoleUI5('SmartField').click();
	});

	await test.step('opened again, the draft has the change, kept by the server', async () => {
		await expectDraft(page);
		await expect(priceField(page)).toHaveValue(NEW_PRICE_SHOWN);
		await page.waitForUI5();
		// Shown from the draft the server holds, not from changes the page has not sent yet.
		expect(await page.ui5HasPendingChanges(priceField(page))).toBe(false);
	});
});

test('demo kit: discarding a draft leaves the product without one', async ({ page }) => {
	await editProduct(page);
	await changePrice(page);

	await test.step('discard the draft', async () => {
		await visible(button(page, 'Discard Draft')).click();
		await page.getByRoleUI5('Button', { text: 'Discard' }, { exact: true }).click();
		await expect(page.getByRole('alert').filter({ hasText: 'Changes discarded' })).toBeVisible();
		// Fiori elements shows the saved version again; the demo's mock server cannot read it after a
		// discard (recorder-fe.spec.ts), so the list shows what is left.
		await expect(page).toHaveURL(/IsActiveEntity=true/);
	});

	await test.step('back in the list, the product has no draft', async () => {
		// The page that could not read the product has no back button of its own.
		await page.goBack();
		await expect(productRows(page)).toHaveCount(1);
		await expect(productRows(page)).not.toContainText(/Draft|Locked/);
	});
});
