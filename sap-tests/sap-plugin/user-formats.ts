// The date format and decimal notation a user has in SU01 (Defaults), the way SAP shows and reads
// dates and numbers for them: in WebGUI, and in Fiori, which gets them from the launchpad
// (sap-ui-abap-date-format and sap-ui-abap-number-format). They come from the launchpad's start-up
// service, which answers with the settings of the user it is called as. A test reads them with
// `page.userFormats()` and writes what it types and expects with them, so it holds for every test
// user, whatever their settings.
import type { Page } from '@playwright/test';
import { z } from 'zod';

/** The launchpad's start-up service, as the launchpad calls it, without targets and groups. */
export const START_UP = '/sap/bc/ui2/start_up?shellType=FLP&depth=0';

/** SU01's date formats of the Gregorian calendar, by their key. */
export const DATE_FORMATS = {
	'1': 'DD.MM.YYYY',
	'2': 'MM/DD/YYYY',
	'3': 'MM-DD-YYYY',
	'4': 'YYYY.MM.DD',
	'5': 'YYYY/MM/DD',
	'6': 'YYYY-MM-DD'
} as const;
export type DateFormat = keyof typeof DATE_FORMATS;

/**
 * SU01's other date formats: other calendars, which WebGUI and UI5 do not write alike (WebGUI
 * "H28.09.18", UI5 "Heisei28.09.18" for the same day).
 */
const OTHER_CALENDARS: Record<string, string> = {
	'7': 'the Japanese calendar',
	'8': 'the Japanese calendar',
	'9': 'the Japanese calendar',
	A: 'the Islamic calendar',
	B: 'the Islamic calendar',
	C: 'the Iranian calendar'
};

/** SU01's decimal notations, by their key: " " 1.234.567,89, "X" 1,234,567.89, "Y" 1 234 567,89. */
export const DECIMAL_NOTATIONS = {
	' ': { group: '.', decimal: ',' },
	X: { group: ',', decimal: '.' },
	Y: { group: ' ', decimal: ',' }
} as const;
export type DecimalNotation = keyof typeof DECIMAL_NOTATIONS;

/** A decimal number: its text ("1234.5") or a BigNumber, as the OData clients return amounts. */
export type DecimalValue = string | { toFixed(): string };

export interface UserFormats {
	/** SU01's key of the date format, "1" to "6". */
	dateFormat: DateFormat;
	/** SU01's key of the decimal notation: " ", "X" or "Y". */
	decimalNotation: DecimalNotation;
	/** The logon language as SAP names it ("EN", "DE"), or "" when the service names none. */
	language: string;
	/** A day (YYYY-MM-DD) as the user sees and types it: "17.03.2031" with format 1. */
	date(day: string): string;
	/**
	 * A number with `decimals` places as the user sees and types it: "1.234,50" for ("1234.5", 2)
	 * with notation " ". Not below zero: WebGUI writes the minus after the number, UI5 before it.
	 */
	number(value: DecimalValue, decimals: number): string;
	/** An amount with the places of its currency (`currencyDecimals`): "1.234" for JPY. */
	amount(value: DecimalValue, currency: string): string;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** A day of the calendar as YYYY-MM-DD, or an error that says what is wrong with it. */
function dayParts(day: string): { year: string; month: string; dayOfMonth: string } {
	const match = DAY.exec(day);
	const time = Date.parse(`${day}T00:00:00Z`);
	if (!match || Number.isNaN(time) || !new Date(time).toISOString().startsWith(day))
		throw new Error(`"${day}" is not a day of the calendar as YYYY-MM-DD.`);
	const [, year = '', month = '', dayOfMonth = ''] = match;
	return { year, month, dayOfMonth };
}

/**
 * The currencies of ISO 4217 with other than 2 places (its list of minor units). Not Intl: it
 * has the places of CLDR, which differ for some (Node gives HUF and IQD none, ISO 2 and 3).
 */
const ISO_PLACES: Readonly<Record<string, number>> = {
	...Object.fromEntries(
		[
			'BIF',
			'CLP',
			'DJF',
			'GNF',
			'ISK',
			'JPY',
			'KMF',
			'KRW',
			'PYG',
			'RWF',
			'UGX',
			'UYI',
			'VND',
			'VUV',
			'XAF',
			'XOF',
			'XPF'
		].map((code) => [code, 0])
	),
	...Object.fromEntries(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'].map((code) => [code, 3])),
	CLF: 4,
	UYW: 4
};

/**
 * The places a currency has: those of ISO 4217 (JPY 0, EUR 2, KWD 3), which SAP's table TCURX
 * follows for most currencies. A currency TCURX gives other places is not covered.
 */
export function currencyDecimals(currency: string): number {
	if (!/^[A-Z]{3}$/.test(currency))
		throw new Error(`"${currency}" is no currency code of ISO 4217 (three capital letters).`);
	return ISO_PLACES[currency] ?? 2;
}

const isDateFormat = (key: string): key is DateFormat => Object.hasOwn(DATE_FORMATS, key);
const isDecimalNotation = (key: string): key is DecimalNotation =>
	Object.hasOwn(DECIMAL_NOTATIONS, key);

/** The formats of these SU01 keys. An unknown key, or one of another calendar, is an error. */
export function userFormats(settings: {
	dateFormat: string;
	decimalNotation: string;
	language?: string;
}): UserFormats {
	const { dateFormat, decimalNotation, language = '' } = settings;
	if (!isDateFormat(dateFormat)) {
		const calendar = OTHER_CALENDARS[dateFormat];
		throw new Error(
			calendar
				? `The user's date format ${dateFormat} (SU01, Defaults) is one of ${calendar}, which the tests do not write: give the test user a format from 1 to 6.`
				: `"${dateFormat}" is no date format of SU01 (1 to 6, 7 to C for other calendars).`
		);
	}
	if (!isDecimalNotation(decimalNotation))
		throw new Error(`"${decimalNotation}" is no decimal notation of SU01 (" ", "X" or "Y").`);
	const pattern = DATE_FORMATS[dateFormat];
	const { group, decimal } = DECIMAL_NOTATIONS[decimalNotation];

	const number = (value: DecimalValue, decimals: number) => {
		const text = typeof value === 'string' ? value : value.toFixed();
		const match = DECIMAL.exec(text);
		if (!match)
			throw new Error(
				`"${text}" is not a number of zero or more written with a point ("1234.5"): WebGUI and UI5 write a minus sign in different places.`
			);
		const [, whole = '', places = ''] = match;
		if (!Number.isInteger(decimals) || decimals < 0)
			throw new Error(`${decimals} is not a number of places.`);
		if (places.replace(/0+$/, '').length > decimals)
			throw new Error(`"${text}" has more than ${decimals} places; SAP would round it.`);
		const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
		return decimals === 0
			? grouped
			: `${grouped}${decimal}${places.slice(0, decimals).padEnd(decimals, '0')}`;
	};

	return {
		dateFormat,
		decimalNotation,
		language,
		date(day) {
			const { year, month, dayOfMonth } = dayParts(day);
			return pattern.replace('YYYY', year).replace('MM', month).replace('DD', dayOfMonth);
		},
		number,
		amount: (value, currency) => number(value, currencyDecimals(currency))
	};
}

/** What the start-up service answers about the user's formats; the rest of its answer is left. */
const StartUp = z.object({
	dateFormat: z.string(),
	numberFormat: z.string(),
	language: z.string().optional()
});

/** The formats from the start-up service's answer: `dateFormat`, `numberFormat` ("" for " "). */
export function parseStartUp(body: unknown): UserFormats {
	const parsed = StartUp.safeParse(body);
	if (!parsed.success)
		throw new Error(
			'The start-up service answered without the user\'s "dateFormat" and "numberFormat".'
		);
	const { dateFormat, numberFormat, language } = parsed.data;
	return userFormats({
		dateFormat,
		// The launchpad reads "" as " ", the key of 1.234.567,89.
		decimalNotation: numberFormat === '' ? ' ' : numberFormat,
		...(language === undefined ? {} : { language })
	});
}

/**
 * The start-up service on the host of `base`, the system's address, in the client `base` names.
 * The caller puts the client of systems.json over it.
 */
export function startUpAddress(base: string | undefined): string {
	if (!base || !URL.canParse(base))
		throw new Error(
			"page.userFormats(): the test's system has no address (SAP_URL) to ask for the user's settings."
		);
	const url = new URL(START_UP, base);
	const client = new URL(base).searchParams.get('sap-client');
	if (client) url.searchParams.set('sap-client', client);
	return url.href;
}

/**
 * Asks the start-up service at `address` for the formats of the user the page is signed in as:
 * the request goes with the cookies of the page's browser context, so with its SAP session.
 */
export async function readUserFormats(page: Page, address: string): Promise<UserFormats> {
	const response = await page.request.get(address, {
		headers: { accept: 'application/json' },
		failOnStatusCode: false
	});
	const type = response.headers()['content-type'] ?? '';
	if (!response.ok() || !type.includes('json'))
		throw new Error(
			`page.userFormats(): the launchpad's start-up service (${new URL(address).pathname}) answered ${response.status()} with ${type || 'no content type'}, not the user's settings. Is the page signed in to SAP, and does the system run the launchpad?`
		);
	return parseStartUp(await response.json());
}
