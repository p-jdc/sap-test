// KI-generiert, geprüft von: <Name>
// What every OData service of the landscape must do as the protocol says, checked on the SAP
// Gateway sample service GWSAMPLE_BASIC, which ships with every ABAP system: optimistic locking
// with ETags, errors in Gateway's format, empty results of $filter and $expand, and paging. The
// local mock (bun run test:api:mock) does the same (odata/mock/data/GWSAMPLE_BASIC/ProductSet.js).
// An atomic changeset in $batch follows with its own test.
import { asc } from '@sap-cloud-sdk/odata-v2';
import { BigNumber } from 'bignumber.js';
import { test, expect, odataError } from '../../sap-plugin/odata';
import { createProduct, newProductId } from '../../helpers/products';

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
