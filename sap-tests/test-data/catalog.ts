// The test data catalog: master data the tests need but cannot create themselves, named by what it
// is for. Each entry says what the data must be in SAP; the values for one SAP system and client are
// in a JSON file next to this one, which is not committed (README, "Test data"). A test asks for an
// entry with the `testData` fixture: `const { customer } = await testData('customer-blocked')`.
//
// Adding an entry: a key that says what the data is for, a description a person can set the data
// up from, and the same key with made-up values in example.json. Data the system can be searched
// for also gets `lookup` and a function in lookups.ts: it is then found when the file has none.
import { z } from 'zod';

const required = z.string().trim().min(1);

/** A customer in one sales area. */
const customerInSalesArea = z.strictObject({
	customer: required,
	salesOrganization: required,
	distributionChannel: required,
	division: required
});

/**
 * A customer in one sales area that SAP refuses, with the message it refuses it with once known:
 * message class and number as the OData answer gives them (V1/045). A run without it records the
 * code it got in the report (`sap-message`); with it, the test checks that the refusal is that one,
 * not another one such as an unknown customer.
 */
const customerRefused = customerInSalesArea.extend({ message: required.optional() });

/**
 * A material in one plant. Optional unit: a sales unit of the material, for an order of it; without
 * it the order takes the unit of the order it copies its codes from.
 */
const materialInPlant = z.strictObject({
	material: required,
	plant: required,
	unit: required.optional()
});

/** A sales area: sales organization, distribution channel and division. */
const salesArea = z.strictObject({
	salesOrganization: required,
	distributionChannel: required,
	division: required
});

/**
 * A material in one plant that SAP refuses, with the message it refuses it with once known.
 * Optional salesArea: one the material is sold in; the test then copies its order from that sales
 * area, so the plant is the only thing wrong with the item.
 */
const materialRefused = materialInPlant.extend({
	message: required.optional(),
	salesArea: salesArea.optional()
});

/**
 * A Fiori app, opened at one object by a launchpad intent with the object's key as a parameter, on
 * the launchpad at `launchpad` (a path on the host of SAP_URL; /sap/bc/ui2/flp when not given).
 */
const fioriApp = z.strictObject({
	intent: required,
	parameter: required,
	launchpad: required.regex(/^\//, 'a path on the host, such as /sap/bc/ui2/flp').optional()
});

/**
 * A day as YYYY-MM-DD that exists: Date rolls 2030-02-31 over into March, so it reads back as
 * another day, and finds no time at all in month 13.
 */
const isoDate = required.regex(/^\d{4}-\d{2}-\d{2}$/, 'a day as YYYY-MM-DD').refine((value) => {
	const time = Date.parse(`${value}T00:00:00Z`);
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}, 'a day of the calendar');

/** A price of a material for a customer, by condition type, valid up to and including a day. */
const priceValidUntil = customerInSalesArea.extend({
	material: required,
	unit: required,
	conditionType: required,
	validTo: isoDate
});

/**
 * A sales order in a currency: a customer in one sales area, a material with a sales unit, the
 * currency (ISO code, as the API names it) and a price condition type that may be entered by hand
 * on an item in that sales area's pricing procedure.
 */
const orderInCurrency = customerInSalesArea.extend({
	material: required,
	unit: required,
	currency: required.regex(/^[A-Z]{3}$/, 'a currency code of ISO 4217, such as JPY'),
	conditionType: required
});

/**
 * A material sold in a unit other than its base unit, and the factor between the two as the material
 * master holds it (MM03, Additional Data, Units of Measure): `numerator` base units make
 * `denominator` sales units, so 12 PC = 1 CS is numerator 12, denominator 1.
 */
const orderInSalesUnit = customerInSalesArea
	.extend({
		material: required,
		baseUnit: required,
		salesUnit: required,
		numerator: z.number().int().positive(),
		denominator: z.number().int().positive()
	})
	.refine((value) => value.salesUnit !== value.baseUnit, {
		message: 'a unit other than the base unit',
		path: ['salesUnit']
	});

/**
 * A company code with one posting period closed and one open (OB52), as a posting date in each,
 * and what a G/L posting there needs: document type, currency and a G/L account.
 */
const postingPeriods = z
	.strictObject({
		companyCode: required,
		documentType: required,
		currency: required.regex(/^[A-Z]{3}$/, 'a currency code of ISO 4217, such as EUR'),
		glAccount: required,
		closedDate: isoDate,
		closedFiscalYear: required.regex(/^\d{4}$/, 'a fiscal year, such as 2020'),
		openDate: isoDate
	})
	.refine((value) => value.closedDate !== value.openDate, {
		message: 'a day other than closedDate',
		path: ['openDate']
	});

/**
 * A customer in one sales area whose unloading point receives no goods on `closedDay`, by its
 * factory calendar, and does on `nextWorkingDay`, the first working day after it; with a material
 * it may order.
 */
const customerClosedDay = customerInSalesArea
	.extend({
		material: required,
		unit: required,
		closedDay: isoDate,
		nextWorkingDay: isoDate
	})
	.refine((value) => value.nextWorkingDay > value.closedDay, {
		message: 'a day after closedDay',
		path: ['nextWorkingDay']
	});

/** A posting day with the fiscal year and period SAP puts it in. */
const postingDay = z.strictObject({
	day: isoDate,
	fiscalYear: required.regex(/^\d{4}$/, 'a fiscal year, such as 2030'),
	period: z.number().int().min(1).max(16)
});

/**
 * The last day of one fiscal year and the first of the next in a company code, with the G/L
 * accounts and codes a posting and its reversal there need.
 */
const fiscalYearChange = z
	.strictObject({
		companyCode: required,
		documentType: required,
		currency: required.regex(/^[A-Z]{3}$/, 'a currency code of ISO 4217, such as EUR'),
		debitAccount: required,
		creditAccount: required,
		reversalReason: required,
		lastDay: postingDay,
		firstDay: postingDay
	})
	.refine((value) => value.firstDay.day > value.lastDay.day, {
		message: 'a day after lastDay.day',
		path: ['firstDay', 'day']
	})
	.refine((value) => value.firstDay.fiscalYear !== value.lastDay.fiscalYear, {
		message: 'a fiscal year other than that of lastDay',
		path: ['firstDay', 'fiscalYear']
	});

/**
 * `lookup`: how the data is found in the system when the values file has none for the key, for an
 * entry with a function in test-data/lookups.ts. Without it, only the file has the data.
 */
const entry = <S extends z.ZodType>(schema: S, description: string, lookup?: string) => ({
	schema,
	description,
	lookup
});

export const catalog = {
	'customer-blocked': entry(
		customerRefused,
		'A customer with an order block in this sales area (business partner, sales area data: Order Block), so SAP refuses a new sales order for it. Optional message: the code SAP refuses the order with (message class/number, such as V1/045), from the sap-message note of a first run.',
		"The first customer, by number, with an order block in the sales area of the newest sales order the tests copy their codes from (API_BUSINESS_PARTNER, customer sales area data), other than that order's customer. Found this way, the refusal is not checked for a message."
	),
	'customer-credit-limit-exceeded': entry(
		customerInSalesArea,
		'A customer whose credit limit in credit management (UKM_BP) is used up, so a new sales order for it is saved with a credit block.'
	),
	'material-not-in-plant': entry(
		materialRefused,
		'A material that exists but has no plant data for this plant (no plant view in MM01), so SAP refuses an item for it in that plant. The plant must deliver other materials: the test copies its codes from an existing order with an item from that plant. Optional unit: a sales unit of the material. Optional message: the code SAP refuses the item with (message class/number), from the sap-message note of a first run. Optional salesArea: a sales area the material is sold in, with an order from that plant; the test then copies its order from there.',
		"The first material, by number, that is sold in the sales area of the newest sales order the tests copy their codes from, is not blocked there or as a whole, and has no plant data in that order's plant (API_PRODUCT_SRV); with its sales unit, or its base unit without one, and that sales area. Skipped when that order's item names no plant. Found this way, the refusal is not checked for a message."
	),
	'material-no-stock': entry(
		materialInPlant,
		'A material with plant data in this plant but no unrestricted-use stock, so the availability check confirms nothing for today and goods issue fails. The plant must deliver other materials: the test copies its codes from an existing order with an item from that plant. Optional unit: a sales unit of the material.'
	),
	'material-price-valid-until': entry(
		priceValidUntil,
		'A material whose price for this customer in this sales area (condition type, such as PPR0; condition record in VK11/VK13) is valid up to and including validTo, with no other record of that condition type valid on the day after, so a sales order priced on validTo gets the price and one priced a day later does not. unit: a sales unit of the material.'
	),
	'order-currency-no-places': entry(
		orderInCurrency,
		'A sales order in a currency without places, such as JPY: a customer in this sales area that may order in it, a material it may order (unit: a sales unit of the material), the currency, and a price condition type the pricing procedure lets a person enter by hand on an item (such as PMP0, or PR00 where it is manual). Pricing must add no other price, discount or surcharge for this customer and material, so the net value is the price entered times the quantity.'
	),
	'order-currency-three-places': entry(
		orderInCurrency,
		'A sales order in a currency with three places, such as KWD or BHD: a customer in this sales area that may order in it, a material it may order (unit: a sales unit of the material), the currency, and a price condition type the pricing procedure lets a person enter by hand on an item (such as PMP0, or PR00 where it is manual). Pricing must add no other price, discount or surcharge for this customer and material, so the net value is the price entered times the quantity.'
	),
	'order-alternative-unit': entry(
		orderInSalesUnit,
		"A sales order in a unit other than the material's base unit: a customer in this sales area, a material it may order with salesUnit as an alternative unit of measure, its baseUnit, and the factor between them as the material master holds it (MM03, Additional Data, Units of Measure): numerator base units make denominator sales units (12 PC = 1 CS: numerator 12, denominator 1). Units as SAP shows them in the logon language of the API user (PC, not the internal ST). The test orders and delivers three sales units, so the material needs that much unrestricted-use stock in its delivering plant."
	),
	'customer-closed-day': entry(
		customerClosedDay,
		"A customer in this sales area whose unloading point (customer master, Shipping: Unloading Points) has a factory calendar (SCAL) in which closedDay is not a working day and nextWorkingDay is the first working day after it, so delivery scheduling confirms an order requested for closedDay on nextWorkingDay. Both days lie years ahead and within the calendar's years. material: a material the customer may order (unit: a sales unit of it) that the availability check confirms in full on either day, such as one without an availability check, or with stock and replenishment lead time far shorter than the time to those days."
	),
	'fiscal-year-change': entry(
		fiscalYearChange,
		"The change of fiscal year in a company code: lastDay is the last day of one fiscal year and firstDay the first day of the next, each with the fiscal year and period (1 to 16) SAP puts a posting of that day in, by the company code's fiscal year variant (OB37). Both periods must be open for G/L postings (OB52, account type S), because the test posts a G/L document on each day and reverses it on the same day. documentType: a document type for G/L postings (such as SA); currency: the company code's currency; debitAccount and creditAccount: G/L accounts of the company code that take direct postings with posting keys 40 and 50 and need no tax code, cost center or other account assignment (such as two bank clearing accounts); reversalReason: a reversal reason (FB08) that reverses on the document's own posting day (such as 01). The number ranges of documentType and of its reversal document type (FBN1) need intervals for both fiscal years, or ones valid in every year (9999). Only in a test client with number ranges of its own: the documents and their reversals stay in the books."
	),
	'posting-period-closed': entry(
		postingPeriods,
		"A company code whose posting period (OB52, for account type S and the test user's authorization group) is closed on closedDate and open on openDate, so a G/L posting dated closedDate is refused and one dated openDate is not. closedFiscalYear: the fiscal year closedDate falls in, as SAP names it in the refusal. documentType: a document type for G/L postings (such as SA), currency: the company code's currency, glAccount: a G/L account of the company code that may be posted to directly with posting key 40. The test never posts: it stops on the first screen of F-02, or on the line item that follows it."
	),
	'fiori-draft-app-sales-order': entry(
		fioriApp,
		'A Fiori elements app with drafts for sales orders that the role "sales" may use (such as Manage Sales Orders - Version 2): its launchpad intent (semantic object-action, such as SalesOrder-manageV2) and the parameter that opens one sales order on its object page (such as SalesOrder). Optional launchpad: the path of the Fiori launchpad on the host of SAP_URL, when it is not /sap/bc/ui2/flp; the Fiori smoke tests open the launchpad there too.'
	)
};

export type TestDataKey = keyof typeof catalog;
export type TestDataValue<K extends TestDataKey> = z.infer<(typeof catalog)[K]['schema']>;
