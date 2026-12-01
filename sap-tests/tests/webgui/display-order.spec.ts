// The test creates the order it displays over the API and deletes it afterwards, so it does not
// depend on an order that happens to exist. SAP_API_* must point at the same system and client as
// SAP_URL; without them the test is skipped.
import { test, expect } from '../../sap-plugin/odata';
import { field, pressKey, runTransaction } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { createSalesOrder, newReference } from '../../helpers/sales-order';

/** The header of VA03's overview screen. */
const HEADER = 'usr/subSUBSCREEN_HEADER:SAPMV45A:4021';

test('display sales order (WebGUI)', async ({ page, sapApi, salesOrder, cleanup }) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const reference = newReference();
	const order = await createSalesOrder(salesOrder, sapApi, cleanup, reference);

	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	await runTransaction(page, 'VA03');
	await field(page, 'VBAK-VBELN').fill(order.salesOrder);
	await pressKey(page, 'Enter');
	await expect(page.getByRoleSID('text', { name: 'VBAK-VBELN', sub: HEADER })).toHaveValue(
		order.salesOrder
	);
	await expect(page.getByRoleSID('text', { name: 'VBKD-BSTKD', sub: HEADER })).toHaveValue(
		reference
	);
});
