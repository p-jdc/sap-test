// Sales orders tests left behind in the SAP system SAP_API_* names: orders whose customer
// reference comes from newReference() (PW-…) and is older than a day. A test deletes its own
// orders in `cleanup`; these are from runs that crashed or were killed, or whose cleanup failed.
// Lists them; deletes them only with --delete. It never runs by itself: a run on another computer
// may still be using an order, which is why it keeps every order younger than --older-than.
//
//   bun run test:leftovers                     list
//   bun run test:leftovers --delete            delete the ones older than 24 hours
//   bun run test:leftovers --older-than 48     another age, in hours
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { apiSalesOrderSrv } from '../odata/clients/API_SALES_ORDER_SRV';
import { deleteOrder, findTestOrders, referenceTime } from '../helpers/sales-order';
import type { TestOrder } from '../helpers/sales-order';
import { sapApiDestination } from '../sap-plugin/sap-api';

/** The most orders one call reads. More are listed on the next call, after deleting. */
const MAX = 1000;
const HOUR = 3_600_000;

const { values } = parseArgs({
	options: {
		delete: { type: 'boolean', default: false },
		'older-than': { type: 'string', default: '24' }
	}
});
const hours = Number(values['older-than']);
if (!Number.isFinite(hours) || hours < 1) {
	console.error(`--older-than takes a number of hours, at least 1, not "${values['older-than']}".`);
	process.exit(2);
}

const { destination, missing } = sapApiDestination();
if (!destination) {
	console.error(`Set ${missing.join(', ')} (sap-tests/.env): the system to look in.`);
	process.exit(2);
}
const client = apiSalesOrderSrv();
const found = await findTestOrders(client, destination, MAX);
const now = Date.now();
const old: TestOrder[] = [];
const recent: TestOrder[] = [];
const unknown: TestOrder[] = [];
for (const order of found) {
	const time = referenceTime(order.reference);
	if (time === undefined) unknown.push(order);
	else if (now - time >= hours * HOUR) old.push(order);
	else recent.push(order);
}

const where = destination.sapClient
	? `${destination.url}, client ${destination.sapClient}`
	: destination.url;
const line = ({ salesOrder, reference }: TestOrder) => {
	const time = referenceTime(reference);
	const made = time === undefined ? '' : `  made ${new Date(time).toISOString()}`;
	return `  ${salesOrder}  ${reference}${made}`;
};
console.log(`Sales orders with a test reference (PW-…) in ${where}: ${found.length}`);
if (found.length === MAX) console.log(`  (the first ${MAX}; there may be more)`);
if (recent.length > 0)
	console.log(`Kept, younger than ${hours} hours (a run may still use them): ${recent.length}`);
if (unknown.length > 0) {
	console.log(`Kept, the reference does not come from newReference(): ${unknown.length}`);
	for (const order of unknown) console.log(line(order));
}
console.log(`Older than ${hours} hours: ${old.length}`);
for (const order of old) console.log(line(order));

if (!values.delete) {
	if (old.length > 0) console.log('Delete them with: bun run test:leftovers --delete');
	process.exit(0);
}
let failed = 0;
for (const { salesOrder } of old) {
	try {
		await deleteOrder(client, destination, salesOrder);
		console.log(`Deleted ${salesOrder}`);
	} catch (error) {
		failed++;
		// An order with a delivery or an invoice cannot be deleted: those come first.
		console.log(
			`Not deleted ${salesOrder}: ${error instanceof Error ? error.message : String(error)}`
		);
	}
}
if (failed > 0) {
	console.log(
		`${failed} not deleted. An order with follow-on documents (delivery, invoice) needs them deleted or reversed first.`
	);
	process.exit(1);
}
