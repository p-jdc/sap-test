import { describe, expect, test } from 'vitest';
import { testDataNamed } from './test-data.js';

const KNOWN = ['customer-blocked', 'material-no-stock'];

describe('the test data a plan names', () => {
	test('are the catalog keys that stand in it as words of their own, in the catalog order', () => {
		const plan = 'Needs `material-no-stock` and a blocked customer (customer-blocked).';
		expect(testDataNamed(plan, KNOWN)).toEqual([
			{ key: 'customer-blocked' },
			{ key: 'material-no-stock' }
		]);
		expect(testDataNamed('a customer-blocked-twice and my-material-no-stock', KNOWN)).toEqual([]);
		expect(testDataNamed('nothing of the kind', KNOWN)).toEqual([]);
	});

	test('and the keys it proposes, each once, with what the data must be', () => {
		const plan = [
			'**Test data**',
			'- `customer-delivery-blocked` (new): a customer with a delivery block',
			'- `material-batch` (new)',
			'- `customer-delivery-blocked` (new): said again',
			'- `customer-blocked` (new): the catalog has it',
			'- `some-code` is no proposal',
			'- **`customer-credit-hold`** (New): not written to the letter',
			'- `vendor` (new): one word'
		].join('\n');
		expect(testDataNamed(plan, KNOWN)).toEqual([
			{ key: 'customer-blocked' },
			{ key: 'customer-delivery-blocked', proposal: 'a customer with a delivery block' },
			{ key: 'material-batch' },
			{ key: 'customer-credit-hold', proposal: 'not written to the letter' },
			{ key: 'vendor', proposal: 'one word' }
		]);
	});
});
