// KI-generiert, geprüft von: <Name>
// Time-dependent sales orders over the API API_SALES_ORDER_SRV, with every date set in the test,
// not taken from the day it runs: an order keeps the dates it was created with, and a price
// counts up to the last day it is valid, not the day after. The price comes from the test data
// catalog (test-data/catalog.ts); without SAP_TEST_DATA, or without its entry, that test is
// skipped, and so it is on the mock, which prices nothing.
import moment, { type Moment } from 'moment';
import { test, expect } from '../../sap-plugin/odata';
import type { Cleanup, SapApiFixtures } from '../../sap-plugin/odata';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import {
	deleteAfterTest,
	findOrderTemplate,
	newReference,
	salesOrderDraft,
	type OrderTemplate
} from '../../helpers/sales-order';

type SalesOrderClient = SapApiFixtures['salesOrder'];

/** A day as SAP stores an Edm.DateTime date: midnight UTC. */
const day = (isoDate: string) => moment.utc(isoDate, 'YYYY-MM-DD', true);
const isoDay = (value: Moment | null | undefined) => value?.clone().utc().format('YYYY-MM-DD');

/** Creates an order from `template` with the dates given, and registers its deletion. */
async function createDatedOrder(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	template: OrderTemplate,
	dates: { salesOrderDate?: Moment; pricingDate?: Moment; requestedDeliveryDate?: Moment }
) {
	const draft = salesOrderDraft(client, template, newReference());
	if (dates.salesOrderDate) draft.salesOrderDate = dates.salesOrderDate;
	if (dates.pricingDate) draft.pricingDate = dates.pricingDate;
	if (dates.requestedDeliveryDate) draft.requestedDeliveryDate = dates.requestedDeliveryDate;
	const created = await client.salesOrderApi.requestBuilder().create(draft).execute(sapApi);
	expect(created.salesOrder).toBeTruthy();
	deleteAfterTest(client, sapApi, cleanup, created.salesOrder);
	return created.salesOrder;
}

test('a sales order keeps the dates it was created with, and its item the pricing date', async ({
	sapApi,
	salesOrder,
	cleanup
}) => {
	const { salesOrderApi: orders, salesOrderItemApi: items } = salesOrder;
	// Fixed days, three different ones, none of them the day the test runs. A requested delivery
	// date in the past would only make S/4HANA warn, so these stay valid after they have passed.
	const dates = {
		salesOrderDate: '2031-03-03',
		pricingDate: '2031-03-10',
		requestedDeliveryDate: '2031-03-17'
	};
	const template = await findOrderTemplate(salesOrder, sapApi);
	const order = await createDatedOrder(salesOrder, sapApi, cleanup, template, {
		salesOrderDate: day(dates.salesOrderDate),
		pricingDate: day(dates.pricingDate),
		requestedDeliveryDate: day(dates.requestedDeliveryDate)
	});

	const saved = await orders
		.requestBuilder()
		.getByKey(order)
		.select(
			orders.schema.SALES_ORDER_DATE,
			orders.schema.PRICING_DATE,
			orders.schema.REQUESTED_DELIVERY_DATE,
			orders.schema.TO_ITEM.select(items.schema.SALES_ORDER_ITEM, items.schema.PRICING_DATE)
		)
		.execute(sapApi);
	expect({
		salesOrderDate: isoDay(saved.salesOrderDate),
		pricingDate: isoDay(saved.pricingDate),
		requestedDeliveryDate: isoDay(saved.requestedDeliveryDate)
	}).toEqual(dates);
	expect(saved.toItem.map((item) => isoDay(item.pricingDate))).toEqual([dates.pricingDate]);
});

test('a price counts on the last day it is valid, and not on the day after', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const price = await testData('material-price-valid-until');
	const { salesOrderItemApi: items, salesOrderItemPrElementApi: elements } = salesOrder;
	// Order type from an order of the customer's sales area; customer and material from the catalog.
	const template: OrderTemplate = {
		...(await findOrderTemplate(salesOrder, sapApi, { salesArea: price })),
		soldToParty: price.customer,
		material: price.material,
		unit: price.unit
	};
	const lastDay = day(price.validTo);
	const dayAfter = lastDay.clone().add(1, 'day');

	/** The rates of the price's condition type on the order's items. */
	const rates = async (order: string) => {
		const rows = await items
			.requestBuilder()
			.getAll()
			.filter(items.schema.SALES_ORDER.equals(order))
			.select(
				items.schema.SALES_ORDER_ITEM,
				items.schema.TO_PRICING_ELEMENT.select(
					elements.schema.CONDITION_TYPE,
					elements.schema.CONDITION_RATE_VALUE
				)
			)
			.execute(sapApi);
		expect(rows, `order ${order} has one item`).toHaveLength(1);
		return rows[0].toPricingElement
			.filter((element) => element.conditionType === price.conditionType)
			.map((element) => element.conditionRateValue?.toNumber() ?? 0)
			.filter((rate) => rate !== 0);
	};

	await test.step(`priced on ${price.validTo}, its last day: the item has the price`, async () => {
		const order = await createDatedOrder(salesOrder, sapApi, cleanup, template, {
			pricingDate: lastDay
		});
		expect(
			await rates(order),
			`no ${price.conditionType} for material ${price.material} on ${price.validTo}: check its condition record (VK13)`
		).toHaveLength(1);
	});

	await test.step(`priced on ${isoDay(dayAfter)}, the day after: no price`, async () => {
		const order = await createDatedOrder(salesOrder, sapApi, cleanup, template, {
			pricingDate: dayAfter
		});
		expect(
			await rates(order),
			`a ${price.conditionType} for material ${price.material} after ${price.validTo}: another condition record is valid then`
		).toEqual([]);
	});
});
