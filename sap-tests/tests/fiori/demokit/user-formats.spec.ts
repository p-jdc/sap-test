// KI-generiert, geprüft von: <Name>
// The user's SU01 date format and decimal notation in Fiori, on SAP's public UI5 demo kit app
// "Order Browser" (mock server); needs internet access. The launchpad hands both to UI5 from the
// start-up service; here the address does, with the same keys. The app then writes the order date
// and the total the way `userFormats` (sap-plugin) says SAP writes them for that user, whatever the
// language: German formats for an English user, American ones for a German user.
import { test, expect, userFormats } from '../../../sap-plugin';
import { title } from '../../../helpers/fiori';

const ORDER_BROWSER_URL =
	'https://ui5.sap.com/test-resources/sap/m/demokit/orderbrowser/webapp/test/mockServer.html';

// Static mock data shipped with the demo (localService/mockdata). The order date is midnight in
// Central Europe (22:00 UTC the day before), so the browser runs there: in UTC or further west it
// would be the day before.
const ORDER = 'Order 7918';
const ORDER_DATE = '2016-09-18';
const TOTAL = '150935.13';
const CURRENCY = 'EUR';

/** Every date format of SU01's Gregorian calendar, each decimal notation twice. */
const SETTINGS = [
	{ dateFormat: '1', decimalNotation: ' ', language: 'en' },
	{ dateFormat: '2', decimalNotation: 'X', language: 'de' },
	{ dateFormat: '3', decimalNotation: 'Y', language: 'en' },
	{ dateFormat: '4', decimalNotation: ' ', language: 'en' },
	{ dateFormat: '5', decimalNotation: 'X', language: 'en' },
	{ dateFormat: '6', decimalNotation: 'Y', language: 'de' }
];

test.use({ timezoneId: 'Europe/Berlin' });

for (const settings of SETTINGS) {
	const { dateFormat, decimalNotation, language } = settings;
	test(`demo kit: date format ${dateFormat} and decimal notation "${decimalNotation}" in ${language}, as SU01 writes them`, async ({
		page
	}) => {
		const formats = userFormats(settings);
		const url = new URL(ORDER_BROWSER_URL);
		// The parameters the launchpad's settings become in UI5.
		url.searchParams.set('sap-ui-language', language);
		url.searchParams.set('sap-ui-legacy-date-format', dateFormat);
		url.searchParams.set('sap-ui-legacy-number-format', decimalNotation);
		await page.goto(url.href);

		await page.getByRoleUI5('ObjectListItem', { title: ORDER }).click();
		await expect(title(page, ORDER)).toBeVisible();
		await expect(
			page.getByRoleUI5(
				'ObjectAttribute',
				{ title: 'Ordered', text: formats.date(ORDER_DATE) },
				{ exact: true }
			)
		).toBeVisible();
		await expect(
			page.getByRoleUI5(
				'ObjectNumber',
				{ number: formats.amount(TOTAL, CURRENCY), unit: CURRENCY },
				{ exact: true }
			)
		).toBeVisible();
	});
}
