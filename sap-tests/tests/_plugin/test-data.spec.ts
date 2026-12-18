// Checks the test data catalog (test-data/catalog.ts, sap-plugin/test-data.ts): which file
// SAP_TEST_DATA names, how a file is checked against the catalog, when a test is skipped, and when
// its data is looked up in SAP instead (sap-plugin/test-data-lookup.ts, test-data/lookups.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from '../../sap-plugin';
import { catalog } from '../../test-data/catalog';
import { lookups } from '../../test-data/lookups';
import { signInSystems } from '../../sap-plugin/systems';
import {
	checked,
	chooseTestData,
	lookUpTestData,
	noLookUpForOwnFile
} from '../../sap-plugin/test-data-lookup';
import {
	currentTestData,
	lookup,
	parseTestData,
	TEST_DATA_DIR,
	testDataFile,
	testDataInFile,
	testDataSetting
} from '../../sap-plugin/test-data';

const blocked = {
	customer: 'C1',
	salesOrganization: '1010',
	distributionChannel: '10',
	division: '00'
};

test('example.json has made-up values for every catalog entry', () => {
	const file = join(TEST_DATA_DIR, 'example.json');
	const data = parseTestData(readFileSync(file, 'utf8'), file);
	expect(new Set(Object.keys(data))).toEqual(new Set(Object.keys(catalog)));
});

test('every catalog entry has a description to set the data up from', () => {
	for (const [key, { description }] of Object.entries(catalog))
		expect(description.length, key).toBeGreaterThan(30);
});

test('SAP_TEST_DATA is a name in test-data or an absolute path to a .json file', () => {
	expect(testDataFile(undefined)).toBeUndefined();
	expect(testDataFile('  ')).toBeUndefined();
	expect(testDataFile('qas-100', '/data')).toBe(join('/data', 'qas-100.json'));
	expect(testDataFile('/etc/sap-test/qas-100.json')).toBe('/etc/sap-test/qas-100.json');
	for (const wrong of ['../secrets', 'QAS', 'qas-100.json', 'dir/qas', '/etc/passwd'])
		expect(() => testDataFile(wrong), wrong).toThrow(/or SAP_TEST_DATA\) must be/);
	for (const example of ['example', join(TEST_DATA_DIR, 'example.json')])
		expect(() => testDataFile(example), example).toThrow(/made-up values/);
});

test('a file with part of the catalog is read; keys and fields outside it are refused', () => {
	expect(parseTestData(JSON.stringify({ 'customer-blocked': blocked }), 'f.json')).toEqual({
		'customer-blocked': blocked
	});
	expect(parseTestData(JSON.stringify({ $comment: 'notes' }), 'f.json')).toEqual({});

	expect(() => parseTestData(JSON.stringify({ 'customer-blokced': blocked }), 'f.json')).toThrow(
		/f\.json does not match test-data\/catalog\.ts:[\s\S]*customer-blokced/
	);
	expect(() =>
		parseTestData(JSON.stringify({ 'customer-blocked': { ...blocked, plant: '1' } }), 'f.json')
	).toThrow(/plant/);
	expect(() =>
		parseTestData(
			JSON.stringify({ 'material-no-stock': { material: ' ', plant: '1010' } }),
			'f.json'
		)
	).toThrow(/material-no-stock\.material/);
	const price = {
		customer: 'C',
		salesOrganization: '1010',
		distributionChannel: '10',
		division: '00',
		material: 'M',
		unit: 'PC',
		conditionType: 'PPR0'
	};
	for (const validTo of ['2030-02-31', '2030-13-01', '31.12.2030'])
		expect(
			() =>
				parseTestData(
					JSON.stringify({ 'material-price-valid-until': { ...price, validTo } }),
					'f.json'
				),
			validTo
		).toThrow(/material-price-valid-until\.validTo/);
	expect(
		parseTestData(
			JSON.stringify({ 'material-price-valid-until': { ...price, validTo: '2032-02-29' } }),
			'f.json'
		)['material-price-valid-until']?.validTo
	).toBe('2032-02-29');
	expect(() => parseTestData('{ "customer-blocked": ', 'f.json')).toThrow(
		/f\.json is not valid JSON/
	);
});

/** Reads a file with only this 'order-alternative-unit' entry. */
const readAlternativeUnit = (value: object) =>
	parseTestData(JSON.stringify({ 'order-alternative-unit': value }), 'f.json');

test('an order in an alternative unit needs another unit than the base unit and a whole factor', () => {
	const units = {
		...blocked,
		material: 'M',
		baseUnit: 'PC',
		salesUnit: 'CS',
		numerator: 12,
		denominator: 1
	};
	expect(readAlternativeUnit(units)['order-alternative-unit']?.numerator).toBe(12);
	// The base unit as sales unit would convert by 1 and test no conversion.
	expect(() => readAlternativeUnit({ ...units, salesUnit: 'PC' })).toThrow(
		/order-alternative-unit\.salesUnit: a unit other than the base unit/
	);
	for (const numerator of [0, -12, 1.5, '12'])
		expect(() => readAlternativeUnit({ ...units, numerator }), String(numerator)).toThrow(
			/order-alternative-unit\.numerator/
		);
	expect(() => readAlternativeUnit({ ...units, denominator: 0 })).toThrow(
		/order-alternative-unit\.denominator/
	);
});

/** Reads a file with only this 'customer-closed-day' entry. */
const readClosedDay = (value: object) =>
	parseTestData(JSON.stringify({ 'customer-closed-day': value }), 'f.json');

test('a closed day of a customer needs a working day after it', () => {
	const closedDay = {
		...blocked,
		material: 'M',
		unit: 'PC',
		closedDay: '2031-05-01',
		nextWorkingDay: '2031-05-02'
	};
	expect(readClosedDay(closedDay)['customer-closed-day']?.nextWorkingDay).toBe('2031-05-02');
	// The same day, or one before it, would be confirmed without the calendar moving anything.
	for (const nextWorkingDay of ['2031-05-01', '2031-04-30'])
		expect(() => readClosedDay({ ...closedDay, nextWorkingDay }), nextWorkingDay).toThrow(
			/customer-closed-day\.nextWorkingDay: a day after closedDay/
		);
	expect(() => readClosedDay({ ...closedDay, closedDay: '2031-02-30' })).toThrow(
		/customer-closed-day\.closedDay/
	);
});

/** Reads a file with only this 'fiscal-year-change' entry. */
const readFiscalYearChange = (value: object) =>
	parseTestData(JSON.stringify({ 'fiscal-year-change': value }), 'f.json');

test('a fiscal year change needs two days in order, in two fiscal years, with real periods', () => {
	const change = {
		companyCode: '1010',
		documentType: 'SA',
		currency: 'EUR',
		debitAccount: 'G1',
		creditAccount: 'G2',
		reversalReason: '01',
		lastDay: { day: '2030-12-31', fiscalYear: '2030', period: 12 },
		firstDay: { day: '2031-01-01', fiscalYear: '2031', period: 1 }
	};
	expect(readFiscalYearChange(change)['fiscal-year-change']?.firstDay.period).toBe(1);
	// The first day before the last, or both in one fiscal year, would test no change.
	expect(() =>
		readFiscalYearChange({ ...change, firstDay: { ...change.firstDay, day: '2030-12-30' } })
	).toThrow(/fiscal-year-change\.firstDay\.day: a day after lastDay\.day/);
	expect(() =>
		readFiscalYearChange({ ...change, firstDay: { ...change.firstDay, fiscalYear: '2030' } })
	).toThrow(/fiscal-year-change\.firstDay\.fiscalYear: a fiscal year other than that of lastDay/);
	for (const period of [0, 17, 1.5, '12'])
		expect(
			() => readFiscalYearChange({ ...change, lastDay: { ...change.lastDay, period } }),
			String(period)
		).toThrow(/fiscal-year-change\.lastDay\.period/);
});

/** Reads a file with only this 'posting-period-closed' entry. */
const readPostingPeriods = (value: object) =>
	parseTestData(JSON.stringify({ 'posting-period-closed': value }), 'f.json');

test('closed and open posting periods need two different days and a fiscal year', () => {
	const periods = {
		companyCode: '1010',
		documentType: 'SA',
		currency: 'EUR',
		glAccount: 'G',
		closedDate: '2020-01-15',
		closedFiscalYear: '2020',
		openDate: '2031-01-15'
	};
	expect(readPostingPeriods(periods)['posting-period-closed']?.openDate).toBe('2031-01-15');
	// One day for both would refuse and accept the same posting.
	expect(() => readPostingPeriods({ ...periods, openDate: periods.closedDate })).toThrow(
		/posting-period-closed\.openDate: a day other than closedDate/
	);
	for (const closedDate of ['2020-02-30', '15.01.2020'])
		expect(() => readPostingPeriods({ ...periods, closedDate }), closedDate).toThrow(
			/posting-period-closed\.closedDate/
		);
	for (const closedFiscalYear of ['20', '2020/21', 2020])
		expect(
			() => readPostingPeriods({ ...periods, closedFiscalYear }),
			String(closedFiscalYear)
		).toThrow(/posting-period-closed\.closedFiscalYear/);
	expect(() => readPostingPeriods({ ...periods, currency: 'eur' })).toThrow(
		/posting-period-closed\.currency/
	);
});

test('a test is skipped when no file is chosen or the file lacks the entry', () => {
	expect(lookup(undefined, undefined, 'customer-blocked')).toEqual({
		skip: expect.stringContaining('set SAP_TEST_DATA')
	});
	// Only a test of a system is told of the system's own file: no other test reads one.
	expect(lookup(undefined, undefined, 'customer-blocked', 'sap')).toEqual({
		skip: expect.stringContaining(
			'as testData of the system "sap" (or of its target) in systems.json, or set'
		)
	});
	expect(lookup({}, 'qas.json', 'customer-blocked')).toEqual({
		skip: 'no test data "customer-blocked" in qas.json'
	});
	expect(lookup({ 'customer-blocked': blocked }, 'qas.json', 'customer-blocked')).toEqual({
		value: blocked
	});
});

test('every entry with lookup has a lookup function, and every lookup function an entry with lookup', () => {
	const marked = Object.entries(catalog).filter(([, entry]) => entry.lookup !== undefined);
	expect(new Set(Object.keys(lookups))).toEqual(new Set(marked.map(([key]) => key)));
	// Says what is looked up, as the description says what the data must be.
	for (const [key, entry] of marked) expect(entry.lookup?.length, key).toBeGreaterThan(30);
});

/** A lookup that must not run, or that fails. */
const failing = () => Promise.reject(new Error('looked up'));

test("a value in the file wins over the lookup, which runs only for an entry with lookup and the file's skip", async () => {
	const asked: string[] = [];
	const found = (key: 'customer-blocked') => {
		asked.push(key);
		return Promise.resolve({ value: { ...blocked, customer: 'FOUND' } });
	};
	expect(await chooseTestData('customer-blocked', { value: blocked }, found)).toEqual({
		value: blocked,
		from: 'file'
	});
	expect(asked).toEqual([]);
	expect(await chooseTestData('customer-blocked', { skip: 'no test data' }, found)).toEqual({
		value: { ...blocked, customer: 'FOUND' },
		from: 'lookup'
	});
	expect(asked).toEqual(['customer-blocked']);
	// Both reasons: the person reading the skip can fill in the file or fix the system's data.
	expect(
		await chooseTestData('customer-blocked', { skip: 'no test data' }, () =>
			Promise.resolve({ skip: 'no blocked customer' })
		)
	).toEqual({ skip: 'no test data; no blocked customer' });
	// An entry without lookup is never looked up.
	expect(await chooseTestData('posting-period-closed', { skip: 'no test data' }, failing)).toEqual({
		skip: 'no test data'
	});
	// A system with a file of its own is not searched: SAP_API_URL may be another system.
	expect(
		await chooseTestData('customer-blocked', { skip: 'no test data' }, noLookUpForOwnFile('qas'))
	).toEqual({
		skip: expect.stringMatching(
			/^no test data; not looked up in SAP: the system "qas" has values of its own/
		)
	});
	// A failed lookup fails the test: a skip would hide a broken system or setup.
	await expect(
		chooseTestData('customer-blocked', { skip: 'no test data' }, failing)
	).rejects.toThrow('looked up');
});

test('what a lookup finds is checked against the catalog like a value of the file', () => {
	expect(checked('customer-blocked', { value: blocked })).toEqual({ value: blocked });
	expect(checked('customer-blocked', { skip: 'none' })).toEqual({ skip: 'none' });
	expect(() => checked('customer-blocked', { value: { ...blocked, customer: '' } })).toThrow(
		/what test-data\/lookups\.ts found for "customer-blocked" does not match[\s\S]*customer-blocked\.customer/
	);
});

test('without the API settings a lookup skips and names them', async () => {
	const names = ['SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD'] as const;
	const saved = names.map((name) => process.env[name]);
	try {
		for (const name of names) delete process.env[name];
		expect(await lookUpTestData('customer-blocked')).toEqual({
			skip: 'it can be looked up in SAP, but SAP_API_URL, SAP_API_USERNAME, SAP_API_PASSWORD are not set'
		});
	} finally {
		names.forEach((name, index) => {
			if (saved[index] === undefined) delete process.env[name];
			else process.env[name] = saved[index];
		});
	}
});

test('testDataInFile: the value of the file, or nothing without the file or the entry', () => {
	const dir = mkdtempSync(join(tmpdir(), 'test-data-in-file-'));
	try {
		const file = join(dir, 'values.json');
		const app = { intent: 'SalesOrder-manageV2', parameter: 'SalesOrder', launchpad: '/fiori' };
		writeFileSync(file, JSON.stringify({ 'fiori-draft-app-sales-order': app }));
		expect(testDataInFile(undefined, 'fiori-draft-app-sales-order', file)).toEqual(app);
		expect(testDataInFile({ testData: file }, 'fiori-draft-app-sales-order', 'other')).toEqual(app);
		// Neither skipped nor looked up: a test with a default of its own goes on with it.
		expect(testDataInFile(undefined, 'customer-blocked', file)).toBeUndefined();
		expect(testDataInFile(undefined, 'fiori-draft-app-sales-order', undefined)).toBeUndefined();
		// A system with targets whose target names no file reads none, also with SAP_TEST_DATA set.
		expect(testDataInFile({ targets: [] }, 'fiori-draft-app-sales-order', file)).toBeUndefined();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a test reads its system's own file, and the file SAP_TEST_DATA names without one", () => {
	expect(testDataSetting({ testData: 'qas-100' }, 'other')).toBe('qas-100');
	expect(testDataSetting({}, 'other')).toBe('other');
	expect(testDataSetting(undefined, 'other')).toBe('other');
	expect(testDataSetting(undefined, '')).toBe('');
	// A system with targets (sap-plugin/landscape.ts) reads its target's file, never SAP_TEST_DATA,
	// which could hold another target's values.
	expect(testDataSetting({ testData: 'qas-200', targets: [] }, 'other')).toBe('qas-200');
	expect(testDataSetting({ targets: [] }, 'other')).toBeNull();
});

// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
test('a chosen file that is missing fails instead of skipping', ({}, testInfo) => {
	const missing = testInfo.outputPath('missing.json');
	expect(() => currentTestData(missing)).toThrow(
		/missing\.json.*missing\.json, which cannot be read/
	);
	// '' and not undefined: undefined would read the SAP_TEST_DATA of this machine.
	expect(currentTestData('')).toEqual({});
});

test.describe('the testData fixture', () => {
	let dir: string;
	// This worker runs other tests afterwards, which need the machine's own settings back.
	const before = process.env.SAP_TEST_DATA;
	// Without an API: a value from the file is checked in the system of SAP_API_URL
	// (test-data/checks.ts), which on a developer's machine is a company system, and these values
	// are made up.
	const api = ['SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD'] as const;
	const apiBefore = api.map((name) => process.env[name]);
	test.beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'sap-test-data-'));
		const file = join(dir, 'fixture.json');
		writeFileSync(file, JSON.stringify({ 'customer-blocked': blocked }));
		process.env.SAP_TEST_DATA = file;
		for (const name of api) delete process.env[name];
	});
	test.afterAll(() => {
		if (before === undefined) delete process.env.SAP_TEST_DATA;
		else process.env.SAP_TEST_DATA = before;
		api.forEach((name, i) => {
			const value = apiBefore[i];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		});
		rmSync(dir, { recursive: true, force: true });
	});
	// The outcome below can only be seen once the test has ended.
	// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
	test.afterEach(({}, testInfo) => {
		expect(testInfo.status).toBe(testInfo.title.startsWith('skips') ? 'skipped' : 'passed');
	});

	test('returns the entry from the chosen file', async ({ testData }) => {
		expect(await testData('customer-blocked')).toEqual(blocked);
	});

	// An entry without `lookup`: one with it would be looked up in the SAP system of SAP_API_URL.
	test('skips the test when the file lacks the entry', async ({ testData }) => {
		await testData('material-no-stock');
		throw new Error('testData should have skipped the test');
	});
});

// The systems are read once per worker and the fixture finds its system among them, so the row of
// "sap" gets its own file in the tests below and loses it again for the tests that follow.
const sap = () => signInSystems().find((s) => s.id === 'sap');

test.describe('the testData fixture of a test that starts signed in to a system', () => {
	const noStock = { material: 'M1', plant: '1010' };
	let dir: string;
	const before = process.env.SAP_TEST_DATA;
	let own: string | undefined;
	test.use({ system: 'sap' });
	// A checkout may have replaced the example systems: without "sap" there is nothing to try.
	test.skip(() => !sap(), 'systems.json has no system "sap"');
	test.beforeAll(() => {
		const row = sap();
		if (!row) return;
		own = row.testData;
		dir = mkdtempSync(join(tmpdir(), 'sap-test-data-'));
		const shared = join(dir, 'shared.json');
		const system = join(dir, 'system.json');
		// The entry only the shared file has is one without `lookup`, which no system is searched for.
		writeFileSync(shared, JSON.stringify({ 'material-no-stock': noStock }));
		writeFileSync(system, JSON.stringify({ 'customer-blocked': blocked }));
		process.env.SAP_TEST_DATA = shared;
		row.testData = system;
	});
	test.afterAll(() => {
		const row = sap();
		if (!row) return;
		if (own === undefined) delete row.testData;
		else row.testData = own;
		if (before === undefined) delete process.env.SAP_TEST_DATA;
		else process.env.SAP_TEST_DATA = before;
		rmSync(dir, { recursive: true, force: true });
	});
	// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
	test.afterEach(({}, testInfo) => {
		if (testInfo.title.startsWith('skips') && sap()) expect(testInfo.status).toBe('skipped');
	});

	test("returns the entry from the system's own file", async ({ testData }) => {
		expect(await testData('customer-blocked')).toEqual(blocked);
	});

	test('skips an entry only the file of SAP_TEST_DATA has', async ({ testData }) => {
		await testData('material-no-stock');
		throw new Error('testData should have skipped the test');
	});

	// Not looked up in SAP_API_URL's system, which may not be this one, also when it is set.
	test('skips an entry its own file lacks, also one that could be looked up', async ({
		testData
	}) => {
		await testData('material-not-in-plant');
		throw new Error('testData should have skipped the test');
	});
});
