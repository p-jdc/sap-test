// KI-generiert, geprüft von: <Name>
// Negative tests for the first step of the sales chain, over the API API_SALES_ORDER_SRV: SAP
// refuses a sales order for a blocked customer or with a material its plant does not have, blocks
// one over the customer's credit limit, and confirms nothing for a material without stock. Each
// checks the same order with valid data first, where that can be known, so the outcome comes from
// the value under test. The master data comes from the test data catalog (test-data/catalog.ts);
// without SAP_TEST_DATA, or without the entry in its file, the test is skipped. Against the mock
// (`bun run test:api:mock`) the values are those of odata/mock/test-data.json.
import moment from 'moment';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { test, expect, odataError } from '../../sap-plugin/odata';
import type { SapApiFixtures } from '../../sap-plugin/odata';
import {
	createSalesOrder,
	deleteAfterTest,
	deleteByReferenceAfterTest,
	findOrderTemplate,
	newReference,
	readByReference,
	salesOrderDraft,
	type OrderTemplate
} from '../../helpers/sales-order';

type SalesOrderClient = SapApiFixtures['salesOrder'];

/** TotalCreditCheckStatus of an order the credit check blocked: checked, not OK. */
const CREDIT_NOT_OK = 'B';

/** A new order from `template` with its item from `plant`, not yet sent. */
function inPlant(
	client: SalesOrderClient,
	template: OrderTemplate,
	reference: string,
	plant: string
) {
	const draft = salesOrderDraft(client, template, reference);
	draft.toItem[0].productionPlant = plant;
	return draft;
}

/** Sends a new order and returns its number, or what SAP answered when it refused it. */
const send = (
	client: SalesOrderClient,
	sapApi: HttpDestination,
	draft: ReturnType<typeof salesOrderDraft>
) =>
	client.salesOrderApi
		.requestBuilder()
		.create(draft)
		.execute(sapApi)
		.then(
			(order) => ({ saved: order.salesOrder, refused: undefined }),
			(error: unknown) => ({ saved: undefined, refused: odataError(error) })
		);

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
		const answer = await send(salesOrder, sapApi, draft);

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

test('saves a sales order for a customer over its credit limit, with a credit block', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const { salesOrderApi: orders } = salesOrder;
	const over = testData('customer-credit-limit-exceeded');
	// Order type, material and unit from an order of the customer's sales area, so the only thing
	// that differs is the customer.
	const template = await findOrderTemplate(salesOrder, sapApi, {
		salesArea: over,
		notFor: over.customer
	});
	/** The order's credit status: A checked and OK, B checked and not OK, '' not checked. */
	const creditStatus = async (order: string) =>
		(
			await orders
				.requestBuilder()
				.getByKey(order)
				.select(orders.schema.TOTAL_CREDIT_CHECK_STATUS)
				.execute(sapApi)
		).totalCreditCheckStatus;

	await test.step(`the same order for customer ${template.soldToParty} has no credit block`, async () => {
		// Without this, a block below could come from the order type or the material.
		const { salesOrder: order } = await createSalesOrder(
			salesOrder,
			sapApi,
			cleanup,
			newReference(),
			2,
			template
		);
		expect(await creditStatus(order), `order ${order}: credit status`).not.toBe(CREDIT_NOT_OK);
	});

	await test.step(`the order for customer ${over.customer} is saved with a credit block`, async () => {
		const { salesOrder: order } = await createSalesOrder(
			salesOrder,
			sapApi,
			cleanup,
			newReference(),
			2,
			{ ...template, soldToParty: over.customer }
		);
		expect(
			await creditStatus(order),
			`order ${order}: credit status B (not OK); without it the credit check of the sales area does not run for order type ${template.salesOrderType}, or the customer's limit is not used up`
		).toBe(CREDIT_NOT_OK);
	});
});

test('refuses a sales order item for a material its plant does not have', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const missing = testData('material-not-in-plant');
	// Codes from an order with an item from that plant, so the plant itself delivers.
	const template = await findOrderTemplate(salesOrder, sapApi, { plant: missing.plant });

	await test.step(`the same order for material ${template.material} from plant ${missing.plant} is accepted`, async () => {
		// Without this, a refusal below could come from the plant, order type or customer.
		const draft = inPlant(salesOrder, template, newReference(), missing.plant);
		const { salesOrder: order } = await salesOrder.salesOrderApi
			.requestBuilder()
			.create(draft)
			.execute(sapApi);
		expect(order).toBeTruthy();
		deleteAfterTest(salesOrder, sapApi, cleanup, order);
	});

	await test.step(`the order for material ${missing.material} from plant ${missing.plant} is refused`, async () => {
		const reference = newReference();
		// Before sending: if SAP saves the order after all, it is deleted after the test.
		deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, reference);
		const draft = inPlant(
			salesOrder,
			{ ...template, material: missing.material, unit: missing.unit ?? template.unit },
			reference,
			missing.plant
		);
		const answer = await send(salesOrder, sapApi, draft);
		expect(
			answer.saved,
			`SAP saved order ${answer.saved} with material ${missing.material} from plant ${missing.plant}: the material has plant data there`
		).toBeUndefined();
		const refused = answer.refused!;
		test.info().annotations.push({
			type: 'sap-message',
			description: `${refused.code}: ${refused.message}${missing.message ? '' : ' (not checked: the test data has no message for material-not-in-plant)'}`
		});
		expect(refused.status, refused.message).toBe(400);
		expect(
			refused.details.map((detail) => detail.severity),
			'the answer has a message of severity error'
		).toContain('error');
		// Without it, any refusal passes, also one for a unit the material does not have.
		if (missing.message)
			expect(
				[refused.code, ...refused.details.map((detail) => detail.code)],
				`SAP refused the order, but not with the message ${missing.message}: ${refused.message}`
			).toContain(missing.message);
		expect(await readByReference(salesOrder, sapApi, reference), 'SAP saved no order').toHaveLength(
			0
		);
	});
});

// No order of another material checks this one: whether any other material of the plant has stock
// today is not known. The order being saved shows the material, plant and codes are accepted.
test('saves a sales order for a material without stock, with nothing confirmed for the day asked', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const {
		salesOrderApi: orders,
		salesOrderItemApi: items,
		salesOrderScheduleLineApi: lines
	} = salesOrder;
	const empty = testData('material-no-stock');
	const template = await findOrderTemplate(salesOrder, sapApi, { plant: empty.plant });
	// Today: stock is a matter of now, and with replenishment lead time SAP may confirm a later day.
	const today = moment.utc().startOf('day');
	const draft = inPlant(
		salesOrder,
		{ ...template, material: empty.material, unit: empty.unit ?? template.unit },
		newReference(),
		empty.plant
	);
	draft.requestedDeliveryDate = today;
	const { salesOrder: order } = await orders.requestBuilder().create(draft).execute(sapApi);
	expect(order, `SAP saves the order for material ${empty.material}`).toBeTruthy();
	deleteAfterTest(salesOrder, sapApi, cleanup, order);

	const read = await orders
		.requestBuilder()
		.getByKey(order)
		.select(
			orders.schema.TO_ITEM.select(
				items.schema.SALES_ORDER_ITEM,
				items.schema.TO_SCHEDULE_LINE.select(
					lines.schema.SCHEDULE_LINE,
					lines.schema.CONFIRMED_DELIVERY_DATE,
					lines.schema.CONFD_ORDER_QTY_BY_MATL_AVAIL_CHECK
				)
			)
		)
		.execute(sapApi);
	expect(read.toItem, `order ${order} has one item`).toHaveLength(1);
	const schedule = read.toItem[0].toScheduleLine;
	expect(schedule.length, `order ${order} has schedule lines`).toBeGreaterThan(0);
	const confirmedByToday = schedule.filter(
		(line) =>
			line.confdOrderQtyByMatlAvailCheck?.gt(0) &&
			line.confirmedDeliveryDate !== undefined &&
			line.confirmedDeliveryDate !== null &&
			!line.confirmedDeliveryDate.isAfter(today, 'day')
	);
	expect(
		confirmedByToday.map((line) => line.scheduleLine),
		`order ${order}: no schedule line confirms material ${empty.material} for today in plant ${empty.plant}`
	).toEqual([]);
});
