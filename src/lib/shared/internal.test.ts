/**
 * Which tests a person who does not write tests gets to see and run. A folder wrongly counted as
 * internal hides someone's tests without any error.
 */
import { expect, test } from 'vitest';

import { businessScope, isInternal, searchSpecs } from './internal.js';

test.each<[string, boolean]>([
	['_plugin/sap-plugin.spec.ts', true],
	['_mfs/channel.spec.mts', true],
	['_idoc/inbox.spec.mts', true],
	['_odata/mock.spec.mts', true],
	['_agents/seed.spec.ts', true],
	['_reference/gold-standard.spec.ts', true],
	['_demo/order-form.spec.ts', false],
	['fiori/create-order.spec.ts', false],
	['fiori/demokit/cart.spec.ts', false],
	['webgui/_drafts/va01.spec.ts', false],
	['api/sales-order.spec.ts', false],
	['smoke.spec.ts', false],
	['_smoke.spec.ts', false]
])('%s internal: %s', (file, internal) => {
	expect(isInternal(file)).toBe(internal);
});

test('"Run all tests" covers the business folders once each, without internal and demo tests', () => {
	expect(
		businessScope([
			'_agents/seed.spec.ts',
			'_demo/order-form.spec.ts',
			'_plugin/webgui.spec.ts',
			'api/sales-order.spec.ts',
			'fiori/create-order.spec.ts',
			'fiori/demokit/cart.spec.ts',
			'smoke.spec.ts',
			'webgui/display-order.spec.ts'
		])
	).toEqual(['api', 'fiori', 'smoke.spec.ts', 'webgui']);
	expect(businessScope(['_demo/order-form.spec.ts', '_plugin/webgui.spec.ts'])).toEqual([]);
});

const files = [
	{ file: 'fiori/create-order.spec.ts', tests: [{ title: 'create a sales order' }] },
	{
		file: 'fiori/cart.spec.ts',
		tests: [{ title: 'add a product' }, { title: 'order as a guest' }]
	}
];
const name = (f: { file: string }) => f.file;

test('a search finds tests by title and whole files by name, whatever the case', () => {
	expect(searchSpecs(files, '  ', name)).toBe(files);
	expect(searchSpecs(files, 'CART', name)).toEqual([files[1]]);
	expect(searchSpecs(files, 'Order', name)).toEqual([
		files[0],
		{ file: 'fiori/cart.spec.ts', tests: [{ title: 'order as a guest' }] }
	]);
	expect(searchSpecs(files, 'delivery', name)).toEqual([]);
});
