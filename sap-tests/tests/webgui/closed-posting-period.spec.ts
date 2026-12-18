// KI-generiert, geprüft von: <Name>
// A closed posting period: F-02 refuses a G/L posting dated in a period that OB52 has closed, with
// an error that names the fiscal year, and stays on its first screen, so nothing can be posted.
// The same header dated in an open period goes on to the line item, so the refusal comes from the
// date and not from the company code, account or document type. Both dates are set in the test
// data catalog (entry 'posting-period-closed', test-data/catalog.ts), never taken from the day the
// test runs; without SAP_TEST_DATA, or without the entry, the test is skipped. The test never
// posts: it leaves F-02 on the line item, before an amount is entered. The user of SAP_USERNAME
// needs authorization for G/L postings in the company code. Written after F-02's standard screens
// and not yet run on SAP: record the steps again if a field does not fit.
import { test, expect } from '../../sap-plugin';
import { expectStatusBar, field, readStatusBar } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { enterGlPostingHeader } from '../../blocks/r2r/gl-document';

/** The amount of F-02's line item screen, which follows an accepted header. */
const LINE_ITEM_AMOUNT = 'BSEG-WRBTR';

test('F-02 refuses a G/L posting dated in a closed posting period, and takes one in an open period', async ({
	page,
	testData
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const data = await testData('posting-period-closed');
	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	/** F-02's first screen for a posting dated `postingDay`: only the date differs. */
	const header = (postingDay: string) => ({
		companyCode: data.companyCode,
		documentType: data.documentType,
		currency: data.currency,
		glAccount: data.glAccount,
		postingDay
	});

	await test.step(`dated ${data.closedDate}: an error naming fiscal year ${data.closedFiscalYear}`, async () => {
		await enterGlPostingHeader({ page }, header(data.closedDate));
		// The type holds in every logon language; of the text only the fiscal year SAP refuses.
		await expectStatusBar(page, 'E', new RegExp(`\\b${data.closedFiscalYear}\\b`));
		// Still the first screen: the posting cannot go on to a line item, let alone be posted.
		await expect(field(page, 'BKPF-BUDAT')).toBeVisible();
		await expect(field(page, LINE_ITEM_AMOUNT)).toHaveCount(0);
	});

	await test.step(`dated ${data.openDate}: the same header goes on to the line item`, async () => {
		await enterGlPostingHeader({ page }, header(data.openDate));
		await expect(field(page, LINE_ITEM_AMOUNT)).toBeVisible();
		expect((await readStatusBar(page)).type, 'no error for the open period').not.toBe('E');
	});
});
