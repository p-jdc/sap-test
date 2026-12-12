// KI-generiert, geprüft von: <Name>
// The user's SU01 formats in WebGUI: VA02 shows a sales order's customer reference date and net
// value the way the user's date format and decimal notation write them, and takes a date typed
// that way. The formats come from the launchpad's start-up service (`page.userFormats()`), so the
// test holds for whichever user runs it; it covers more than one format once the test users have
// different ones in SU01 (README, "User formats"). The order comes from the API with a fixed date
// and is deleted afterwards, so SAP_API_* must point at the same system and client as SAP_URL.
// Written after VA02's standard screens and not yet run on SAP: record the steps again if a field
// does not fit.
import moment from 'moment';
import { test, expect } from '../../sap-plugin/odata';
import { expectStatusBar, field, pressKey, runTransaction } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import {
	deleteAfterTest,
	findOrderTemplate,
	newReference,
	salesOrderDraft
} from '../../helpers/sales-order';

/** The header of VA02's overview screen, as in VA03. */
const HEADER = 'usr/subSUBSCREEN_HEADER:SAPMV45A:4021';

/** Fixed days, not the day the test runs: the order's customer reference date, then the new one. */
const REFERENCE_DATE = '2031-03-03';
const NEW_REFERENCE_DATE = '2031-03-10';

/** A day as SAP stores an Edm.DateTime date: midnight UTC. */
const day = (isoDate: string) => moment.utc(isoDate, 'YYYY-MM-DD', true);

test("VA02 shows and takes a sales order's date and amount in the user's SU01 formats", async ({
	page,
	sapApi,
	salesOrder,
	cleanup
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const { salesOrderApi: orders } = salesOrder;
	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	const formats = await page.userFormats();

	const template = await findOrderTemplate(salesOrder, sapApi);
	const draft = salesOrderDraft(salesOrder, template, newReference());
	draft.customerPurchaseOrderDate = day(REFERENCE_DATE);
	const { salesOrder: order } = await orders.requestBuilder().create(draft).execute(sapApi);
	expect(order).toBeTruthy();
	deleteAfterTest(salesOrder, sapApi, cleanup, order);
	// Registered after the order's deletion, so it runs before it: a locked order cannot be deleted.
	cleanup('leave VA02', () => runTransaction(page, ''));
	const created = await orders
		.requestBuilder()
		.getByKey(order)
		.select(orders.schema.TOTAL_NET_AMOUNT, orders.schema.TRANSACTION_CURRENCY)
		.execute(sapApi);
	const { totalNetAmount, transactionCurrency } = created;
	expect(totalNetAmount, `the net value of order ${order}`).toBeTruthy();
	expect(transactionCurrency, `the currency of order ${order}`).toBeTruthy();

	await test.step(`VA02 shows order ${order} in date format ${formats.dateFormat} and decimal notation "${formats.decimalNotation}"`, async () => {
		await runTransaction(page, 'VA02');
		await field(page, 'VBAK-VBELN').fill(order);
		await pressKey(page, 'Enter');
		await expect(page.getByRoleSID('text', { name: 'VBAK-VBELN', sub: HEADER })).toHaveValue(order);
		await expect(page.getByRoleSID('textField', { name: 'VBKD-BSTDK', sub: HEADER })).toHaveValue(
			formats.date(REFERENCE_DATE)
		);
		await expect(page.getByRoleSID('text', { name: 'VBAK-NETWR', sub: HEADER })).toHaveValue(
			formats.amount(totalNetAmount!, transactionCurrency!)
		);
	});

	await test.step('a date typed in the same format is saved as that day', async () => {
		await page
			.getByRoleSID('textField', { name: 'VBKD-BSTDK', sub: HEADER })
			.fill(formats.date(NEW_REFERENCE_DATE));
		await pressKey(page, 'Control+S');
		// The success message names the order, in every logon language.
		await expectStatusBar(page, 'S', order);
		const saved = await orders
			.requestBuilder()
			.getByKey(order)
			.select(orders.schema.CUSTOMER_PURCHASE_ORDER_DATE)
			.execute(sapApi);
		expect(saved.customerPurchaseOrderDate?.clone().utc().format('YYYY-MM-DD')).toBe(
			NEW_REFERENCE_DATE
		);
	});
});
