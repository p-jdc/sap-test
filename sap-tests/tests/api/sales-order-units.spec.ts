// KI-generiert, geprüft von: <Name>
// Units of measure in the sales chain: a sales order in a unit other than the material's base unit
// (such as cases of 12 pieces) keeps its quantity in that unit, and the delivery converts it into
// the base unit by the material master's factor. Over API_SALES_ORDER_SRV and
// API_OUTBOUND_DELIVERY_SRV, without a browser. Customer, material, units and factor come from the
// test data catalog (entry 'order-alternative-unit', test-data/catalog.ts); without SAP_TEST_DATA,
// or without the entry, the test is skipped. Against the mock (`bun run test:api:mock`) the values
// are those of odata/mock/test-data.json. Against a real system the delivery needs stock of three
// sales units in the material's delivering plant.
import { BigNumber } from 'bignumber.js';
import { test, expect } from '../../sap-plugin/odata';
import { createSalesOrder, findOrderTemplate, newReference } from '../../helpers/sales-order';

/** Sales units the test orders and delivers. */
const QUANTITY = 3;

/** Places of the delivery's quantity in the base unit (Edm.Decimal, scale 3). */
const BASE_QUANTITY_PLACES = 3;

test('a sales order in an alternative unit keeps it, and the delivery converts it into the base unit', async ({
	sapApi,
	salesOrder,
	outboundDelivery,
	cleanup,
	testData
}) => {
	const data = await testData('order-alternative-unit');
	const { material, baseUnit, salesUnit, numerator, denominator } = data;
	const factor = `${numerator} ${baseUnit} = ${denominator} ${salesUnit}`;
	const inBaseUnit = new BigNumber(QUANTITY).times(numerator).div(denominator);
	// Otherwise SAP rounds, and the comparison below would fail for the entry, not for SAP.
	expect(
		inBaseUnit.decimalPlaces(),
		`${QUANTITY} ${salesUnit} (${factor}) fit the delivery's ${BASE_QUANTITY_PLACES} places in ${baseUnit}`
	).toBeLessThanOrEqual(BASE_QUANTITY_PLACES);
	const { salesOrderApi: orders, salesOrderItemApi: items } = salesOrder;
	const { outbDeliveryHeaderApi: deliveries, outbDeliveryItemApi: deliveryItems } =
		outboundDelivery;

	const order =
		await test.step(`order ${QUANTITY} ${salesUnit} of material ${material}`, async () => {
			// Order type from an order of the customer's sales area; customer, material and unit from the catalog.
			const template = {
				...(await findOrderTemplate(salesOrder, sapApi, { salesArea: data })),
				soldToParty: data.customer,
				material,
				unit: salesUnit
			};
			const { salesOrder: created } = await createSalesOrder(
				salesOrder,
				sapApi,
				cleanup,
				newReference(),
				QUANTITY,
				template
			);
			const read = await orders
				.requestBuilder()
				.getByKey(created)
				.select(
					orders.schema.SALES_ORDER,
					orders.schema.TO_ITEM.select(
						items.schema.SALES_ORDER_ITEM,
						items.schema.MATERIAL,
						items.schema.REQUESTED_QUANTITY,
						items.schema.REQUESTED_QUANTITY_UNIT
					)
				)
				.execute(sapApi);
			expect(read.toItem, `order ${created} has one item`).toHaveLength(1);
			const [item] = read.toItem;
			// In the sales unit as ordered, not converted into the base unit.
			expect(item.requestedQuantityUnit).toBe(salesUnit);
			expect(item.requestedQuantity?.toFixed()).toBe(String(QUANTITY));
			return { salesOrder: created, item: item.salesOrderItem };
		});

	await test.step(`the delivery holds ${QUANTITY} ${salesUnit} as ${inBaseUnit.toFixed()} ${baseUnit}`, async () => {
		const draft = deliveries
			.entityBuilder()
			.toDeliveryDocumentItem([
				deliveryItems
					.entityBuilder()
					.referenceSdDocument(order.salesOrder)
					.referenceSdDocumentItem(order.item)
					.build()
			])
			.build();
		const { deliveryDocument: delivery } = await deliveries
			.requestBuilder()
			.create(draft)
			.execute(sapApi);
		expect(delivery).toBeTruthy();
		// Runs before the order is deleted: cleanup steps run newest first.
		cleanup(`delete delivery ${delivery}`, () =>
			deliveries
				.requestBuilder()
				.delete(delivery)
				// The delivery has an ETag; If-Match: * deletes it whatever the test changed.
				.ignoreVersionIdentifier()
				.execute(sapApi)
		);

		const stored = await deliveries
			.requestBuilder()
			.getByKey(delivery)
			.select(
				deliveries.schema.DELIVERY_DOCUMENT,
				deliveries.schema.TO_DELIVERY_DOCUMENT_ITEM.select(
					deliveryItems.schema.DELIVERY_DOCUMENT_ITEM,
					deliveryItems.schema.MATERIAL,
					deliveryItems.schema.ACTUAL_DELIVERY_QUANTITY,
					deliveryItems.schema.DELIVERY_QUANTITY_UNIT,
					deliveryItems.schema.ACTUAL_DELIVERED_QTY_IN_BASE_UNIT,
					deliveryItems.schema.BASE_UNIT,
					deliveryItems.schema.DELIVERY_TO_BASE_QUANTITY_NMRTR,
					deliveryItems.schema.DELIVERY_TO_BASE_QUANTITY_DNMNTR
				)
			)
			.execute(sapApi);
		expect(stored.toDeliveryDocumentItem, `delivery ${delivery} has one item`).toHaveLength(1);
		const [item] = stored.toDeliveryDocumentItem;
		expect(item.material).toBe(material);
		expect(item.deliveryQuantityUnit, 'the delivery keeps the sales unit').toBe(salesUnit);
		expect(item.actualDeliveryQuantity?.toFixed()).toBe(String(QUANTITY));
		expect(item.baseUnit).toBe(baseUnit);
		// Both given: without them the comparison below would compare nothing with nothing.
		expect(item.deliveryToBaseQuantityNmrtr, 'the numerator of the delivery').toBeTruthy();
		expect(item.deliveryToBaseQuantityDnmntr, 'the denominator of the delivery').toBeTruthy();
		// The same factor, also if SAP stores it with other numbers (24/2 for 12/1).
		const stockFactor = `${item.deliveryToBaseQuantityNmrtr?.toFixed()} ${baseUnit} = ${item.deliveryToBaseQuantityDnmntr?.toFixed()} ${salesUnit}`;
		expect(
			item.deliveryToBaseQuantityNmrtr?.times(denominator).toFixed(),
			`the delivery converts by ${stockFactor}, the material master by ${factor}`
		).toBe(item.deliveryToBaseQuantityDnmntr?.times(numerator).toFixed());
		expect(
			item.actualDeliveredQtyInBaseUnit?.toFixed(),
			`${QUANTITY} ${salesUnit} in ${baseUnit}`
		).toBe(inBaseUnit.toFixed());
	});
});
