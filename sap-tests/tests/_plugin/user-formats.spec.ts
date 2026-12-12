// KI-generiert, geprüft von: <Name>
// The user's SU01 formats (sap-plugin/user-formats.ts): how days, numbers and amounts are written
// for each date format and decimal notation, and how they are read from the launchpad's start-up
// service with the page's session.
import { createServer, type Server } from 'node:http';
import { BigNumber } from 'bignumber.js';
import { test, expect } from '../../sap-plugin';
import {
	currencyDecimals,
	parseStartUp,
	readUserFormats,
	startUpAddress,
	userFormats
} from '../../sap-plugin/user-formats';

const formats = (dateFormat: string, decimalNotation = 'X') =>
	userFormats({ dateFormat, decimalNotation });

test('a day in each Gregorian date format of SU01', () => {
	const written = ['1', '2', '3', '4', '5', '6'].map((key) => formats(key).date('2031-03-07'));
	expect(written).toEqual([
		'07.03.2031',
		'03/07/2031',
		'03-07-2031',
		'2031.03.07',
		'2031/03/07',
		'2031-03-07'
	]);
});

test('a day that is not one of the calendar is refused', () => {
	for (const day of ['2031-02-29', '2031-13-01', '07.03.2031', '2031-3-7'])
		expect(() => formats('1').date(day), day).toThrow(/not a day of the calendar/);
	expect(formats('1').date('2032-02-29')).toBe('29.02.2032');
});

test('date formats of other calendars and unknown keys are refused, with what to do', () => {
	expect(() => formats('7')).toThrow(/Japanese calendar.*format from 1 to 6/);
	expect(() => formats('C')).toThrow(/Iranian calendar/);
	expect(() => formats('0')).toThrow(/no date format of SU01/);
	expect(() => formats('1', 'Z')).toThrow(/no decimal notation of SU01/);
});

test('a number in each decimal notation of SU01, with its places', () => {
	expect(formats('1', ' ').number('1234567.891', 3)).toBe('1.234.567,891');
	expect(formats('1', 'X').number('1234567.8', 2)).toBe('1,234,567.80');
	expect(formats('1', 'Y').number('1234567', 2)).toBe('1 234 567,00');
	expect(formats('1', ' ').number('999', 0)).toBe('999');
	expect(formats('1', ' ').number('0.5', 1)).toBe('0,5');
	// A BigNumber, as the OData clients return Edm.Decimal, and trailing zeros SAP sends.
	expect(formats('1', ' ').number(new BigNumber('150935.13'), 2)).toBe('150.935,13');
	expect(formats('1', 'X').number('1000.500', 2)).toBe('1,000.50');
});

test('numbers the formats would write differently from SAP are refused', () => {
	expect(() => formats('1').number('-5', 2)).toThrow(/minus sign/);
	expect(() => formats('1').number('1e3', 0)).toThrow(/written with a point/);
	expect(() => formats('1').number('1.005', 2)).toThrow(/more than 2 places/);
	expect(() => formats('1').number('1', -1)).toThrow(/not a number of places/);
});

test('an amount has the places of its currency', () => {
	expect([currencyDecimals('JPY'), currencyDecimals('EUR'), currencyDecimals('KWD')]).toEqual([
		0, 2, 3
	]);
	expect(formats('1', ' ').amount('1234', 'JPY')).toBe('1.234');
	expect(formats('1', 'X').amount('1234.5', 'EUR')).toBe('1,234.50');
	expect(formats('1', 'Y').amount('1234.5', 'KWD')).toBe('1 234,500');
	expect(() => formats('1').amount('1234.5', 'JPY')).toThrow(/more than 0 places/);
});

test('the places are those of ISO 4217, also where the runtime knows others (CLDR)', () => {
	// Node's Intl gives HUF, IDR, COP and IQD no places; ISO 4217 gives 2, and IQD 3.
	expect(['HUF', 'IDR', 'COP', 'IQD', 'CLF', 'USD'].map(currencyDecimals)).toEqual([
		2, 2, 2, 3, 4, 2
	]);
	expect(formats('1', ' ').amount('1234', 'HUF')).toBe('1.234,00');
	expect(() => currencyDecimals('eur')).toThrow(/no currency code of ISO 4217/);
});

test('the start-up service\'s answer: an empty numberFormat is the notation " "', () => {
	const read = parseStartUp({ dateFormat: '1', numberFormat: '', language: 'DE', id: 'X' });
	expect([read.dateFormat, read.decimalNotation, read.language]).toEqual(['1', ' ', 'DE']);
	expect(parseStartUp({ dateFormat: '2', numberFormat: 'X' }).language).toBe('');
	expect(() => parseStartUp({ dateFormat: '1' })).toThrow(/"dateFormat" and "numberFormat"/);
	expect(() => parseStartUp('<html>')).toThrow(/"dateFormat" and "numberFormat"/);
});

test("the start-up service is asked on the system's host, in the client its address names", () => {
	expect(startUpAddress('https://s4.example.com/sap/bc/gui/sap/its/webgui?sap-client=100')).toBe(
		'https://s4.example.com/sap/bc/ui2/start_up?shellType=FLP&depth=0&sap-client=100'
	);
	expect(startUpAddress('https://s4.example.com/sap/bc/ui2/flp')).toBe(
		'https://s4.example.com/sap/bc/ui2/start_up?shellType=FLP&depth=0'
	);
	expect(() => startUpAddress(undefined)).toThrow(/no address \(SAP_URL\)/);
});

test.describe('reading the formats with the page', () => {
	let server: Server;
	let base = '';
	const cookies: (string | undefined)[] = [];

	test.beforeAll(async () => {
		server = createServer((request, response) => {
			const url = new URL(request.url ?? '/', 'http://localhost');
			cookies.push(request.headers.cookie);
			if (url.pathname === '/login')
				response.writeHead(200, { 'content-type': 'text/html' }).end('<form>Log On</form>');
			else if (url.pathname === '/denied') response.writeHead(401).end();
			else
				response
					.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
					.end(JSON.stringify({ dateFormat: '4', numberFormat: 'Y', language: 'EN' }));
		});
		await new Promise<void>((resolve) => {
			server.listen(0, '127.0.0.1', resolve);
		});
		const address = server.address();
		if (address === null || typeof address === 'string') throw new Error('The server has no port.');
		base = `http://127.0.0.1:${address.port}`;
	});
	test.afterAll(() => {
		server.close();
	});

	test("with the session of the page's browser context", async ({ page, context }) => {
		await context.addCookies([{ name: 'MYSAPSSO2', value: 'session', url: base }]);
		const read = await readUserFormats(page, startUpAddress(`${base}/sap/bc/ui2/flp`));
		expect(read.date('2031-03-07')).toBe('2031.03.07');
		expect(read.number('1234.5', 2)).toBe('1 234,50');
		expect(cookies.at(-1)).toContain('MYSAPSSO2=session');
	});

	test('a login page or a refusal is an error that says what to look at', async ({ page }) => {
		await expect(readUserFormats(page, `${base}/login`)).rejects.toThrow(
			/answered 200 with text\/html.*signed in to SAP/
		);
		await expect(readUserFormats(page, `${base}/denied`)).rejects.toThrow(/answered 401/);
	});
});
