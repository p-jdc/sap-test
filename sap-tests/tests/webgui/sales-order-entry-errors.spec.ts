// KI-generiert, geprüft von: <Name>
// Entry checks of VA01, the first step of the sales chain in WebGUI: a required entry left empty
// and a value SAP does not know each get an error in the status bar, and VA01 does not go on. The
// first screen without an order type stays where it is; with the order type of an existing order
// it goes on to the overview. There a sold-to party that no customer has gets an error, and the
// customer of that order is then taken. The codes come from the newest order the tests copy from
// (findOrderTemplate, over API_SALES_ORDER_SRV); the made-up sold-to party is checked against the
// customer master (API_BUSINESS_PARTNER) first. SAP_API_* must therefore point at the same system
// and client as SAP_URL. WebGUI's data of the status bar has no message number, so the test checks
// the type, which holds in every logon language. The user signs in in English: the API returns
// the order type's key (OR), and VA01 takes it in the user's language (TA in German). The test
// never saves: it leaves VA01 before an item is entered. Written after VA01's standard screens and
// not yet run on SAP: record the steps again if a field does not fit.
import { randomBytes } from 'node:crypto';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { test, expect, type Page } from '../../sap-plugin/odata';
import type { SapApiFixtures } from '../../sap-plugin/odata';
import {
	expectStatusBar,
	field,
	pressKey,
	readStatusBar,
	runTransaction
} from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { findOrderTemplate } from '../../helpers/sales-order';

/** The order type on VA01's first screen, a required entry. */
const ORDER_TYPE = 'VBAK-AUART';

/** The sold-to party in the header of VA01's overview screen. */
const soldTo = (page: Page) =>
	page.getByRoleSID('textField', {
		name: 'KUAGV-KUNNR',
		sub: 'usr/subSUBSCREEN_HEADER:SAPMV45A:4021/subPART-SUB:SAPMV45A:4701'
	});

/** A customer number no customer has: made up, and checked against the customer master. */
async function unknownCustomer(client: SapApiFixtures['businessPartner'], sapApi: HttpDestination) {
	const customer = `PW${randomBytes(4).toString('hex').toUpperCase()}`;
	const { customerApi: customers } = client;
	const found = await customers
		.requestBuilder()
		.getAll()
		.select(customers.schema.CUSTOMER)
		.filter(customers.schema.CUSTOMER.equals(customer))
		.execute(sapApi);
	expect(found, `the customer master has no customer ${customer}`).toHaveLength(0);
	return customer;
}

test.use({ user: { role: 'sales', language: 'EN' } });

test('VA01: an empty order type and a sold-to party that does not exist get an error', async ({
	page,
	sapApi,
	salesOrder,
	businessPartner
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const template = await findOrderTemplate(salesOrder, sapApi);
	const unknown = await unknownCustomer(businessPartner, sapApi);
	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);

	await test.step('without an order type, the first screen gets an error and stays', async () => {
		await runTransaction(page, 'VA01');
		// Emptied: a user parameter (AAT) may fill in an order type.
		await field(page, ORDER_TYPE).fill('');
		await field(page, 'VBAK-VKORG').fill(template.salesOrganization);
		await field(page, 'VBAK-VTWEG').fill(template.distributionChannel);
		await field(page, 'VBAK-SPART').fill(template.organizationDivision);
		await pressKey(page, 'Enter');
		await expectStatusBar(page, 'E');
		await expect(field(page, ORDER_TYPE)).toBeVisible();
		await expect(soldTo(page)).toHaveCount(0);
	});

	await test.step(`with order type ${template.salesOrderType}, the same screen goes on to the overview`, async () => {
		// Without this, the error above could come from the sales area.
		await field(page, ORDER_TYPE).fill(template.salesOrderType);
		await pressKey(page, 'Enter');
		await expect(soldTo(page)).toBeVisible();
		expect((await readStatusBar(page)).type, 'no error for the order type').not.toBe('E');
	});

	await test.step(`sold-to party ${unknown}, which does not exist, gets an error`, async () => {
		await soldTo(page).fill(unknown);
		await pressKey(page, 'Enter');
		await expectStatusBar(page, 'E');
	});

	await test.step(`sold-to party ${template.soldToParty} is taken`, async () => {
		// Without this, the error above could come from the sales area or the order type.
		await soldTo(page).fill(template.soldToParty);
		await pressKey(page, 'Enter');
		// The type only: VA01 may show the number differently (leading zeros) than the API sends it.
		expect((await readStatusBar(page)).type, 'no error for the sold-to party').not.toBe('E');
	});
});
