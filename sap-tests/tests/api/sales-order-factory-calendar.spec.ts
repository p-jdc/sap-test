// KI-generiert, geprüft von: <Name>
// The factory calendar in delivery scheduling, over the API API_SALES_ORDER_SRV: a sales order
// requested for a day on which the customer's unloading point receives no goods is confirmed for the
// next working day of its calendar, and one requested for that working day keeps its day, so the
// move comes from the calendar and not from lead times. Customer, material and both days come from
// the test data catalog (entry 'customer-closed-day', test-data/catalog.ts), never from the day the
// test runs; without SAP_TEST_DATA, or without the entry, the test is skipped. On the mock the
// customer's closed day is in odata/mock/data/API_SALES_ORDER_SRV/A_SalesOrder.js. Written after
// the API's metadata and not yet run on SAP.
import { BigNumber } from 'bignumber.js';
import moment, { type Moment } from 'moment';
import { test, expect } from '../../sap-plugin/odata';
import {
	deleteAfterTest,
	findOrderTemplate,
	newReference,
	salesOrderDraft,
	type OrderTemplate
} from '../../helpers/sales-order';

const QUANTITY = 2;

/** A day as SAP stores an Edm.DateTime date: midnight UTC. */
const day = (isoDate: string) => moment.utc(isoDate, 'YYYY-MM-DD', true);
const isoDay = (value: Moment | null | undefined) => value?.clone().utc().format('YYYY-MM-DD');

test('a sales order requested for a day the customer receives no goods is confirmed for its next working day', async ({
	sapApi,
	salesOrder,
	cleanup,
	testData
}) => {
	const data = await testData('customer-closed-day');
	const {
		salesOrderApi: orders,
		salesOrderItemApi: items,
		salesOrderScheduleLineApi: lines
	} = salesOrder;
	// Order type from an order of the customer's sales area; customer and material from the catalog.
	const template: OrderTemplate = {
		...(await findOrderTemplate(salesOrder, sapApi, { salesArea: data })),
		soldToParty: data.customer,
		material: data.material,
		unit: data.unit
	};

	/** Creates an order requested for `requested` and returns its item's schedule lines. */
	const scheduled = async (requested: string) => {
		const draft = salesOrderDraft(salesOrder, template, newReference(), QUANTITY);
		draft.requestedDeliveryDate = day(requested);
		const { salesOrder: order } = await orders.requestBuilder().create(draft).execute(sapApi);
		expect(order).toBeTruthy();
		deleteAfterTest(salesOrder, sapApi, cleanup, order);
		const read = await orders
			.requestBuilder()
			.getByKey(order)
			.select(
				orders.schema.REQUESTED_DELIVERY_DATE,
				orders.schema.TO_ITEM.select(
					items.schema.SALES_ORDER_ITEM,
					items.schema.TO_SCHEDULE_LINE.select(
						lines.schema.SCHEDULE_LINE,
						lines.schema.REQUESTED_DELIVERY_DATE,
						lines.schema.CONFIRMED_DELIVERY_DATE,
						lines.schema.CONFD_ORDER_QTY_BY_MATL_AVAIL_CHECK
					)
				)
			)
			.execute(sapApi);
		expect(isoDay(read.requestedDeliveryDate), `order ${order} keeps the day asked for`).toBe(
			requested
		);
		expect(read.toItem, `order ${order} has one item`).toHaveLength(1);
		const schedule = read.toItem[0].toScheduleLine;
		const confirmed = schedule.filter((line) => line.confdOrderQtyByMatlAvailCheck?.gt(0));
		// All of it confirmed: a part left open would be the availability check, not the calendar.
		const total = confirmed.reduce(
			(sum, line) => sum.plus(line.confdOrderQtyByMatlAvailCheck ?? 0),
			new BigNumber(0)
		);
		expect(total.toFixed(), `order ${order}: the whole quantity is confirmed`).toBe(
			String(QUANTITY)
		);
		return { order, schedule, confirmed };
	};

	await test.step(`requested for ${data.closedDay}, a day the customer receives no goods`, async () => {
		const { order, schedule, confirmed } = await scheduled(data.closedDay);
		expect(
			confirmed.map((line) => isoDay(line.confirmedDeliveryDate)),
			`order ${order} is confirmed for ${data.nextWorkingDay}`
		).toEqual(confirmed.map(() => data.nextWorkingDay));
		// The day the customer asked for stays on the schedule, with nothing confirmed for it.
		expect(
			schedule.map((line) => isoDay(line.requestedDeliveryDate)),
			`order ${order}: a schedule line asks for ${data.closedDay}`
		).toContain(data.closedDay);
	});

	await test.step(`requested for ${data.nextWorkingDay}, a working day: confirmed as asked`, async () => {
		const { order, confirmed } = await scheduled(data.nextWorkingDay);
		expect(
			confirmed.map((line) => isoDay(line.confirmedDeliveryDate)),
			`order ${order} is confirmed for ${data.nextWorkingDay}`
		).toEqual(confirmed.map(() => data.nextWorkingDay));
	});
});
