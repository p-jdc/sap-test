// What the OData mock (SAP's fe-mockserver-core) does for A_SalesOrder beyond the rows in
// A_SalesOrder.json, so that tests can create and delete orders as on S/4HANA:
// - A new order without a number gets the next one, as the system's number range would give it.
// - A deep insert (header with to_Item, to_Partner, …) stores the parts in their own entity sets.
//   SAP's metadata names no referential constraints, so the mock would otherwise keep them inside
//   the order, without the order number, where A_SalesOrderItem and the other sets never see them.
//   The create answer therefore holds the header only; read the parts with $expand.
// - Deleting an order deletes its parts. An order with a delivery cannot be deleted, and a delete
//   without If-Match is refused (428), as S/4HANA refuses it.
// - An order for a sold-to party with an order block in its sales area is refused (400), and so is
//   one with an item from a plant that does not have its material. Both come from the master data
//   of the mock's other services, which the test data lookups (test-data/lookups.ts) search as
//   well: the order block from A_CustomerSalesArea of API_BUSINESS_PARTNER, the plants of a
//   material from A_ProductPlant of API_PRODUCT_SRV (only for a material in its A_Product).
// - An order without a sold-to party is refused (400), as a required entry left empty, and so is
//   one with an item whose material is not in A_Product of API_PRODUCT_SRV, as a value SAP does
//   not know.
// - An order for a sold-to party whose credit limit is used up (CREDIT_LIMIT_EXCEEDED) is saved
//   with a credit block, TotalCreditCheckStatus B ("not OK"); any other new order gets A ("OK").
// - An item without a pricing date gets the order's (PricingDate), as S/4HANA copies it. The mock
//   prices nothing: an item has no pricing elements.
// - An item without schedule lines in an order with a requested delivery date gets them, confirmed
//   in full on that day, or on the next day the customer receives goods when that day is closed
//   (CLOSED_DAYS): then, as delivery scheduling does it, a first line for the requested day with
//   nothing confirmed and a second line with the quantity on the confirmed day. The availability
//   check confirms everything, except for a material without stock in the item's plant
//   (NO_STOCK): one line with nothing confirmed.
// The mock loads this file with `require` when it starts or is reset.

/** The folders of the services that hold the customer and material master data. */
const BUSINESS_PARTNERS = 'API_BUSINESS_PARTNER';
const PRODUCTS = 'API_PRODUCT_SRV';

/** The message code of the mock's refusal; S/4HANA sends its own message class and number. */
const BLOCKED_CODE = 'MOCK/010';

/**
 * Customers whose credit limit is used up, and materials that a plant has no stock of, as credit
 * management and inventory would hold them. The same values are the entries
 * 'customer-credit-limit-exceeded' and 'material-no-stock' of odata/mock/test-data.json: change
 * both together.
 */
const CREDIT_LIMIT_EXCEEDED = ['10100010'];
const NO_STOCK = [{ material: 'TG22', plant: '1010' }];

/** The message code of the refusal of a material its plant does not have. */
const NOT_IN_PLANT_CODE = 'MOCK/011';

/** The message codes of the refusal of an order without a sold-to party and of an unknown material. */
const NO_SOLD_TO_CODE = 'MOCK/012';
const UNKNOWN_MATERIAL_CODE = 'MOCK/013';

/** Refuses the order as SAP Gateway does: status 400, the message also in errordetails. */
function refuse(contributor, code, message) {
	contributor.throwError(message, 400, {
		error: {
			code,
			message: { lang: 'en', value: message },
			innererror: {
				errordetails: [{ code, message, propertyref: '', severity: 'error', target: '' }]
			}
		}
	});
}

function refuseIfNoSoldTo(contributor, data) {
	if (!data.SoldToParty) refuse(contributor, NO_SOLD_TO_CODE, 'Enter the sold-to party');
}

/** Refuses an item whose material the product master does not have. */
async function refuseIfUnknownMaterial(contributor, data) {
	const products = await contributor.base.getEntityInterface('A_Product', PRODUCTS);
	if (!products) return;
	for (const item of rowsOf(data.to_Item)) {
		if (!item.Material) continue;
		const [product] = await products.fetchEntries({ Product: item.Material });
		if (!product)
			refuse(contributor, UNKNOWN_MATERIAL_CODE, `Material ${item.Material} does not exist`);
	}
}

async function refuseIfBlocked(contributor, data) {
	const areas = await contributor.base.getEntityInterface('A_CustomerSalesArea', BUSINESS_PARTNERS);
	const [area] = areas
		? await areas.fetchEntries({
				Customer: data.SoldToParty,
				SalesOrganization: data.SalesOrganization,
				DistributionChannel: data.DistributionChannel,
				Division: data.OrganizationDivision
			})
		: [];
	if (!area?.OrderIsBlockedForCustomer) return;
	refuse(
		contributor,
		BLOCKED_CODE,
		`Sold-to party ${data.SoldToParty} is blocked for orders in sales area ${data.SalesOrganization}/${data.DistributionChannel}/${data.OrganizationDivision}`
	);
}

const listed = (list, item) =>
	list.some((entry) => entry.material === item.Material && entry.plant === item.ProductionPlant);

/** Whether the product master has `material` and no plant data for it in `plant`. */
async function notInPlant(base, material, plant) {
	const products = await base.getEntityInterface('A_Product', PRODUCTS);
	const plants = await base.getEntityInterface('A_ProductPlant', PRODUCTS);
	if (!products || !plants) return false;
	const [product] = await products.fetchEntries({ Product: material });
	if (!product) return false;
	const [inPlant] = await plants.fetchEntries({ Product: material, Plant: plant });
	return !inPlant;
}

async function refuseIfNotInPlant(contributor, data) {
	for (const item of rowsOf(data.to_Item)) {
		if (!item.Material || !item.ProductionPlant) continue;
		if (await notInPlant(contributor.base, item.Material, item.ProductionPlant))
			refuse(
				contributor,
				NOT_IN_PLANT_CODE,
				`Material ${item.Material} is not defined for plant ${item.ProductionPlant}`
			);
	}
}

/**
 * Days on which a customer receives no goods, as the factory calendar of its unloading point would
 * close them (customer master, unloading points). The same values are the entry
 * 'customer-closed-day' of odata/mock/test-data.json: change both together.
 */
const CLOSED_DAYS = [{ customer: '10100001', days: ['2031-05-01'] }];

const DAY = 24 * 60 * 60 * 1000;

/**
 * The time of an Edm.DateTime value as the request holds it: "/Date(ms)/", with an offset such as
 * "+0000" as the SAP Cloud SDK sends it, or a date string. A date has no time of day, so the offset
 * of a date is left out.
 */
function timeOf(value) {
	if (value instanceof Date) return value.getTime();
	const ms = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(String(value ?? ''))?.[1];
	if (ms !== undefined) return Number(ms);
	const time = Date.parse(String(value ?? ''));
	return Number.isNaN(time) ? undefined : time;
}

const asDateTime = (time) => `/Date(${time})/`;
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);

/** The first day from `time` on which `customer` receives goods: `time` itself when it is open. */
function receivingDay(customer, time) {
	const closed = CLOSED_DAYS.find((entry) => entry.customer === customer)?.days ?? [];
	let day = time;
	while (closed.includes(isoDay(day))) day += DAY;
	return day;
}

/** Schedule lines for an item of `order`, as delivery scheduling makes them (see above). */
function scheduleLines(order, item) {
	const requested = timeOf(order.RequestedDeliveryDate);
	if (requested === undefined) return [];
	const confirmed = receivingDay(order.SoldToParty, requested);
	const quantity = String(item.RequestedQuantity ?? '0');
	const unit = item.RequestedQuantityUnit ?? '';
	const available = !listed(NO_STOCK, item);
	const line = (number, day, ordered, confirmedQuantity) => ({
		ScheduleLine: String(number),
		RequestedDeliveryDate: asDateTime(day),
		ConfirmedDeliveryDate: asDateTime(day),
		OrderQuantityUnit: unit,
		ScheduleLineOrderQuantity: ordered,
		ConfdOrderQtyByMatlAvailCheck: confirmedQuantity,
		DeliveredQtyInOrderQtyUnit: '0',
		OpenConfdDelivQtyInOrdQtyUnit: confirmedQuantity,
		DelivBlockReasonForSchedLine: ''
	});
	if (!available) return [line(1, requested, quantity, '0')];
	return confirmed === requested
		? [line(1, requested, quantity, quantity)]
		: [line(1, requested, quantity, '0'), line(2, confirmed, '0', quantity)];
}

/** Stands in for the number until it is given, just before the entry is stored. */
const NEW = '$new';

/**
 * S/4HANA keeps an ETag on this entity (ConcurrencyMode="Fixed" in the metadata) and answers 428 to
 * a change without If-Match. The mock hands out no ETag, so it only checks that one is sent: a test
 * that forgets it fails here and not first against a real system.
 */
function requireIfMatch(contributor, odataRequest, what) {
	if (!odataRequest?.headers?.['if-match'])
		contributor.throwError(
			`${what} needs the ETag in If-Match (Precondition Required). Read the entity first, or send If-Match: * to override.`,
			428
		);
}

/** The next number: one above the highest so far, as a number range would give it. */
async function nextNumber(base, odataRequest) {
	const rows = await base.getAllEntries(odataRequest, true);
	const highest = Math.max(0, ...rows.map((row) => Number(row.SalesOrder)).filter(Number.isFinite));
	return String(highest + 1);
}

/** Key fields of each entity set this file touches, besides SalesOrder. */
const KEYS = {
	A_SalesOrderItem: ['SalesOrderItem'],
	A_SalesOrderHeaderPartner: ['PartnerFunction'],
	A_SalesOrderHeaderPrElement: ['PricingProcedureStep', 'PricingProcedureCounter'],
	A_SalesOrderText: ['Language', 'LongTextID'],
	A_SalesOrderScheduleLine: ['SalesOrderItem', 'ScheduleLine'],
	A_SalesOrderItemPartner: ['SalesOrderItem', 'PartnerFunction'],
	A_SalesOrderItemPrElement: ['SalesOrderItem', 'PricingProcedureStep', 'PricingProcedureCounter'],
	A_SalesOrderItemText: ['SalesOrderItem', 'Language', 'LongTextID']
};

/** Navigation property → entity set, with the parts of an item one level further down. */
const HEADER_PARTS = [
	['to_Partner', 'A_SalesOrderHeaderPartner'],
	['to_PricingElement', 'A_SalesOrderHeaderPrElement'],
	['to_Text', 'A_SalesOrderText'],
	['to_Item', 'A_SalesOrderItem']
];
const ITEM_PARTS = [
	['to_ScheduleLine', 'A_SalesOrderScheduleLine'],
	['to_Partner', 'A_SalesOrderItemPartner'],
	['to_PricingElement', 'A_SalesOrderItemPrElement'],
	['to_Text', 'A_SalesOrderItemText']
];

/** The rows of a deep-insert part: `{ results: [...] }` as OData V2 sends it, or a plain array. */
function rowsOf(value) {
	if (Array.isArray(value)) return value;
	if (value && Array.isArray(value.results)) return value.results;
	return [];
}

/** Moves the deep-insert parts out of `parent` into their entity sets, with the parent's keys. */
async function storeParts(base, parent, keys, parts, odataRequest) {
	for (const [navigation, entitySet] of parts) {
		const rows = rowsOf(parent[navigation]);
		delete parent[navigation];
		if (rows.length === 0) continue;
		const target = await base.getEntityInterface(entitySet);
		for (const [index, row] of rows.entries()) {
			const entry = { ...row, ...keys };
			if (entitySet === 'A_SalesOrderScheduleLine' && !entry.ScheduleLine)
				entry.ScheduleLine = String(index + 1);
			if (entitySet === 'A_SalesOrderItem') {
				// Numbered 10, 20, … when the request leaves it out, as S/4HANA does.
				entry.SalesOrderItem ||= String((index + 1) * 10);
				// A main item: S/4HANA sends the empty item number as "0".
				entry.HigherLevelItem ||= '0';
				// Priced on the order's pricing date unless the item names its own, as S/4HANA does.
				entry.PricingDate ||= parent.PricingDate ?? null;
				if (rowsOf(entry.to_ScheduleLine).length === 0)
					entry.to_ScheduleLine = scheduleLines(parent, entry);
				await storeParts(
					base,
					entry,
					{ ...keys, SalesOrderItem: entry.SalesOrderItem },
					ITEM_PARTS,
					odataRequest
				);
			}
			await target.addEntry(entry, odataRequest);
		}
	}
}

export default {
	// The core asks for a key before the checks, also for refused entries; the number is given
	// only when the entry is stored.
	generateKey(property) {
		return property.name === 'SalesOrder' ? NEW : undefined;
	},

	async onBeforeAddEntry(_keys, data, odataRequest) {
		refuseIfNoSoldTo(this, data);
		await refuseIfUnknownMaterial(this, data);
		await refuseIfBlocked(this, data);
		await refuseIfNotInPlant(this, data);
		data.TotalCreditCheckStatus = CREDIT_LIMIT_EXCEEDED.includes(data.SoldToParty) ? 'B' : 'A';
		if (data.SalesOrder === NEW) data.SalesOrder = await nextNumber(this.base, odataRequest);
	},

	async onAfterAddEntry(_keys, data, odataRequest) {
		await storeParts(this.base, data, { SalesOrder: data.SalesOrder }, HEADER_PARTS, odataRequest);
	},

	async removeEntry(keyValues, odataRequest) {
		requireIfMatch(this, odataRequest, `Deleting sales order ${keyValues.SalesOrder}`);
		const items = await this.base.getEntityInterface('A_SalesOrderItem');
		const delivered = (await items.getAllEntries(odataRequest, true)).some(
			(row) =>
				row.SalesOrder === keyValues.SalesOrder &&
				(row.DeliveryStatus === 'B' || row.DeliveryStatus === 'C')
		);
		// As on S/4HANA: an order with a delivery cannot be deleted.
		if (delivered)
			this.throwError(`Sales order ${keyValues.SalesOrder} has subsequent documents.`, 400);
		await this.base.removeEntry(keyValues, odataRequest);
		for (const [entitySet, keyNames] of Object.entries(KEYS)) {
			const target = await this.base.getEntityInterface(entitySet);
			const rows = (await target.getAllEntries(odataRequest)).filter(
				(row) => row.SalesOrder === keyValues.SalesOrder
			);
			for (const row of rows) {
				const keys = { SalesOrder: row.SalesOrder };
				for (const name of keyNames) keys[name] = row[name];
				await target.removeEntry(keys, odataRequest);
			}
		}
	}
};
