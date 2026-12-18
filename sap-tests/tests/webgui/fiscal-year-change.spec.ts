// KI-generiert, geprüft von: <Name>
// The change of fiscal year: a G/L document posted on the last day of one fiscal year and one
// posted on the first day of the next each land in their own fiscal year and period, as FB03 shows
// them. Both days, their fiscal years and periods, the company code and the accounts come from the
// test data catalog (entry 'fiscal-year-change', test-data/catalog.ts), never from the day the test
// runs; without SAP_TEST_DATA, or without the entry, the test is skipped. These are real postings,
// which SAP cannot delete: the cleanup reverses each one with FB08 on its own posting day, so the
// test runs only in a test client with number ranges of its own. Each document carries a reference
// from `newReference()` as its header text. Document numbers start again in each fiscal year, so
// the test finds its document by number and header text, in the year it expects or the other one,
// and reverses it in the year it was found in; a number alone may be another document's. A
// document it could not find again stays, and a person finds it by the header text. The user of
// SAP_USERNAME needs authorization to post and reverse G/L documents in the company code.
// The posting, the search in FB03 and the reversal are the block "Post G/L document (F-02)"
// (blocks/r2r/gl-document.ts), written after the standard screens of F-02, FB03 and FB08 and not
// yet run on SAP: record the steps again if a field does not fit.
import { test, expect } from '../../sap-plugin';
import { field } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { postGlDocument } from '../../blocks/r2r/gl-document';

test('a G/L document on the last day of a fiscal year and one on the first day of the next land in their own fiscal year and period', async ({
	page,
	cleanup,
	testData
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const data = await testData('fiscal-year-change');
	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	const formats = await page.userFormats();

	for (const [name, posting, otherYear] of [
		['last day', data.lastDay, data.firstDay.fiscalYear],
		['first day', data.firstDay, data.lastDay.fiscalYear]
	] as const)
		await test.step(`posted on the ${name}, ${posting.day}: fiscal year ${posting.fiscalYear}, period ${posting.period}`, async () => {
			const posted = await postGlDocument(
				{ page, cleanup },
				{
					companyCode: data.companyCode,
					documentType: data.documentType,
					currency: data.currency,
					postingDay: posting.day,
					debitAccount: data.debitAccount,
					creditAccount: data.creditAccount,
					reversalReason: data.reversalReason,
					fiscalYears: [posting.fiscalYear, otherYear]
				}
			);
			expect(
				posted.fiscalYear,
				`document ${posted.documentNumber} (header text ${posted.headerText}): the fiscal year SAP put it in`
			).toBe(posting.fiscalYear);
			// FB03 shows the document found: its posting day and period.
			await expect(field(page, 'BKPF-GJAHR')).toHaveValue(posting.fiscalYear);
			await expect(field(page, 'BKPF-BUDAT')).toHaveValue(formats.date(posting.day));
			const period = await field(page, 'BKPF-MONAT').inputValue();
			expect(Number(period), `document ${posted.documentNumber}: the period`).toBe(posting.period);
		});
});
