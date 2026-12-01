// Reference test (guide §5.3): replace with the cleanest pilot test once it has been hand-reviewed.
// Test data: no customer, material or document number written into the test. Codes come from the
// system over the API, the test makes its own documents (here in the UI, otherwise over the API with
// helpers/sales-order.ts), finds them by a unique reference and registers their deletion with
// `cleanup`, for a UI save before saving. SAP_API_* must point at the same system and client as
// SAP_URL.
import { test, expect } from '../../sap-plugin/odata';
import { button, input } from '../../helpers/fiori';
import { requireEnv } from '../../helpers/env';
import {
	deleteByReferenceAfterTest,
	findOrderTemplate,
	findSalesOrderByReference,
	newReference
} from '../../helpers/sales-order';

test('reference: create sales order', async ({ page, sapApi, salesOrder, cleanup }) => {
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
