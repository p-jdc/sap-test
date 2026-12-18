// The customer comes from the system over the API, the order is created in the UI, then read back
// over the API by its unique customer reference and deleted after the test: the blocks
// "Find codes for a new sales order" and "Create sales order in Fiori" (blocks/o2c/sales-order.ts).
// SAP_API_* must point at the same system and client as SAP_URL; without them the test is skipped.
import { test, expect } from '../../sap-plugin/odata';
import { requireEnv } from '../../helpers/env';
import { createSalesOrderInFiori, findSalesOrderCodes } from '../../blocks/o2c/sales-order';

test('create sales order (Fiori)', async ({ page, sapApi, salesOrder, cleanup }) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const { soldToParty } = await findSalesOrderCodes({ sapApi, salesOrder });

	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	const order = await createSalesOrderInFiori(
		{ page, sapApi, salesOrder, cleanup },
		{ soldToParty }
	);

	expect(order.soldToParty).toBe(soldToParty);
});
