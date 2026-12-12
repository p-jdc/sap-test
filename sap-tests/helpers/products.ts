// Products of the SAP Gateway sample service GWSAMPLE_BASIC for the API tests
// (tests/api/gwsample-basic.spec.ts, tests/api/odata-protocol.spec.ts): each test makes its own.
import { randomBytes } from 'node:crypto';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { BigNumber } from 'bignumber.js';
import { expect } from '@playwright/test';
import type { Cleanup, SapApiFixtures } from '../sap-plugin/odata';

type GwsampleClient = SapApiFixtures['gwsample'];

/**
 * A product ID nobody else uses. ProductID allows 10 characters, too few for the time and a random
 * part, so it is all random: tests that start in the same millisecond still get different ones.
 * The "PW" in front sorts it after the products the system ships with (HT-…, on the mock MK-…).
 */
export const newProductId = () => `PW${randomBytes(4).toString('hex').toUpperCase()}`;

/**
 * Creates a product with a new ID and registers its deletion. Its codes (type, supplier, tax,
 * unit, currency) come from an existing product, so the test does not depend on how the system's
 * customizing names them.
 */
export async function createProduct(
	gwsample: GwsampleClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	{ name = 'Playwright test product', price = '9.99' } = {}
) {
	const { productSetApi: products } = gwsample;
	const [template] = await products.requestBuilder().getAll().top(1).execute(sapApi);
	expect(template, 'the service returned no product to copy codes from').toBeDefined();
	const productId = newProductId();
	const draft = products
		.entityBuilder()
		.productId(productId)
		.typeCode(template.typeCode)
		.category(template.category)
		.name(name)
		.supplierId(template.supplierId)
		.taxTarifCode(template.taxTarifCode)
		.measureUnit(template.measureUnit)
		.currencyCode(template.currencyCode)
		.price(new BigNumber(price))
		.build();
	await products.requestBuilder().create(draft).execute(sapApi);
	cleanup(`delete product ${productId}`, () =>
		products.requestBuilder().delete(productId).execute(sapApi)
	);
	return productId;
}
