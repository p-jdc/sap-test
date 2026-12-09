// KI-generiert, geprüft von: <Name>
// `bun run test:leftovers` (tools/leftovers.ts): finds the sales orders tests left behind by their
// customer reference, keeps the ones a run may still use and deletes only the old ones.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test, expect } from '../../sap-plugin/odata';
import {
	createSalesOrder,
	deleteByReferenceAfterTest,
	findTestOrders,
	newReference,
	referenceTime
} from '../../helpers/sales-order';

const root = join(import.meta.dirname, '..', '..');
const TWO_DAYS = 48 * 3_600_000;

/** Runs the command with this test's SAP_API_* and returns what it printed. */
async function leftovers(...args: string[]) {
	const { stdout } = await promisify(execFile)('bun', ['tools/leftovers.ts', ...args], {
		cwd: root,
		env: process.env
	});
	return stdout;
}

/** The part of the output that lists the orders old enough to delete. */
const oldPart = (output: string) => output.slice(output.indexOf('Older than 24 hours:'));

test('the time of a reference can be read back, other values have none', () => {
	const time = Date.UTC(2026, 11, 8, 12, 30);
	expect(referenceTime(newReference(time))).toBe(time);
	expect(referenceTime('PW-ANYTHING')).toBeUndefined();
	expect(referenceTime('4500012345')).toBeUndefined();
});

test('lists test orders older than a day and keeps the newer ones', async ({
	sapApi,
	salesOrder,
	cleanup
}) => {
	const oldReference = newReference(Date.now() - TWO_DAYS);
	const newOne = newReference();
	const old = await createSalesOrder(salesOrder, sapApi, cleanup, oldReference);
	const recent = await createSalesOrder(salesOrder, sapApi, cleanup, newOne);

	const found = await findTestOrders(salesOrder, sapApi);
	expect(found).toContainEqual({ salesOrder: old.salesOrder, reference: oldReference });
	expect(found).toContainEqual({ salesOrder: recent.salesOrder, reference: newOne });
	// The service applied the range: no order without a test reference.
	expect(found.filter(({ reference }) => !reference.startsWith('PW-'))).toEqual([]);
	// Read one at a time, the pages still reach both. Not the whole list: tests running side by
	// side add, change and delete test orders between the two reads.
	const onePerPage = await findTestOrders(salesOrder, sapApi, 1);
	expect(onePerPage).toContainEqual({ salesOrder: old.salesOrder, reference: oldReference });
	expect(onePerPage).toContainEqual({ salesOrder: recent.salesOrder, reference: newOne });

	const output = await leftovers();
	expect(oldPart(output)).toContain(`${old.salesOrder}  ${oldReference}`);
	expect(oldPart(output)).not.toContain(recent.salesOrder);
	expect(output).toContain('Delete them with: bun run test:leftovers --delete');
});

test('--delete deletes the old test orders only', async ({ sapApi, salesOrder, cleanup }) => {
	test.skip(
		process.env.SAP_API_MOCK !== '1',
		'on an SAP system it would also delete what other runs left behind'
	);
	const oldReference = newReference(Date.now() - TWO_DAYS);
	const newOne = newReference();
	// The command deletes the old order: its undo step deletes what is left by reference.
	deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, oldReference);
	const old = await createSalesOrder(salesOrder, sapApi, () => {}, oldReference);
	const recent = await createSalesOrder(salesOrder, sapApi, cleanup, newOne);

	const output = await leftovers('--delete');
	expect(output).toContain(`Deleted ${old.salesOrder}`);
	expect(output).not.toContain(`Deleted ${recent.salesOrder}`);
	const left = (await findTestOrders(salesOrder, sapApi)).map((order) => order.salesOrder);
	expect(left).not.toContain(old.salesOrder);
	expect(left).toContain(recent.salesOrder);
});
