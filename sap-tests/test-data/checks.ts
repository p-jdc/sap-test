// Checks of the test data catalog: whether a value from the values file still is what its catalog
// entry says, in the SAP system under test. A blocked customer whose block was lifted, a material
// that got stock, a customer that was archived: the test would fail, or pass for the wrong reason,
// while nothing is wrong with the application. The environment preflight runs them for every
// value of the file (sap-plugin/preflight.ts), and the `testData` fixture before it hands a value
// to a test, which is skipped as "system not ready" when its data no longer holds.
//
// A check only reads, through the OData clients, and answers with a code of
// sap-plugin/preflight-problems.ts or nothing: never with a value, which is company master data.
// Only what a standard API can tell is checked; a credit limit, a factory calendar or a posting
// period is not. A value found by a lookup (lookups.ts) is not checked: the lookup chose it by
// these same rules.
//
// Adding one: a function here under the catalog key, and mock data under odata/mock/data that the
// value in odata/mock/test-data.json passes.
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { BigNumber } from 'bignumber.js';
import { apiBusinessPartner } from '../odata/clients/API_BUSINESS_PARTNER';
import { apiMaterialStockSrv } from '../odata/clients/API_MATERIAL_STOCK_SRV';
import { apiProductSrv } from '../odata/clients/API_PRODUCT_SRV';
import type { PreflightProblem } from '../sap-plugin/preflight-problems';
import type { TestDataKey, TestDataValue } from './catalog';

export type Check<K extends TestDataKey> = (
	sapApi: HttpDestination,
	value: TestDataValue<K>
) => Promise<PreflightProblem | undefined>;

type SalesArea = { salesOrganization: string; distributionChannel: string; division: string };

/** Whether the customer is in the sales area, and whether it is blocked for orders there. */
async function customerIn(
	sapApi: HttpDestination,
	{ customer, ...area }: SalesArea & { customer: string }
): Promise<'missing' | 'blocked' | 'open'> {
	const { customerApi: customers, customerSalesAreaApi: areas } = apiBusinessPartner();
	const [central] = await customers
		.requestBuilder()
		.getAll()
		.select(
			customers.schema.CUSTOMER,
			customers.schema.ORDER_IS_BLOCKED_FOR_CUSTOMER,
			customers.schema.DELETION_INDICATOR
		)
		.filter(customers.schema.CUSTOMER.equals(customer))
		.top(1)
		.execute(sapApi);
	if (!central || central.deletionIndicator) return 'missing';
	const [inArea] = await areas
		.requestBuilder()
		.getAll()
		.select(
			areas.schema.CUSTOMER,
			areas.schema.ORDER_IS_BLOCKED_FOR_CUSTOMER,
			areas.schema.DELETION_INDICATOR
		)
		.filter(
			areas.schema.CUSTOMER.equals(customer),
			areas.schema.SALES_ORGANIZATION.equals(area.salesOrganization),
			areas.schema.DISTRIBUTION_CHANNEL.equals(area.distributionChannel),
			areas.schema.DIVISION.equals(area.division)
		)
		.top(1)
		.execute(sapApi);
	if (!inArea || inArea.deletionIndicator) return 'missing';
	return central.orderIsBlockedForCustomer || inArea.orderIsBlockedForCustomer ? 'blocked' : 'open';
}

/** A customer a test orders for: there, and not blocked. */
async function orderingCustomer(
	sapApi: HttpDestination,
	value: SalesArea & { customer: string }
): Promise<PreflightProblem | undefined> {
	const state = await customerIn(sapApi, value);
	if (state === 'missing') return 'customerMissing';
	if (state === 'blocked') return 'customerBlocked';
	return undefined;
}

/** Whether the material exists, is not blocked as a whole and not marked for deletion. */
async function materialUsable(sapApi: HttpDestination, material: string): Promise<boolean> {
	const { productApi: products } = apiProductSrv();
	const [product] = await products
		.requestBuilder()
		.getAll()
		.select(
			products.schema.PRODUCT,
			products.schema.CROSS_PLANT_STATUS,
			products.schema.IS_MARKED_FOR_DELETION
		)
		.filter(products.schema.PRODUCT.equals(material))
		.top(1)
		.execute(sapApi);
	return product !== undefined && !product.crossPlantStatus && !product.isMarkedForDeletion;
}

/** Whether the material is sold in the sales area's organization and channel, unblocked. */
async function materialSold(
	sapApi: HttpDestination,
	material: string,
	area: SalesArea
): Promise<boolean> {
	const { productSalesDeliveryApi: sales } = apiProductSrv();
	const [row] = await sales
		.requestBuilder()
		.getAll()
		.select(sales.schema.PRODUCT, sales.schema.PRODUCT_SALES_STATUS)
		.filter(
			sales.schema.PRODUCT.equals(material),
			sales.schema.PRODUCT_SALES_ORG.equals(area.salesOrganization),
			sales.schema.PRODUCT_DISTRIBUTION_CHNL.equals(area.distributionChannel),
			sales.schema.IS_MARKED_FOR_DELETION.equals(false)
		)
		.top(1)
		.execute(sapApi);
	return row !== undefined && !row.productSalesStatus;
}

/** Whether the material has plant data in the plant. */
async function materialInPlant(
	sapApi: HttpDestination,
	material: string,
	plant: string
): Promise<boolean> {
	const { productPlantApi: plants } = apiProductSrv();
	const [row] = await plants
		.requestBuilder()
		.getAll()
		.select(plants.schema.PRODUCT)
		.filter(plants.schema.PRODUCT.equals(material), plants.schema.PLANT.equals(plant))
		.top(1)
		.execute(sapApi);
	return row !== undefined;
}

/** The stock type of unrestricted-use stock in API_MATERIAL_STOCK_SRV. */
const UNRESTRICTED = '01';

/**
 * The material's unrestricted-use stock per plant, in its base unit: the plant's own stock, not
 * consignment or a sales order's (no special stock type).
 */
export async function unrestrictedStock(
	sapApi: HttpDestination,
	material: string,
	plant?: string
): Promise<Map<string, BigNumber>> {
	const { matlStkInAcctModApi: stock } = apiMaterialStockSrv();
	const rows = await stock
		.requestBuilder()
		.getAll()
		.select(stock.schema.PLANT, stock.schema.MATL_WRHS_STK_QTY_IN_MATL_BASE_UNIT)
		.filter(
			stock.schema.MATERIAL.equals(material),
			...(plant === undefined ? [] : [stock.schema.PLANT.equals(plant)]),
			stock.schema.INVENTORY_STOCK_TYPE.equals(UNRESTRICTED),
			stock.schema.INVENTORY_SPECIAL_STOCK_TYPE.equals('')
		)
		.execute(sapApi);
	const perPlant = new Map<string, BigNumber>();
	for (const row of rows) {
		const quantity = row.matlWrhsStkQtyInMatlBaseUnit ?? new BigNumber(0);
		perPlant.set(row.plant, (perPlant.get(row.plant) ?? new BigNumber(0)).plus(quantity));
	}
	return perPlant;
}

const hasStock = (perPlant: Map<string, BigNumber>, at: BigNumber.Value = 0) =>
	[...perPlant.values()].some((quantity) => quantity.isGreaterThan(at));

/** A customer who orders a material: both usable in the sales area. */
const customerAndMaterial = async (
	sapApi: HttpDestination,
	value: SalesArea & { customer: string; material: string }
): Promise<PreflightProblem | undefined> =>
	(await orderingCustomer(sapApi, value)) ??
	((await materialUsable(sapApi, value.material)) ? undefined : 'materialMissing') ??
	((await materialSold(sapApi, value.material, value)) ? undefined : 'materialNotSold');

/** How many sales units sales-order-units.spec.ts orders and delivers. */
const ORDERED_SALES_UNITS = 3;

export const checks: { [K in TestDataKey]?: Check<K> } = {
	'customer-blocked': async (sapApi, value) => {
		const state = await customerIn(sapApi, value);
		if (state === 'missing') return 'customerMissing';
		if (state === 'open') return 'customerNotBlocked';
		return undefined;
	},

	'customer-credit-limit-exceeded': orderingCustomer,

	'material-not-in-plant': async (sapApi, value) => {
		if (!(await materialUsable(sapApi, value.material))) return 'materialMissing';
		if (await materialInPlant(sapApi, value.material, value.plant)) return 'materialInPlant';
		if (value.salesArea && !(await materialSold(sapApi, value.material, value.salesArea)))
			return 'materialNotSold';
		return undefined;
	},

	'material-no-stock': async (sapApi, value) => {
		if (!(await materialUsable(sapApi, value.material))) return 'materialMissing';
		if (!(await materialInPlant(sapApi, value.material, value.plant))) return 'materialNotInPlant';
		const stock = await unrestrictedStock(sapApi, value.material, value.plant);
		return hasStock(stock) ? 'materialHasStock' : undefined;
	},

	'material-price-valid-until': customerAndMaterial,
	'order-currency-no-places': customerAndMaterial,
	'order-currency-three-places': customerAndMaterial,
	'customer-closed-day': customerAndMaterial,

	'order-alternative-unit': async (sapApi, value) => {
		const problem = await customerAndMaterial(sapApi, value);
		if (problem) return problem;
		// numerator base units make denominator sales units.
		const needed = new BigNumber(ORDERED_SALES_UNITS)
			.times(value.numerator)
			.dividedBy(value.denominator);
		const stock = await unrestrictedStock(sapApi, value.material);
		return [...stock.values()].some((quantity) => quantity.isGreaterThanOrEqualTo(needed))
			? undefined
			: 'materialLowStock';
	}
};
