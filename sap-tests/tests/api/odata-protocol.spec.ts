// KI-generiert, geprüft von: <Name>
// What every OData service of the landscape must do as the protocol says, checked on the SAP
// Gateway sample service GWSAMPLE_BASIC, which ships with every ABAP system: optimistic locking
// with ETags, errors in Gateway's format, empty results of $filter and $expand, paging, and a
// changeset in $batch that is saved whole or not at all. The local mock (bun run test:api:mock)
// does the same (odata/mock/data/GWSAMPLE_BASIC/ProductSet.js, odata/mock/changesets.mts).
import { asc } from '@sap-cloud-sdk/odata-v2';
import { BigNumber } from 'bignumber.js';
import { test, expect, odataBatchError, odataError } from '../../sap-plugin/odata';
import {
	createProduct,
	deleteProductAfterTest,
	newProductId,
	productDraft,
	productTemplate
} from '../../helpers/products';

const ids = (rows: { productId: string }[]) => rows.map((row) => row.productId);

test('a change with an outdated ETag is refused with 412, and the newer change stays', async ({
	sapApi,
	gwsample,
	cleanup
}) => {
	const { productSetApi: products } = gwsample;
	const productId = await createProduct(gwsample, sapApi, cleanup, { price: '9.99' });
	const read = () => products.requestBuilder().getByKey(productId).execute(sapApi);

	// Two clients read the same product.
	const first = await read();
	const second = await read();
	expect(first.versionIdentifier, 'the service hands out an ETag').toBeTruthy();

	await test.step('the first changes it: the ETag changes', async () => {
		first.price = new BigNumber('19.99');
		await products.requestBuilder().update(first).execute(sapApi);
		const changed = await read();
		expect(changed.price?.toNumber()).toBe(19.99);
		expect(changed.versionIdentifier).not.toBe(second.versionIdentifier);
	});

	await test.step('the second, with the ETag it read, is refused', async () => {
		second.price = new BigNumber('29.99');
		const answer = await products
			.requestBuilder()
			.update(second)
			.execute(sapApi)
			.then(
				() => ({ refused: false as const }),
				(error: unknown) => ({ refused: odataError(error) })
			);
		expect(answer.refused, 'the change with the outdated ETag went through').not.toBe(false);
		if (answer.refused === false) return;
		expect(answer.refused.status).toBe(412);
		expect((await read()).price?.toNumber(), 'the first change stays').toBe(19.99);
	});
});

test("an entity that does not exist is answered with 404 in Gateway's error format", async ({
	sapApi,
	gwsample
}) => {
	const { productSetApi: products } = gwsample;
	// odataError fails the test with the original error when the answer is not in that format.
	const refused = await products
		.requestBuilder()
		.getByKey(newProductId())
		.execute(sapApi)
		.then(
			() => undefined,
			(error: unknown) => odataError(error)
		);
	expect(refused, 'a product with a new ID was found').toBeDefined();
	expect(refused?.status).toBe(404);
	expect(refused?.code).not.toBe('');
	expect(refused?.message).not.toBe('');
});

test('a $filter that matches nothing and an $expand without rows give empty lists', async ({
	sapApi,
	gwsample,
	cleanup
}) => {
	const { productSetApi: products } = gwsample;

	await test.step('$filter on an ID nobody uses', async () => {
		const none = await products
			.requestBuilder()
			.getAll()
			.filter(products.schema.PRODUCT_ID.equals(newProductId()))
			.execute(sapApi);
		expect(none).toEqual([]);
	});

	await test.step('$expand of a new product to its sales order items', async () => {
		const productId = await createProduct(gwsample, sapApi, cleanup);
		const product = await products
			.requestBuilder()
			.getByKey(productId)
			// OData V2: selecting a navigation property expands it.
			.select(products.schema.PRODUCT_ID, products.schema.TO_SALES_ORDER_LINE_ITEMS)
			.execute(sapApi);
		expect(product.productId).toBe(productId);
		expect(product.toSalesOrderLineItems).toEqual([]);
	});
});

test('pages with $top and $skip follow each other without gaps or overlaps', async ({
	sapApi,
	gwsample
}) => {
	const { productSetApi: products } = gwsample;
	// The first products by ID: those the system ships with. Products other tests create meanwhile
	// sort after them (helpers/products.ts), so the pages stay the same while they run.
	const PAGES = 3;
	const byId = () => products.requestBuilder().getAll().orderBy(asc(products.schema.PRODUCT_ID));

	const all = ids(await byId().top(PAGES).execute(sapApi));
	expect(all, `the service has at least ${PAGES} products`).toHaveLength(PAGES);
	const pages: string[] = [];
	for (let page = 0; page < PAGES; page++) {
		const rows = ids(await byId().top(1).skip(page).execute(sapApi));
		expect(rows, `page ${page + 1}`).toHaveLength(1);
		pages.push(...rows);
	}
	expect(pages).toEqual(all);
});

test('a changeset in $batch is saved whole or not at all', async ({
	sapApi,
	gwsample,
	cleanup
}) => {
	const { productSetApi: products } = gwsample;
	const template = await productTemplate(gwsample, sapApi);
	const create = (productId: string) =>
		products.requestBuilder().create(productDraft(gwsample, template, productId));
	const exists = async (productId: string) =>
		(
			await products
				.requestBuilder()
				.getAll()
				.filter(products.schema.PRODUCT_ID.equals(productId))
				.execute(sapApi)
		).length > 0;
	// Parts relative to the service, as in tests/api/gwsample-basic.spec.ts.
	const changeset = (...productIds: string[]) =>
		gwsample
			.batch(gwsample.changeset(...productIds.map(create)))
			.withSubRequestPathType('noPath')
			.execute(sapApi);

	await test.step('two new products: both are saved', async () => {
		const [first, second] = [newProductId(), newProductId()];
		deleteProductAfterTest(gwsample, sapApi, cleanup, first);
		deleteProductAfterTest(gwsample, sapApi, cleanup, second);
		const [answer] = await changeset(first, second);
		expect(answer?.isWriteResponses(), 'the changeset was refused').toBe(true);
		expect(await exists(first)).toBe(true);
		expect(await exists(second)).toBe(true);
	});

	await test.step('a new product and one whose ID exists: neither is saved', async () => {
		const taken = await createProduct(gwsample, sapApi, cleanup);
		const fresh = newProductId();
		// Only needed when the service saves the first part although the second fails; then the
		// test fails below, and the cleanup removes the product.
		cleanup(`delete product ${fresh} if it was saved`, () =>
			products
				.requestBuilder()
				.delete(fresh)
				.execute(sapApi)
				.catch(() => undefined)
		);
		// The taken ID alone: how the service refuses it, so the refusal of the changeset can be
		// shown to come from it and not from something else (a token, a field).
		const alone = await create(taken)
			.execute(sapApi)
			.then(
				() => undefined,
				(error: unknown) => odataError(error)
			);
		expect(alone, 'a product with a taken ID was saved').toBeDefined();
		if (!alone) return;
		expect(alone.status).toBeGreaterThanOrEqual(400);

		const [answer] = await changeset(fresh, taken);
		expect(answer?.isError(), 'the changeset with a taken ID went through').toBe(true);
		if (!answer?.isError()) return;
		const refused = odataBatchError(answer);
		expect(refused.status).toBe(alone.status);
		expect(refused.code).toBe(alone.code);
		// Gateway may add messages of its own in a changeset: the one that counts is an error.
		expect(
			refused.details.map((detail) => detail.severity),
			'the answer has a message of severity error'
		).toContain('error');
		expect(await exists(fresh), 'the first part of the changeset was saved').toBe(false);
	});
});
