// Shared steps for tests of the S/4HANA sales chain: the API tests (tests/api/sales-order*.spec.ts)
// and the UI tests that prepare or check their data over the API (tests/fiori, tests/webgui).
import { randomBytes } from 'node:crypto';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { desc } from '@sap-cloud-sdk/odata-v2';
import { BigNumber } from 'bignumber.js';
import { expect } from '@playwright/test';
import type { Cleanup, SapApiFixtures } from '../sap-plugin/odata';

type SalesOrderClient = SapApiFixtures['salesOrder'];

export interface NewSalesOrder {
	salesOrder: string;
	soldToParty: string;
	material: string;
	unit: string;
	quantity: number;
}

/**
 * The order type the tests copy and create: the standard order's key (OR, shown as TA in German).
 * Types that deliver on saving (rush order, cash sale) would break the delivery test.
 */
const ORDER_TYPE = 'OR';

/** HigherLevelItem of a main item: S/4HANA sends the empty number as "0" (or "000000"). */
const isMainItem = (higherLevelItem: string | null | undefined) =>
	/^0*$/.test(higherLevelItem ?? '');

/** How every customer reference a test makes starts. */
const REFERENCE_PREFIX = 'PW-';

/**
 * A customer reference nobody else uses, to find the test's own documents. The random part keeps
 * tests apart that start in the same millisecond, in other workers or on other machines; the time
 * (`time`, now unless given) shows when it was made, also to `bun run test:leftovers`. 22
 * characters of the 35 PurchaseOrderByCustomer allows.
 */
export const newReference = (time = Date.now()) =>
	`${REFERENCE_PREFIX}${time.toString(36)}-${randomBytes(5).toString('hex')}`.toUpperCase();

/**
 * When `newReference` made this reference, in milliseconds since 1970; undefined for any other
 * value, such as a reference typed by hand that only starts like one.
 */
export function referenceTime(reference: string): number | undefined {
	const time = /^PW-([0-9A-Z]{1,9})-[0-9A-F]{10}$/.exec(reference)?.[1];
	return time === undefined ? undefined : Number.parseInt(time, 36);
}

/** A sales area, with the names the test data catalog uses (test-data/catalog.ts). */
export interface SalesArea {
	salesOrganization: string;
	distributionChannel: string;
	division: string;
}

/** Codes a new standard order can use, copied from an existing one (see `findOrderTemplate`). */
export interface OrderTemplate {
	salesOrderType: string;
	salesOrganization: string;
	distributionChannel: string;
	organizationDivision: string;
	soldToParty: string;
	material: string;
	unit: string;
	/** The plant of the template's item: with `plant` given, that plant. */
	plant: string;
}

/** How many of the newest candidates `findOrderTemplate` reads to find one no test made. */
const TEMPLATE_CANDIDATES = 50;

/** Whether an order was made by a test: its customer reference comes from `newReference`. */
const madeByTest = (purchaseOrderByCustomer: string | null | undefined) =>
	(purchaseOrderByCustomer ?? '').startsWith(REFERENCE_PREFIX);

/**
 * Organization, customer and material from the newest standard order without delivery or billing
 * block that is not rejected, and its first main item with a material, so the test does not depend
 * on how the system's customizing and master data are named.
 *
 * Orders made by tests are skipped: with tests running side by side, the newest order may be one
 * another test is still working with, such as one with a credit block or without stock. They are
 * skipped here rather than in $filter, which needs only the filters every S/4HANA serves.
 *
 * With `salesArea`, only orders of that sales area count, so its material can be sold there: a
 * test for a customer from the test data catalog takes the codes from the customer's sales area.
 * Orders for `notFor` are skipped too, such as the catalog's blocked customer, whose orders from
 * before the block may still be the newest. With `plant`, only an order with a main item from that
 * plant counts, and its material is one that plant has.
 */
export async function findOrderTemplate(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	{ salesArea, notFor, plant }: { salesArea?: SalesArea; notFor?: string; plant?: string } = {}
): Promise<OrderTemplate> {
	const { salesOrderApi: orders, salesOrderItemApi: items } = client;
	const candidates = await orders
		.requestBuilder()
		.getAll()
		.select(
			orders.schema.PURCHASE_ORDER_BY_CUSTOMER,
			orders.schema.SALES_ORDER_TYPE,
			orders.schema.SALES_ORGANIZATION,
			orders.schema.DISTRIBUTION_CHANNEL,
			orders.schema.ORGANIZATION_DIVISION,
			orders.schema.SOLD_TO_PARTY,
			orders.schema.TO_ITEM.select(
				items.schema.MATERIAL,
				items.schema.REQUESTED_QUANTITY_UNIT,
				items.schema.HIGHER_LEVEL_ITEM,
				items.schema.PRODUCTION_PLANT
			)
		)
		.filter(
			orders.schema.SALES_ORDER_TYPE.equals(ORDER_TYPE),
			orders.schema.DELIVERY_BLOCK_REASON.equals(''),
			orders.schema.HEADER_BILLING_BLOCK_REASON.equals(''),
			orders.schema.OVERALL_SD_DOCUMENT_REJECTION_STS.notEquals('C'),
			...(salesArea
				? [
						orders.schema.SALES_ORGANIZATION.equals(salesArea.salesOrganization),
						orders.schema.DISTRIBUTION_CHANNEL.equals(salesArea.distributionChannel),
						orders.schema.ORGANIZATION_DIVISION.equals(salesArea.division)
					]
				: [])
		)
		// The newest: old, migrated orders are the likeliest to use blocked material or types.
		.orderBy(desc(orders.schema.SALES_ORDER))
		.top(TEMPLATE_CANDIDATES)
		.execute(sapApi);
	// A main item with a material, from `plant` when given.
	const usable = (item: (typeof candidates)[number]['toItem'][number]) =>
		isMainItem(item.higherLevelItem) &&
		Boolean(item.material) &&
		(plant === undefined || item.productionPlant === plant);
	const template = candidates.find(
		(order) =>
			!madeByTest(order.purchaseOrderByCustomer) &&
			(notFor === undefined || order.soldToParty !== notFor) &&
			order.toItem.some(usable)
	);
	const where = salesArea
		? ` in sales area ${salesArea.salesOrganization}/${salesArea.distributionChannel}/${salesArea.division}`
		: '';
	const skipped = [
		'made by tests (reference PW-…)',
		...(notFor === undefined ? [] : [`for customer ${notFor}`]),
		plant === undefined
			? 'without a main item with a material'
			: `without a main item from plant ${plant}`
	].join(' or ');
	if (!template)
		throw new Error(
			candidates.length > 0
				? `the ${candidates.length} newest unblocked sales orders${where} were all ${skipped}: no order to copy codes from`
				: `the service returned no unblocked sales order${where} to copy codes from`
		);
	const templateItem = template.toItem.find(usable);
	expect(templateItem, 'the template order has no main item with a material').toBeDefined();
	return {
		salesOrderType: template.salesOrderType ?? '',
		salesOrganization: template.salesOrganization ?? '',
		distributionChannel: template.distributionChannel ?? '',
		organizationDivision: template.organizationDivision ?? '',
		soldToParty: template.soldToParty ?? '',
		material: templateItem?.material ?? '',
		plant: templateItem?.productionPlant ?? '',
		unit: templateItem?.requestedQuantityUnit ?? ''
	};
}

/** Deletes a sales order, with its items. */
export const deleteOrder = (
	client: SalesOrderClient,
	sapApi: HttpDestination,
	salesOrder: string
) =>
	client.salesOrderApi
		.requestBuilder()
		.delete(salesOrder)
		// The order has an ETag; If-Match: * deletes it whatever the test changed.
		.ignoreVersionIdentifier()
		.execute(sapApi);

/** Registers the deletion of a sales order the test created over the API. */
export function deleteAfterTest(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	salesOrder: string
) {
	cleanup(`delete sales order ${salesOrder}`, () => deleteOrder(client, sapApi, salesOrder));
}

/**
 * A new sales order with one item from these codes, not yet sent: header and item go in one
 * request (`orders.requestBuilder().create(draft)`).
 */
export function salesOrderDraft(
	client: SalesOrderClient,
	template: OrderTemplate,
	reference: string,
	quantity = 2
) {
	const { salesOrderApi: orders, salesOrderItemApi: items } = client;
	return orders
		.entityBuilder()
		.salesOrderType(template.salesOrderType)
		.salesOrganization(template.salesOrganization)
		.distributionChannel(template.distributionChannel)
		.organizationDivision(template.organizationDivision)
		.soldToParty(template.soldToParty)
		.purchaseOrderByCustomer(reference)
		.toItem([
			items
				.entityBuilder()
				.salesOrderItem('10')
				.material(template.material)
				.requestedQuantity(new BigNumber(quantity))
				.requestedQuantityUnit(template.unit)
				.build()
		])
		.build();
}

/**
 * Creates a sales order with one item (header and item in one request) from the codes of
 * `findOrderTemplate`, or of `template` when given, and registers its deletion.
 */
export async function createSalesOrder(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	reference: string,
	quantity = 2,
	template?: OrderTemplate
): Promise<NewSalesOrder> {
	const { salesOrderApi: orders } = client;
	const codes = template ?? (await findOrderTemplate(client, sapApi));
	const { soldToParty, material, unit } = codes;

	const draft = salesOrderDraft(client, codes, reference, quantity);
	const created = await orders.requestBuilder().create(draft).execute(sapApi);
	// The system assigns the number.
	expect(created.salesOrder).toBeTruthy();
	deleteAfterTest(client, sapApi, cleanup, created.salesOrder);
	return { salesOrder: created.salesOrder, soldToParty, material, unit, quantity };
}

/** The sales orders with this customer reference, read once: none for an order SAP refused. */
export function readByReference(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	reference: string
) {
	const { salesOrderApi: orders } = client;
	return orders
		.requestBuilder()
		.getAll()
		.select(
			orders.schema.SALES_ORDER,
			orders.schema.SOLD_TO_PARTY,
			orders.schema.PURCHASE_ORDER_BY_CUSTOMER
		)
		.filter(orders.schema.PURCHASE_ORDER_BY_CUSTOMER.equals(reference))
		.execute(sapApi);
}

/**
 * For orders the test saves in the UI: call it before saving. After the test it deletes every
 * sales order with this customer reference, also when the test failed before it found the order.
 */
export function deleteByReferenceAfterTest(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	reference: string
) {
	cleanup(`delete sales orders with customer reference ${reference}`, async () => {
		for (const { salesOrder } of await readByReference(client, sapApi, reference))
			await deleteOrder(client, sapApi, salesOrder);
	});
}

/**
 * The one sales order with this customer reference, for an order the test saved in the UI: waits
 * until the API can read it (SAP may save it a moment after the success message). Its deletion
 * comes from `deleteByReferenceAfterTest`, registered before saving.
 */
export async function findSalesOrderByReference(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	reference: string
) {
	let found: Awaited<ReturnType<typeof readByReference>> = [];
	await expect
		.poll(
			async () => {
				found = await readByReference(client, sapApi, reference);
				return found.length;
			},
			{ message: `no sales order with the customer reference ${reference}`, timeout: 15_000 }
		)
		.toBeGreaterThan(0);
	expect(found, `more than one sales order with the customer reference ${reference}`).toHaveLength(
		1
	);
	return found[0];
}

/** A sales order a test made, by its customer reference from `newReference`. */
export interface TestOrder {
	salesOrder: string;
	reference: string;
}

/**
 * Every sales order whose customer reference starts like one from `newReference`, read
 * `pageSize` at a time. Each page starts after the last order number of the one before, not at a
 * count ($skip): tests that delete orders meanwhile would shift the count past an order. It ends
 * at an empty page, so a service that pages at fewer rows cannot end the list early. The range
 * `ge 'PW-' and lt 'PW.'` holds exactly the test references ('.' follows '-'): it needs only
 * comparisons, which every S/4HANA serves, not the filter function startswith.
 */
export async function findTestOrders(
	client: SalesOrderClient,
	sapApi: HttpDestination,
	pageSize = 500
): Promise<TestOrder[]> {
	const { salesOrderApi: orders } = client;
	const found: TestOrder[] = [];
	for (let after: string | undefined; ;) {
		const page = await orders
			.requestBuilder()
			.getAll()
			.select(orders.schema.SALES_ORDER, orders.schema.PURCHASE_ORDER_BY_CUSTOMER)
			.filter(
				orders.schema.PURCHASE_ORDER_BY_CUSTOMER.greaterOrEqual(REFERENCE_PREFIX),
				orders.schema.PURCHASE_ORDER_BY_CUSTOMER.lessThan('PW.'),
				...(after === undefined ? [] : [orders.schema.SALES_ORDER.greaterThan(after)])
			)
			.orderBy(orders.schema.SALES_ORDER)
			.top(pageSize)
			.execute(sapApi);
		if (page.length === 0) return found;
		const last = page.at(-1)!.salesOrder;
		if (last === after)
			throw new Error(
				`the sales order service returned order ${last} again: it ignores the filter`
			);
		after = last;
		for (const { salesOrder, purchaseOrderByCustomer } of page)
			found.push({ salesOrder, reference: purchaseOrderByCustomer ?? '' });
	}
}
