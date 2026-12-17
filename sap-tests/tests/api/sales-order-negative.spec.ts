// KI-generiert, geprüft von: <Name>
// Negative tests for the first step of the sales chain, over the API API_SALES_ORDER_SRV: SAP
// refuses a sales order with the sold-to party left empty, with a material that does not exist,
// for a blocked customer or with a material its plant does not have, blocks one over the
// customer's credit limit, and confirms nothing for a material without stock. Each checks the
// same order with valid data first, so the outcome comes from the value under test. The material
// that does not exist is made up by the test and checked against the product master
// (API_PRODUCT_SRV) first; the other cases need no test data.
// The master data comes from the test data catalog (test-data/catalog.ts): from the file
// SAP_TEST_DATA names, or, for the blocked customer and the material its plant does not have,
// looked up in SAP when the file has none (test-data/lookups.ts). Without either, the test is
// skipped. Against the mock (`bun run test:api:mock`) the values are those of
// odata/mock/test-data.json and the lookups find the mock's master data.
import { randomBytes } from 'node:crypto';
import moment from 'moment';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { test, expect, odataError } from '../../sap-plugin/odata';
import type { SapApiFixtures } from '../../sap-plugin/odata';
import type { TestDataKey } from '../../test-data/catalog';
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

/**
 * Checks that SAP refused the order sent with `reference`: status 400, a message of severity error,
 * the message of `expected` when its test data names one, and no order with that reference saved.
 * `ifSaved` says what it means when SAP saved the order after all.
 */
async function expectRefused(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	reference: string,
	answer: Awaited<ReturnType<typeof send>>,
	{ ifSaved, expected }: { ifSaved: string; expected?: { key: TestDataKey; message?: string } }
) {
	expect(answer.saved, `SAP saved order ${answer.saved}: ${ifSaved}`).toBeUndefined();
	const refused = answer.refused!;
	const unchecked =
		expected && !expected.message
			? ` (not checked: the test data has no message for ${expected.key})`
			: '';
	// The code a person copies into the test data as `message`, after checking it is the right one.
	test.info().annotations.push({
		type: 'sap-message',
		description: `${refused.code}: ${refused.message}${unchecked}`
	});
	expect(refused.status, refused.message).toBe(400);
	expect(
		refused.details.map((detail) => detail.severity),
		'the answer has a message of severity error'
	).toContain('error');
	// Without it, any refusal passes, also one for another wrong value of the order.
	if (expected?.message)
		expect(
			[refused.code, ...refused.details.map((detail) => detail.code)],
			`SAP refused the order, but not with the message ${expected.message}: ${refused.message}`
		).toContain(expected.message);
	expect(await readByReference(client, sapApi, reference), 'SAP saved no order').toHaveLength(0);
}

/** A material number no material has: made up, and checked against the product master. */
async function unknownMaterial(client: SapApiFixtures['product'], sapApi: HttpDestination) {
	const material = `PW-${randomBytes(5).toString('hex').toUpperCase()}`;
	const { productApi: products } = client;
	const found = await products
		.requestBuilder()
		.getAll()
		.select(products.schema.PRODUCT)
		.filter(products.schema.PRODUCT.equals(material))
		.execute(sapApi);
	expect(found, `the product master has no material ${material}`).toHaveLength(0);
	return material;
}

test('refuses a sales order with the sold-to party left empty', async ({
	sapApi,
	salesOrder,
	cleanup
}) => {
	const template = await findOrderTemplate(salesOrder, sapApi);

	await test.step(`the same order for customer ${template.soldToParty} is accepted`, async () => {
		// Without this, a refusal below could come from the material or the order type.
		await createSalesOrder(salesOrder, sapApi, cleanup, newReference(), 2, template);
	});

	await test.step('the order with the sold-to party left empty is refused', async () => {
		const reference = newReference();
		// Before sending: if SAP saves the order after all, it is deleted after the test.
		deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, reference);
		const draft = salesOrderDraft(salesOrder, { ...template, soldToParty: '' }, reference);
		await expectRefused(salesOrder, sapApi, reference, await send(salesOrder, sapApi, draft), {
			ifSaved: 'the order has no sold-to party'
		});
	});
});

test('refuses a sales order item with a material that does not exist', async ({
	sapApi,
	salesOrder,
	product,
	cleanup
}) => {
	const template = await findOrderTemplate(salesOrder, sapApi);
	const unknown = await unknownMaterial(product, sapApi);

	await test.step(`the same order for material ${template.material} is accepted`, async () => {
		// Without this, a refusal below could come from the customer, unit or order type.
		await createSalesOrder(salesOrder, sapApi, cleanup, newReference(), 2, template);
	});

	await test.step(`the order for material ${unknown}, which does not exist, is refused`, async () => {
		const reference = newReference();
		// Before sending: if SAP saves the order after all, it is deleted after the test.
		deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, reference);
		const draft = salesOrderDraft(salesOrder, { ...template, material: unknown }, reference);
		await expectRefused(salesOrder, sapApi, reference, await send(salesOrder, sapApi, draft), {
			ifSaved: `the product master has no material ${unknown}`
		});
	});
});

test('refuses a sales order for a customer with an order block', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const blocked = await testData('customer-blocked');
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
		await expectRefused(salesOrder, sapApi, reference, await send(salesOrder, sapApi, draft), {
			ifSaved: `the order block of customer ${blocked.customer} in sales area ${area} does not block order type ${template.salesOrderType} (blocking reasons per sales document type, OVAS)`,
			expected: { key: 'customer-blocked', message: blocked.message }
		});
	});
});

test('saves a sales order for a customer over its credit limit, with a credit block', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const { salesOrderApi: orders } = salesOrder;
	const over = await testData('customer-credit-limit-exceeded');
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
	const missing = await testData('material-not-in-plant');
	// Codes from an order with an item from that plant, so the plant itself delivers; from the
	// sales area the material is sold in when the entry names one, so the plant is all that is wrong.
	const template = await findOrderTemplate(salesOrder, sapApi, {
		plant: missing.plant,
		salesArea: missing.salesArea
	});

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
		await expectRefused(salesOrder, sapApi, reference, await send(salesOrder, sapApi, draft), {
			ifSaved: `material ${missing.material} has plant data in plant ${missing.plant}`,
			expected: { key: 'material-not-in-plant', message: missing.message }
		});
	});
});

test('saves a sales order for a material without stock, with nothing confirmed when one with stock is', async ({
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
	const empty = await testData('material-no-stock');
	// Codes from an order with an item from that plant: its material serves as the one with stock.
	const template = await findOrderTemplate(salesOrder, sapApi, { plant: empty.plant });
	// Stock is a matter of now, so both orders ask for today. The check compares the two orders,
	// not either with this day: lead times move any confirmation past it, with stock or without.
	const requested = moment.utc().startOf('day');

	/** Creates the order from `codes` and returns its confirmed schedule lines. */
	const confirmedLines = async (codes: OrderTemplate) => {
		const draft = inPlant(salesOrder, codes, newReference(), empty.plant);
		draft.requestedDeliveryDate = requested;
		const { salesOrder: order } = await orders.requestBuilder().create(draft).execute(sapApi);
		expect(order, `SAP saves the order for material ${codes.material}`).toBeTruthy();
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
		return {
			order,
			confirmed: schedule.filter(
				(line) => line.confdOrderQtyByMatlAvailCheck?.gt(0) && line.confirmedDeliveryDate
			)
		};
	};

	const firstDay =
		await test.step(`the same order for material ${template.material} is confirmed`, async () => {
			const { order, confirmed } = await confirmedLines(template);
			// Without a confirmation here, nothing below could tell missing stock from scheduling.
			expect(
				confirmed.length,
				`order ${order}: SAP confirms material ${template.material} in plant ${empty.plant}; without it, it has no stock either, and the test cannot compare`
			).toBeGreaterThan(0);
			return moment.min(confirmed.map((line) => line.confirmedDeliveryDate!));
		});

	await test.step(`the order for material ${empty.material} confirms nothing by ${firstDay.format('YYYY-MM-DD')}`, async () => {
		const { order, confirmed } = await confirmedLines({
			...template,
			material: empty.material,
			unit: empty.unit ?? template.unit
		});
		// A later confirmation, after the replenishment lead time, is no stock today.
		expect(
			confirmed
				.filter((line) => !line.confirmedDeliveryDate!.isAfter(firstDay, 'day'))
				.map((line) => line.scheduleLine),
			`order ${order}: no schedule line confirms material ${empty.material} by the day material ${template.material} is confirmed`
		).toEqual([]);
	});
});
