// The customer comes from the system over the API, the order is created in the UI, then checked
// over the API by its unique customer reference and deleted after the test. SAP_API_* must point
// at the same system and client as SAP_URL; without them the test is skipped.
import { test, expect } from '../../sap-plugin/odata';
import { button, input } from '../../helpers/fiori';
import { requireEnv } from '../../helpers/env';
import {
	deleteByReferenceAfterTest,
	findOrderTemplate,
	findSalesOrderByReference,
	newReference
} from '../../helpers/sales-order';

test('create sales order (Fiori)', async ({ page, sapApi, salesOrder, cleanup }) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const { soldToParty } = await findOrderTemplate(salesOrder, sapApi);
	const reference = newReference();
	// Before saving: the order is deleted after the test even if it is never found.
	deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, reference);

	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	await button(page, 'Create').click();
	await input(page, 'Sold-To Party').fill(soldToParty);
	await input(page, 'Customer Reference').fill(reference);
	await button(page, 'Save').click();
	await expect(page.getByText('Sales order')).toBeVisible();

	const saved = await findSalesOrderByReference(salesOrder, sapApi, reference);
	expect(saved.soldToParty).toBe(soldToParty);
});
