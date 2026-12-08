// Checks what makes tests safe to run side by side: the number of workers SAP_TEST_WORKERS sets
// (sap-plugin/workers.ts), and references no two tests share (helpers/sales-order.ts).
import { test, expect } from '../../sap-plugin';
import { testWorkers } from '../../sap-plugin/workers';
import { newReference } from '../../helpers/sales-order';

test('SAP_TEST_WORKERS is a number or a share of the CPU cores, one when not set', () => {
	expect(testWorkers(undefined)).toBe(1);
	expect(testWorkers(' ')).toBe(1);
	expect(testWorkers('4')).toBe(4);
	expect(testWorkers(' 2 ')).toBe(2);
	expect(testWorkers('50%')).toBe('50%');
	expect(testWorkers('100%')).toBe('100%');
	for (const wrong of ['0', '-1', '1.5', 'two', '0%', '101%', '50 %', '%'])
		expect(() => testWorkers(wrong), wrong).toThrow(/SAP_TEST_WORKERS must be/);
});

test('references made in the same millisecond still differ and fit the customer reference', () => {
	const references = Array.from({ length: 1000 }, () => newReference());
	expect(new Set(references).size).toBe(references.length);
	for (const reference of references) {
		expect(reference).toMatch(/^PW-[0-9A-Z]+-[0-9A-F]{10}$/);
		// PurchaseOrderByCustomer in API_SALES_ORDER_SRV allows 35 characters.
		expect(reference.length).toBeLessThanOrEqual(35);
	}
});
