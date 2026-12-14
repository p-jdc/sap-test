// Lookups of the test data catalog: for a key whose catalog entry has `lookup`, the data is found
// in the SAP system under test when the values file has none for it. A value in the file always
// wins. sap-plugin/test-data-lookup.ts runs these once per worker and key, only for a test that
// asks for the key.
//
// A lookup only reads. It checks in the system what the catalog entry says the data must be, and
// answers `{ skip }` with what it looked for when nothing matches: the test is skipped then, as
// without a value. It picks the same data on every run while the system's data stays the same
// (sorted, never "any"), so two runs can be compared.
//
// Adding one: `lookup` in the entry of test-data/catalog.ts, a function here under the same key,
// and mock data for it under odata/mock/data that the mock's behaviour agrees with.
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { asc, or } from '@sap-cloud-sdk/odata-v2';
import { findOrderTemplate } from '../helpers/sales-order';
import { apiBusinessPartner } from '../odata/clients/API_BUSINESS_PARTNER';
import { apiProductSrv } from '../odata/clients/API_PRODUCT_SRV';
import { apiSalesOrderSrv } from '../odata/clients/API_SALES_ORDER_SRV';
import type { TestDataKey, TestDataValue } from './catalog';

export type Found<K extends TestDataKey> = { value: TestDataValue<K> } | { skip: string };
export type Lookup<K extends TestDataKey> = (sapApi: HttpDestination) => Promise<Found<K>>;

/** How many materials of a sales area `material-not-in-plant` checks, newest last. */
const MATERIAL_CANDIDATES = 200;
/** Materials per request when reading their plant data: keeps the $filter short. */
const CHUNK = 20;

const chunks = <T>(list: T[], size: number): T[][] =>
	Array.from({ length: Math.ceil(list.length / size) }, (_, index) =>
		list.slice(index * size, (index + 1) * size)
	);

/**
 * The sales area and plant of the order the sales order tests copy their codes from, so that the
 * data found here fits the order it is put into.
 */
async function templateOrder(sapApi: HttpDestination) {
	return findOrderTemplate(apiSalesOrderSrv(), sapApi);
}

export const lookups: { [K in TestDataKey]?: Lookup<K> } = {
	'customer-blocked': async (sapApi) => {
		const template = await templateOrder(sapApi);
		const area = {
			salesOrganization: template.salesOrganization,
			distributionChannel: template.distributionChannel,
			division: template.organizationDivision
		};
		const { customerSalesAreaApi: areas } = apiBusinessPartner();
		const [blocked] = await areas
			.requestBuilder()
			.getAll()
			.select(areas.schema.CUSTOMER)
			.filter(
				areas.schema.SALES_ORGANIZATION.equals(area.salesOrganization),
				areas.schema.DISTRIBUTION_CHANNEL.equals(area.distributionChannel),
				areas.schema.DIVISION.equals(area.division),
				areas.schema.ORDER_IS_BLOCKED_FOR_CUSTOMER.notEquals(''),
				areas.schema.DELETION_INDICATOR.equals(false),
				// The template's own customer would be the one the test checks the order with.
				areas.schema.CUSTOMER.notEquals(template.soldToParty)
			)
			.orderBy(asc(areas.schema.CUSTOMER))
			.top(1)
			.execute(sapApi);
		const where = `${area.salesOrganization}/${area.distributionChannel}/${area.division}`;
		if (!blocked)
			return {
				skip: `no customer with an order block in sales area ${where}, the sales area of the newest order the tests copy their codes from`
			};
		return { value: { customer: blocked.customer, ...area } };
	},

	'material-not-in-plant': async (sapApi) => {
		const template = await templateOrder(sapApi);
		// A service or other item without a plant: no plant to look for a material without.
		if (!template.plant)
			return {
				skip: `the item of the newest order the tests copy their codes from names no plant`
			};
		const {
			productApi: products,
			productPlantApi: plants,
			productSalesDeliveryApi: sales
		} = apiProductSrv();
		// Sold in the template's sales area and not blocked there, so the plant is the only reason
		// to refuse it.
		const sold = await sales
			.requestBuilder()
			.getAll()
			.select(sales.schema.PRODUCT, sales.schema.SALES_MEASURE_UNIT)
			.filter(
				sales.schema.PRODUCT_SALES_ORG.equals(template.salesOrganization),
				sales.schema.PRODUCT_DISTRIBUTION_CHNL.equals(template.distributionChannel),
				sales.schema.PRODUCT_SALES_STATUS.equals(''),
				sales.schema.IS_MARKED_FOR_DELETION.equals(false)
			)
			.orderBy(asc(sales.schema.PRODUCT))
			.top(MATERIAL_CANDIDATES)
			.execute(sapApi);
		for (const chunk of chunks(sold, CHUNK)) {
			const names = chunk.map((row) => row.product);
			const inPlant = await plants
				.requestBuilder()
				.getAll()
				.select(plants.schema.PRODUCT)
				.filter(
					plants.schema.PLANT.equals(template.plant),
					or(names.map((name) => plants.schema.PRODUCT.equals(name)))
				)
				.execute(sapApi);
			const has = new Set(inPlant.map((row) => row.product));
			const without = chunk.filter((row) => !has.has(row.product));
			if (without.length === 0) continue;
			// Not blocked or deleted as a whole, which SAP would refuse first.
			const usable = await products
				.requestBuilder()
				.getAll()
				.select(products.schema.PRODUCT, products.schema.BASE_UNIT)
				.filter(
					products.schema.CROSS_PLANT_STATUS.equals(''),
					products.schema.IS_MARKED_FOR_DELETION.equals(false),
					or(without.map((row) => products.schema.PRODUCT.equals(row.product)))
				)
				.orderBy(asc(products.schema.PRODUCT))
				.execute(sapApi);
			const product = usable[0];
			if (!product) continue;
			const unit =
				without.find((row) => row.product === product.product)?.salesMeasureUnit ||
				product.baseUnit ||
				undefined;
			// The test copies its order from this sales area: the material is sold there.
			const salesArea = {
				salesOrganization: template.salesOrganization,
				distributionChannel: template.distributionChannel,
				division: template.organizationDivision
			};
			return { value: { material: product.product, plant: template.plant, unit, salesArea } };
		}
		return {
			skip: `none of the ${sold.length} materials sold in sales area ${template.salesOrganization}/${template.distributionChannel} lacks plant data in plant ${template.plant}, the plant of the newest order the tests copy their codes from`
		};
	}
};
