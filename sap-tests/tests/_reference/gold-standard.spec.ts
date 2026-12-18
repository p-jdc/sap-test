// Reference test (guide §5.3): replace with the cleanest pilot test once it has been hand-reviewed.
// Built from business blocks (sap-tests/blocks): each block is one step of the report, with
// declared inputs and outputs, and the test checks what the blocks return. Test data: no customer,
// material or document number written into the test. Codes come from the system over the API, the
// block makes the order (here in the UI), finds it again by a unique reference and registers its
// deletion with `cleanup`, for a UI save before saving. SAP_API_* must point at the same system and
// client as SAP_URL.
import { test, expect } from '../../sap-plugin/odata';
import { requireEnv } from '../../helpers/env';
import { createSalesOrderInFiori, findSalesOrderCodes } from '../../blocks/o2c/sales-order';

test('reference: create sales order', async ({ page, sapApi, salesOrder, cleanup }) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const { soldToParty } = await findSalesOrderCodes({ sapApi, salesOrder });

	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	const order = await createSalesOrderInFiori(
		{ page, sapApi, salesOrder, cleanup },
		{ soldToParty }
	);

	expect(order.soldToParty).toBe(soldToParty);
});
