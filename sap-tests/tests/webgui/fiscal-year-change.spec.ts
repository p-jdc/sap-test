// KI-generiert, geprüft von: <Name>
// The change of fiscal year: a G/L document posted on the last day of one fiscal year and one
// posted on the first day of the next each land in their own fiscal year and period, as FB03 shows
// them. Both days, their fiscal years and periods, the company code and the accounts come from the
// test data catalog (entry 'fiscal-year-change', test-data/catalog.ts), never from the day the test
// runs; without SAP_TEST_DATA, or without the entry, the test is skipped. These are real postings,
// which SAP cannot delete: the cleanup reverses each one with FB08 on its own posting day, so the
// test runs only in a test client with number ranges of its own. Each document carries a reference
// from `newReference()` as its header text, so a person can find one a broken run left behind. The
// user of SAP_USERNAME needs authorization to post and reverse G/L documents in the company code.
// Written after the standard screens of F-02, FB03 and FB08 and not yet run on SAP: record the
// steps again if a field does not fit.
import type { Page } from '@playwright/test';
import { test, expect, type Cleanup } from '../../sap-plugin';
import type { TestDataValue } from '../../test-data/catalog';
import {
	expectStatusBar,
	field,
	pressKey,
	readStatusBar,
	runTransaction
} from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { newReference } from '../../helpers/sales-order';

type FiscalYearChange = TestDataValue<'fiscal-year-change'>;
type PostingDay = FiscalYearChange['lastDay'];

/** Posting keys of a debit and a credit line on a G/L account, the same in every SAP system. */
const DEBIT = '40';
const CREDIT = '50';

/** The amount of each line: any amount does, the test checks where the document lands. */
const AMOUNT = '100';

/**
 * The document number from F-02's or FB08's success message ("Document 100000123 was posted in
 * company code 1010"): the one number in it that is not the company code, in any logon language.
 */
function documentNumber(text: string, companyCode: string) {
	const numbers = (text.match(/\d+/g) ?? []).filter((number) => number !== companyCode);
	expect(numbers, `one document number in "${text}"`).toHaveLength(1);
	return numbers[0];
}

/** Reverses a document with FB08 on its own posting day (the reason's), and waits for SAP's success. */
async function reverse(page: Page, data: FiscalYearChange, number: string, fiscalYear: string) {
	await runTransaction(page, 'FB08');
	await field(page, 'RF05A-BELNS').fill(number);
	await field(page, 'BKPF-BUKRS').fill(data.companyCode);
	await field(page, 'RF05A-GJAHS').fill(fiscalYear);
	await field(page, 'UF05A-STGRD').fill(data.reversalReason);
	await pressKey(page, 'Control+S');
	await expectStatusBar(page, 'S');
}

/**
 * Posts a G/L document on `posting.day` with F-02, one debit and one credit line, and returns its
 * number. Its reversal is registered before the save, so a run that fails after it still reverses
 * the document once its number is known.
 */
async function post(page: Page, data: FiscalYearChange, posting: PostingDay, cleanup: Cleanup) {
	const formats = await page.userFormats();
	const date = formats.date(posting.day);
	const amount = formats.amount(AMOUNT, data.currency);
	await runTransaction(page, 'F-02');
	await field(page, 'BKPF-BLDAT').fill(date);
	await field(page, 'BKPF-BUDAT').fill(date);
	await field(page, 'BKPF-BLART').fill(data.documentType);
	await field(page, 'BKPF-BUKRS').fill(data.companyCode);
	await field(page, 'BKPF-WAERS').fill(data.currency);
	await field(page, 'BKPF-BKTXT').fill(newReference());
	await field(page, 'RF05A-NEWBS').fill(DEBIT);
	await field(page, 'RF05A-NEWKO').fill(data.debitAccount);
	await pressKey(page, 'Enter');
	// The debit line, and the posting key and account of the credit line below it.
	await field(page, 'BSEG-WRBTR').fill(amount);
	await field(page, 'RF05A-NEWBS').fill(CREDIT);
	await field(page, 'RF05A-NEWKO').fill(data.creditAccount);
	await pressKey(page, 'Enter');
	await field(page, 'BSEG-WRBTR').fill(amount);

	const posted: { number?: string } = {};
	cleanup(`reverse the G/L document of ${posting.day}`, async () => {
		// Nothing to reverse when the save failed; a number SAP gave but the test could not read is
		// found by the header text.
		if (posted.number) await reverse(page, data, posted.number, posting.fiscalYear);
	});
	await pressKey(page, 'Control+S');
	await expectStatusBar(page, 'S');
	posted.number = documentNumber((await readStatusBar(page)).text, data.companyCode);
	return posted.number;
}

/** Opens the document in FB03 in `posting.fiscalYear` and checks where SAP put it. */
async function expectPostedIn(
	page: Page,
	data: FiscalYearChange,
	number: string,
	posting: PostingDay
) {
	const formats = await page.userFormats();
	await runTransaction(page, 'FB03');
	await field(page, 'RF05L-BELNR').fill(number);
	await field(page, 'RF05L-BUKRS').fill(data.companyCode);
	await field(page, 'RF05L-GJAHR').fill(posting.fiscalYear);
	await pressKey(page, 'Enter');
	// Found in that fiscal year at all is the first half; the header says the rest.
	await expect(field(page, 'BKPF-GJAHR')).toHaveValue(posting.fiscalYear);
	await expect(field(page, 'BKPF-BUDAT')).toHaveValue(formats.date(posting.day));
	const period = await field(page, 'BKPF-MONAT').inputValue();
	expect(Number(period), `document ${number}: the period`).toBe(posting.period);
}

test('a G/L document on the last day of a fiscal year and one on the first day of the next land in their own fiscal year and period', async ({
	page,
	cleanup,
	testData
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const data = testData('fiscal-year-change');
	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);

	for (const [name, posting] of [
		['last day', data.lastDay],
		['first day', data.firstDay]
	] as const)
		await test.step(`posted on the ${name}, ${posting.day}: fiscal year ${posting.fiscalYear}, period ${posting.period}`, async () => {
			const number = await post(page, data, posting, cleanup);
			await expectPostedIn(page, data, number, posting);
		});
});
