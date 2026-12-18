// Blocks for G/L documents in WebGUI: post one with F-02, find it with FB03, reverse it with FB08,
// and enter only the header of a posting (for a check that SAP refuses it). Dates and amounts are
// typed in the user's formats (page.userFormats()). Written after the standard screens of F-02,
// FB03 and FB08 and not yet run on SAP: record the steps again if a field does not fit.
import { z } from 'zod';
import { block } from '../../sap-plugin/block';
import type { Cleanup, Page } from '../../sap-plugin';
import {
	documentNumber,
	expectStatusBar,
	field,
	pressKey,
	readStatusBar,
	runTransaction
} from '../../helpers/webgui';
import { newReference } from '../../helpers/sales-order';

/** Posting keys of a debit and a credit line on a G/L account, the same in every SAP system. */
const DEBIT = '40';
const CREDIT = '50';

const code = z.string().trim().min(1);
const day = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'a day as YYYY-MM-DD')
	.describe('Posting and document date, as YYYY-MM-DD');
const year = z.string().regex(/^\d{4}$/, 'a year of four digits');

const header = {
	companyCode: code.describe('Company code'),
	documentType: code.describe('Document type, such as SA'),
	currency: code.describe('Document currency, such as EUR')
};

/** The fiscal year of `years` in which FB03 shows the document, or undefined in none. */
async function fiscalYearOf(
	page: Page,
	{
		documentNumber: number,
		companyCode,
		headerText,
		fiscalYears
	}: {
		documentNumber: string;
		companyCode: string;
		headerText: string;
		fiscalYears: string[];
	}
) {
	for (const fiscalYear of fiscalYears) {
		await runTransaction(page, 'FB03');
		await field(page, 'RF05L-BELNR').fill(number);
		await field(page, 'RF05L-BUKRS').fill(companyCode);
		await field(page, 'RF05L-GJAHR').fill(fiscalYear);
		await pressKey(page, 'Enter');
		// No such document in that year: SAP answers with an error and stays on the first screen.
		if ((await readStatusBar(page)).type === 'E') continue;
		if ((await field(page, 'BKPF-BKTXT').inputValue()) === headerText) return fiscalYear;
	}
	return undefined;
}

/** Reverses a document with FB08 on its own posting day, and waits for SAP's success. */
async function reverse(
	page: Page,
	given: { documentNumber: string; companyCode: string; fiscalYear: string; reversalReason: string }
) {
	await runTransaction(page, 'FB08');
	await field(page, 'RF05A-BELNS').fill(given.documentNumber);
	await field(page, 'BKPF-BUKRS').fill(given.companyCode);
	await field(page, 'RF05A-GJAHS').fill(given.fiscalYear);
	await field(page, 'UF05A-STGRD').fill(given.reversalReason);
	await pressKey(page, 'Control+S');
	await expectStatusBar(page, 'S');
}

/** The calendar year of `day` and the years either side: where a fiscal year can start. */
const yearsAround = (isoDay: string) => {
	const calendar = Number(isoDay.slice(0, 4));
	return [calendar, calendar + 1, calendar - 1].map(String);
};

const reversalReason = code.describe(
	"Reversal reason that reverses on the document's own posting day, as FB08 asks for it"
);
const fiscalYears = z
	.array(year)
	.min(1)
	.optional()
	.describe(
		'The fiscal years to look for the document in, in this order. Leave it empty for the calendar year of the posting day and the years either side.'
	);

export const postGlDocument = block(
	{
		name: 'Post G/L document (F-02)',
		description:
			"Posts a G/L document with F-02: one debit and one credit line of the same amount, with a header text no other test uses. Reads the number from SAP's success message and finds the document again in FB03 by number and header text, which shows the fiscal year SAP put it in; FB03 stays on the document. Reverses it with FB08 after the test, in the fiscal year it was found in. A real posting: run it only in a test client with number ranges of its own.",
		process: 'r2r',
		system: 'sap',
		channel: 'webgui',
		inputs: z.object({
			...header,
			postingDay: day,
			debitAccount: code.describe('G/L account of the debit line'),
			creditAccount: code.describe('G/L account of the credit line'),
			amount: z
				.string()
				.regex(/^\d+(\.\d+)?$/, 'an amount such as 100 or 12.50')
				.default('100')
				.describe('Amount of each line, with a point for decimals'),
			headerText: code
				.max(25)
				.optional()
				.describe('Header text to find the document by. Leave it empty for a new one (PW-…).'),
			reversalReason,
			fiscalYears
		}),
		outputs: z.object({
			documentNumber: code.describe('The number SAP gave the document'),
			headerText: code.describe('Its header text'),
			fiscalYear: year
				.optional()
				.describe('The fiscal year FB03 found it in; empty when it was found in none')
		})
	},
	async ({ page, cleanup }: { page: Page; cleanup: Cleanup }, given) => {
		const headerText = given.headerText ?? newReference();
		const posted: { number?: string; fiscalYear?: string } = {};
		// Registered before the save, so a run that fails after it still reverses the document, in
		// the year it was found in: only this run's document, never another of that number.
		cleanup(`reverse the G/L document ${headerText} of ${given.postingDay}`, async () => {
			if (posted.number && posted.fiscalYear)
				await reverse(page, {
					documentNumber: posted.number,
					companyCode: given.companyCode,
					fiscalYear: posted.fiscalYear,
					reversalReason: given.reversalReason
				});
		});
		const formats = await page.userFormats();
		const date = formats.date(given.postingDay);
		const amount = formats.amount(given.amount, given.currency);
		await runTransaction(page, 'F-02');
		await field(page, 'BKPF-BLDAT').fill(date);
		await field(page, 'BKPF-BUDAT').fill(date);
		await field(page, 'BKPF-BLART').fill(given.documentType);
		await field(page, 'BKPF-BUKRS').fill(given.companyCode);
		await field(page, 'BKPF-WAERS').fill(given.currency);
		await field(page, 'BKPF-BKTXT').fill(headerText);
		await field(page, 'RF05A-NEWBS').fill(DEBIT);
		await field(page, 'RF05A-NEWKO').fill(given.debitAccount);
		await pressKey(page, 'Enter');
		// The debit line, and the posting key and account of the credit line below it.
		await field(page, 'BSEG-WRBTR').fill(amount);
		await field(page, 'RF05A-NEWBS').fill(CREDIT);
		await field(page, 'RF05A-NEWKO').fill(given.creditAccount);
		await pressKey(page, 'Enter');
		await field(page, 'BSEG-WRBTR').fill(amount);
		await pressKey(page, 'Control+S');
		await expectStatusBar(page, 'S');
		posted.number = documentNumber((await readStatusBar(page)).text, given.companyCode);
		posted.fiscalYear = await fiscalYearOf(page, {
			documentNumber: posted.number,
			companyCode: given.companyCode,
			headerText,
			fiscalYears: given.fiscalYears ?? yearsAround(given.postingDay)
		});
		return { documentNumber: posted.number, headerText, fiscalYear: posted.fiscalYear };
	}
);

export const findGlDocument = block(
	{
		name: 'Find G/L document (FB03)',
		description:
			'Opens a G/L document in FB03 in each of the given fiscal years until one shows it with the given header text: document numbers start again each fiscal year, so a number alone may be another document. FB03 stays on the document found.',
		process: 'r2r',
		system: 'sap',
		channel: 'webgui',
		inputs: z.object({
			documentNumber: code.describe('Document number'),
			companyCode: code.describe('Company code'),
			headerText: code.describe('Header text the document must have'),
			fiscalYears: z.array(year).min(1).describe('The fiscal years to look in, in this order')
		}),
		outputs: z.object({
			fiscalYear: year.optional().describe('The fiscal year it was found in; empty when in none')
		})
	},
	async ({ page }: { page: Page }, given) => ({ fiscalYear: await fiscalYearOf(page, given) })
);

export const reverseGlDocument = block(
	{
		name: 'Reverse G/L document (FB08)',
		description: "Reverses a G/L document with FB08 and waits for SAP's success message.",
		process: 'r2r',
		system: 'sap',
		channel: 'webgui',
		inputs: z.object({
			documentNumber: code.describe('Document number'),
			companyCode: code.describe('Company code'),
			fiscalYear: year.describe('Fiscal year of the document'),
			reversalReason
		}),
		outputs: z.object({})
	},
	async ({ page }: { page: Page }, given) => {
		await reverse(page, given);
		return {};
	}
);

export const enterGlPostingHeader = block(
	{
		name: 'Enter G/L posting header (F-02)',
		description:
			"Fills F-02's first screen for a posting with one debit line on a G/L account, and presses Enter. Posts nothing: SAP either goes on to the line item (BSEG-WRBTR) or stays on the first screen with an error, which the test then checks.",
		process: 'r2r',
		system: 'sap',
		channel: 'webgui',
		inputs: z.object({
			...header,
			postingDay: day,
			glAccount: code.describe('G/L account of the debit line')
		}),
		outputs: z.object({})
	},
	async ({ page }: { page: Page }, given) => {
		const date = (await page.userFormats()).date(given.postingDay);
		await runTransaction(page, 'F-02');
		await field(page, 'BKPF-BLDAT').fill(date);
		await field(page, 'BKPF-BUDAT').fill(date);
		await field(page, 'BKPF-BLART').fill(given.documentType);
		await field(page, 'BKPF-BUKRS').fill(given.companyCode);
		await field(page, 'BKPF-WAERS').fill(given.currency);
		await field(page, 'RF05A-NEWBS').fill(DEBIT);
		await field(page, 'RF05A-NEWKO').fill(given.glAccount);
		await pressKey(page, 'Enter');
		return {};
	}
);
