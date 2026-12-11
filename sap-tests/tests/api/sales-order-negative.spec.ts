// KI-generiert, geprüft von: <Name>
// Negative tests for the first step of the sales chain: SAP refuses a sales order, over the API
// API_SALES_ORDER_SRV. The master data comes from the test data catalog (test-data/catalog.ts);
// without SAP_TEST_DATA, or without the entry in its file, the test is skipped. Against the mock
// (`bun run test:api:mock`) the values are those of odata/mock/test-data.json.
import { test, expect, odataError } from '../../sap-plugin/odata';
import {
	createSalesOrder,
	deleteByReferenceAfterTest,
	findOrderTemplate,
	newReference,
	readByReference,
	salesOrderDraft
} from '../../helpers/sales-order';

test('refuses a sales order for a customer with an order block', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const blocked = testData('customer-blocked');
	const area = `${blocked.salesOrganization}/${blocked.distributionChannel}/${blocked.division}`;
	// Order type, material and unit from an order of the customer's sales area, so the only thing
	// wrong with the order is its customer.
	const template = await findOrderTemplate(salesOrder, sapApi, {
		salesArea: blocked,
		notFor: blocked.customer
	});

	await test.step(`the same order for customer ${template.soldToParty} is accepted`, async () => {
		// Without this, a refusal below could come from the material or the order type.
		await createSalesOrder(salesOrder, sapApi, cleanup, newReference(), 2, template);
	});

	await test.step(`the order for blocked customer ${blocked.customer} is refused`, async () => {
		const reference = newReference();
		// Before sending: if SAP saves the order after all, it is deleted after the test.
		deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, reference);
		const draft = salesOrderDraft(
			salesOrder,
			{ ...template, soldToParty: blocked.customer },
			reference
		);
		const answer = await salesOrder.salesOrderApi
			.requestBuilder()
			.create(draft)
			.execute(sapApi)
			.then(
				(order) => ({ saved: order.salesOrder, refused: undefined }),
				(error: unknown) => ({ saved: undefined, refused: odataError(error) })
			);

		expect(
			answer.saved,
			`SAP saved order ${answer.saved} for customer ${blocked.customer}: its order block in sales area ${area} does not block order type ${template.salesOrderType} (blocking reasons per sales document type, OVAS)`
		).toBeUndefined();
		const refused = answer.refused!;
		// The code a person copies into the test data as `message`, after checking it is the block.
		test.info().annotations.push({
			type: 'sap-message',
			description: `${refused.code}: ${refused.message}${blocked.message ? '' : ' (not checked: the test data has no message for customer-blocked)'}`
		});
		expect(refused.status, refused.message).toBe(400);
		expect(
			refused.details.map((detail) => detail.severity),
			'the answer has a message of severity error'
		).toContain('error');
		// Without it, any refusal passes, also one for a customer that does not exist in the area.
		if (blocked.message)
			expect(
				[refused.code, ...refused.details.map((detail) => detail.code)],
				`SAP refused the order, but not with the order block's message ${blocked.message}: ${refused.message}`
			).toContain(blocked.message);
		expect(await readByReference(salesOrder, sapApi, reference), 'SAP saved no order').toHaveLength(
			0
		);
	});
});
