// The test data catalog: master data the tests need but cannot create themselves, named by what it
// is for. Each entry says what the data must be in SAP; the values for one SAP system and client are
// in a JSON file next to this one, which is not committed (README, "Test data"). A test asks for an
// entry with the `testData` fixture: `const { customer } = testData('customer-blocked')`.
//
// Adding an entry: a key that says what the data is for, a description a person can set the data
// up from, and the same key with made-up values in example.json.
import { z } from 'zod';

const required = z.string().trim().min(1);

/** A customer in one sales area. */
const customerInSalesArea = z.strictObject({
	customer: required,
	salesOrganization: required,
	distributionChannel: required,
	division: required
});

/** A material in one plant. */
const materialInPlant = z.strictObject({
	material: required,
	plant: required
});

const entry = <S extends z.ZodType>(schema: S, description: string) => ({ schema, description });

export const catalog = {
	'customer-blocked': entry(
		customerInSalesArea,
		'A customer with an order block in this sales area (business partner, sales area data: Order Block), so SAP refuses a new sales order for it.'
	),
	'customer-credit-limit-exceeded': entry(
		customerInSalesArea,
		'A customer whose credit limit in credit management (UKM_BP) is used up, so a new sales order for it is saved with a credit block.'
	),
	'material-not-in-plant': entry(
		materialInPlant,
		'A material that exists but has no plant data for this plant (no plant view in MM01), so SAP refuses an item for it in that plant.'
	),
	'material-no-stock': entry(
		materialInPlant,
		'A material with plant data in this plant but no unrestricted-use stock, so the availability check confirms nothing and goods issue fails.'
	)
};

export type TestDataKey = keyof typeof catalog;
export type TestDataValue<K extends TestDataKey> = z.infer<(typeof catalog)[K]['schema']>;
