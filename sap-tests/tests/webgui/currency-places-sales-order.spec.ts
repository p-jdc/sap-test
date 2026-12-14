// KI-generiert, geprüft von: <Name>
// Currencies with other places than two: a sales order in a currency without places (JPY) and one
// with three (KWD), each priced by hand. The API keeps the price as entered and returns the
// amounts with the currency's places, not moved by the two places SAP stores amounts with inside
// (JPY 2468, not 24.68), and VA03 shows the net value with those places in the user's format
// (`page.userFormats()`). Customer, material, currency and the manual price condition come from
// the test data catalog (test-data/catalog.ts); without SAP_TEST_DATA, or without the entry, that
// test is skipped. The order comes from the API and is deleted afterwards, so SAP_API_* must point
// at the same system and client as SAP_URL. Written after the API's metadata and VA03's standard
// screens and not yet run on SAP: record the steps again if a field does not fit.
import { BigNumber } from 'bignumber.js';
import { test, expect } from '../../sap-plugin/odata';
import { currencyDecimals } from '../../sap-plugin';
import { field, pressKey, runTransaction } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import {
	deleteAfterTest,
	findOrderTemplate,
	newReference,
	salesOrderDraft,
	type OrderTemplate
} from '../../helpers/sales-order';

/** The header of VA03's overview screen. */
const HEADER = 'usr/subSUBSCREEN_HEADER:SAPMV45A:4021';

const QUANTITY = 2;

/** Each currency's entry, its places, and a price per unit that uses them all. */
const CASES = [
	{ key: 'order-currency-no-places', places: 0, rate: '1234' },
	{ key: 'order-currency-three-places', places: 3, rate: '1234.567' }
] as const;

for (const { key, places, rate } of CASES) {
	test(`a sales order in a currency with ${places} places keeps its amounts, and VA03 shows them with ${places}`, async ({
		page,
		sapApi,
		salesOrder,
		cleanup,
		testData
	}) => {
		requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
		const data = await testData(key);
		const { currency } = data;
		expect(currencyDecimals(currency), `${key}: ${currency} has ${places} places`).toBe(places);
		const {
			salesOrderApi: orders,
			salesOrderItemApi: items,
			salesOrderItemPrElementApi: elements
		} = salesOrder;
		const price = new BigNumber(rate);
		const value = price.times(QUANTITY);

		// Order type from an order of the customer's sales area; customer and material from the catalog.
		const template: OrderTemplate = {
			...(await findOrderTemplate(salesOrder, sapApi, { salesArea: data })),
			soldToParty: data.customer,
			material: data.material,
			unit: data.unit
		};
		const draft = salesOrderDraft(salesOrder, template, newReference(), QUANTITY);
		draft.transactionCurrency = currency;
		const [item] = draft.toItem;
		expect(item, 'the order has an item').toBeDefined();
		// The price for one sales unit, entered by hand.
		item.toPricingElement = [
			elements
				.entityBuilder()
				.conditionType(data.conditionType)
				.conditionRateValue(price)
				.conditionCurrency(currency)
				.conditionQuantity(new BigNumber(1))
				.conditionQuantityUnit(data.unit)
				.build()
		];
		const { salesOrder: order } = await orders.requestBuilder().create(draft).execute(sapApi);
		expect(order).toBeTruthy();
		deleteAfterTest(salesOrder, sapApi, cleanup, order);

		const saved =
			await test.step(`order ${order}: the API returns its amounts with ${places} places`, async () => {
				const read = await orders
					.requestBuilder()
					.getByKey(order)
					.select(
						orders.schema.TRANSACTION_CURRENCY,
						orders.schema.TOTAL_NET_AMOUNT,
						orders.schema.TO_ITEM.select(
							items.schema.SALES_ORDER_ITEM,
							items.schema.NET_AMOUNT,
							items.schema.TO_PRICING_ELEMENT.select(
								elements.schema.CONDITION_TYPE,
								elements.schema.CONDITION_RATE_VALUE,
								elements.schema.CONDITION_AMOUNT
							)
						)
					)
					.execute(sapApi);
				expect(read.transactionCurrency).toBe(currency);
				expect(read.toItem, `order ${order} has one item`).toHaveLength(1);
				const [savedItem] = read.toItem;
				const manual = savedItem.toPricingElement.filter(
					(element) => element.conditionType === data.conditionType
				);
				expect(manual, `one ${data.conditionType} on the item`).toHaveLength(1);
				// As entered, and the value price × quantity: a value moved by SAP's internal places would
				// be a hundred times too small (JPY) or ten times too large (KWD).
				expect(manual[0].conditionRateValue?.toFixed()).toBe(price.toFixed());
				expect(manual[0].conditionAmount?.toFixed()).toBe(value.toFixed());
				// The entry promises no other price, discount or surcharge, so the net values are that
				// value too. Comparing places alone would miss KWD moved by two: 24691.34 has two places.
				expect(savedItem.netAmount?.toFixed(), 'the net value of the item').toBe(value.toFixed());
				expect(read.totalNetAmount?.toFixed(), 'the net value of the order').toBe(value.toFixed());
				return read;
			});

		await test.step(`VA03 shows the net value of order ${order} with ${places} places`, async () => {
			await page.SAPLogin(
				process.env.SAP_USERNAME!,
				process.env.SAP_PASSWORD!,
				process.env.SAP_URL
			);
			const formats = await page.userFormats();
			await runTransaction(page, 'VA03');
			await field(page, 'VBAK-VBELN').fill(order);
			await pressKey(page, 'Enter');
			await expect(page.getByRoleSID('text', { name: 'VBAK-VBELN', sub: HEADER })).toHaveValue(
				order
			);
			await expect(page.getByRoleSID('text', { name: 'VBAK-NETWR', sub: HEADER })).toHaveValue(
				formats.amount(saved.totalNetAmount!, currency)
			);
			await expect(page.getByRoleSID('textField', { name: 'VBAK-WAERK', sub: HEADER })).toHaveValue(
				currency
			);
		});
	});
}
