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
// Written after the standard screens of F-02, FB03 and FB08 and not yet run on SAP: record the
// steps again if a field does not fit.
import type { Page } from '@playwright/test';
import { test, expect } from '../../sap-plugin';
import type { TestDataValue } from '../../test-data/catalog';
import {
	documentNumber,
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
 * Posts a G/L document on `posting.day` with F-02, one debit and one credit line with `reference`
 * as header text, and returns its number from SAP's success message.
 */
async function post(page: Page, data: FiscalYearChange, posting: PostingDay, reference: string) {
	const formats = await page.userFormats();
	const date = formats.date(posting.day);
	const amount = formats.amount(AMOUNT, data.currency);
	await runTransaction(page, 'F-02');
	await field(page, 'BKPF-BLDAT').fill(date);
	await field(page, 'BKPF-BUDAT').fill(date);
	await field(page, 'BKPF-BLART').fill(data.documentType);
	await field(page, 'BKPF-BUKRS').fill(data.companyCode);
	await field(page, 'BKPF-WAERS').fill(data.currency);
	await field(page, 'BKPF-BKTXT').fill(reference);
	await field(page, 'RF05A-NEWBS').fill(DEBIT);
	await field(page, 'RF05A-NEWKO').fill(data.debitAccount);
	await pressKey(page, 'Enter');
	// The debit line, and the posting key and account of the credit line below it.
	await field(page, 'BSEG-WRBTR').fill(amount);
	await field(page, 'RF05A-NEWBS').fill(CREDIT);
	await field(page, 'RF05A-NEWKO').fill(data.creditAccount);
	await pressKey(page, 'Enter');
	await field(page, 'BSEG-WRBTR').fill(amount);
	await pressKey(page, 'Control+S');
	await expectStatusBar(page, 'S');
	return documentNumber((await readStatusBar(page)).text, data.companyCode);
}

/**
 * The fiscal year of `years` in which FB03 shows document `number` with `reference` as header
 * text, or undefined when in none. FB03 stays on the document found.
 */
async function fiscalYearOf(
	page: Page,
	data: FiscalYearChange,
	number: string,
	reference: string,
	years: string[]
) {
	for (const year of years) {
		await runTransaction(page, 'FB03');
		await field(page, 'RF05L-BELNR').fill(number);
		await field(page, 'RF05L-BUKRS').fill(data.companyCode);
		await field(page, 'RF05L-GJAHR').fill(year);
		await pressKey(page, 'Enter');
		// No such document in that year: SAP answers with an error and stays on the first screen.
		if ((await readStatusBar(page)).type === 'E') continue;
		if ((await field(page, 'BKPF-BKTXT').inputValue()) === reference) return year;
	}
	return undefined;
}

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
			const reference = newReference();
			const posted: { number?: string; fiscalYear?: string } = {};
			// Registered before the save, so a run that fails after it still reverses the document,
			// in the year it was found in: only this run's document, never another of that number.
			cleanup(`reverse the G/L document ${reference} of ${posting.day}`, async () => {
				if (posted.number && posted.fiscalYear)
					await reverse(page, data, posted.number, posted.fiscalYear);
			});
			posted.number = await post(page, data, posting, reference);
			posted.fiscalYear = await fiscalYearOf(page, data, posted.number, reference, [
				posting.fiscalYear,
				otherYear
			]);
			expect(
				posted.fiscalYear,
				`document ${posted.number} (header text ${reference}): the fiscal year SAP put it in`
			).toBe(posting.fiscalYear);
			// FB03 shows the document found: its posting day and period.
			await expect(field(page, 'BKPF-GJAHR')).toHaveValue(posting.fiscalYear);
			await expect(field(page, 'BKPF-BUDAT')).toHaveValue(formats.date(posting.day));
			const period = await field(page, 'BKPF-MONAT').inputValue();
			expect(Number(period), `document ${posted.number}: the period`).toBe(posting.period);
		});
});
