// The test creates the order it displays over the API and deletes it afterwards, so it does not
// depend on an order that happens to exist. SAP_API_* must point at the same system and client as
// SAP_URL; without them the test is skipped.
import { test, expect } from '../../sap-plugin/odata';
import { SALES_ORDER_HEADER } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { createSalesOrderByApi, openSalesOrder } from '../../blocks/o2c/sales-order';

test('display sales order (WebGUI)', async ({ page, sapApi, salesOrder, cleanup }) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const order = await createSalesOrderByApi({ sapApi, salesOrder, cleanup });

	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	await openSalesOrder({ page, cleanup }, { salesOrder: order.salesOrder });
	await expect(
		page.getByRoleSID('text', { name: 'VBAK-VBELN', sub: SALES_ORDER_HEADER })
	).toHaveValue(order.salesOrder);
	await expect(
		page.getByRoleSID('text', { name: 'VBKD-BSTKD', sub: SALES_ORDER_HEADER })
	).toHaveValue(order.reference);
});
