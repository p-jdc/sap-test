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

type Template = Awaited<ReturnType<typeof productTemplate>>;

/**
 * An existing product to copy codes from (type, supplier, tax, unit, currency), so a test does not
 * depend on how the system's customizing names them.
 */
export async function productTemplate(gwsample: GwsampleClient, sapApi: HttpDestination) {
	const { productSetApi: products } = gwsample;
	const [template] = await products.requestBuilder().getAll().top(1).execute(sapApi);
	expect(template, 'the service returned no product to copy codes from').toBeDefined();
	return template;
}

/** A new product with the codes of `template`, not yet sent. */
export function productDraft(
	gwsample: GwsampleClient,
	template: Template,
	productId: string,
	{ name = 'Playwright test product', price = '9.99' } = {}
) {
	return gwsample.productSetApi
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
}

/** Registers the deletion of a product the test created. */
export function deleteProductAfterTest(
	gwsample: GwsampleClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	productId: string
) {
	cleanup(`delete product ${productId}`, () =>
		gwsample.productSetApi.requestBuilder().delete(productId).execute(sapApi)
	);
}

/** Creates a product with a new ID and registers its deletion. */
export async function createProduct(
	gwsample: GwsampleClient,
	sapApi: HttpDestination,
	cleanup: Cleanup,
	options: { name?: string; price?: string } = {}
) {
	const template = await productTemplate(gwsample, sapApi);
	const productId = newProductId();
	const draft = productDraft(gwsample, template, productId, options);
	await gwsample.productSetApi.requestBuilder().create(draft).execute(sapApi);
	deleteProductAfterTest(gwsample, sapApi, cleanup, productId);
	return productId;
}
