// What the OData mock (SAP's fe-mockserver-core) does for ProductSet beyond the rows in
// ProductSet.json, so that tests can check optimistic locking as on a real system:
// - Every product has an ETag, as SAP Gateway gives it: ChangedAt is ConcurrencyMode="Fixed" in the
//   metadata. It comes from the stored product, whatever the read selects, is in __metadata.etag of
//   every read of ProductSet and in the ETag header of a change's answer, and changes with every
//   change. A product expanded under another entity has none here: read it before changing it.
// - A change must send it in If-Match: without it the answer is 428, with an older one 412, in SAP
//   Gateway's error format, whatever ChangedAt the body carries (SAP does not take it from the
//   client). If-Match: * changes the product whatever its ETag.
// - A new product with the ID of one that exists is refused (400), as SAP refuses it: in a $batch
//   changeset this makes the whole changeset fail (odata/mock/mock.mts rolls it back).
// The mock loads this file with `require` when it starts or is reset.

/** Where OData V2 JSON holds an entity's ETag: `__metadata.etag`. */
const METADATA = '__metadata';

/** ChangedAt of the rows in ProductSet.json, which hold none. */
const INITIAL = Date.UTC(2024, 0, 1);

/** ChangedAt in milliseconds, as the mock holds it: /Date(…)/, an ISO time, a Date or nothing. */
function changedAt(row) {
	const value = row.ChangedAt;
	if (value instanceof Date) return value.getTime();
	if (typeof value === 'string') {
		const wrapped = /^\/Date\((-?\d+)/.exec(value);
		if (wrapped) return Number(wrapped[1]);
		const parsed = Date.parse(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return INITIAL;
}

/** The ETag of a row, in the form SAP Gateway gives one from an Edm.DateTime. */
function etagOf(row) {
	const time = new Date(changedAt(row)).toISOString().replace('Z', '0000');
	return `W/"datetime'${encodeURIComponent(time)}'"`;
}

/** The product as the mock holds it, before this request changes anything; undefined if none. */
async function stored(contributor, productId, odataRequest) {
	const [row] = await contributor.base.fetchEntries({ ProductID: productId }, odataRequest);
	return row;
}

/** Refuses the change as SAP Gateway does, with the message in its error format. */
function refuse(contributor, status, code, message) {
	contributor.throwError(message, status, {
		error: {
			code,
			message: { lang: 'en', value: message },
			innererror: {
				errordetails: [{ code, message, propertyref: '', severity: 'error', target: '' }]
			}
		}
	});
}

export default {
	async onBeforeAddEntry(_keys, data, odataRequest) {
		if (await stored(this, data.ProductID, odataRequest))
			refuse(this, 400, 'MOCK/400', `Product ${data.ProductID} already exists.`);
	},

	async onAfterRead(data, odataRequest) {
		for (const row of Array.isArray(data) ? data : [data]) {
			if (!row || typeof row !== 'object' || !row[METADATA]) continue;
			// The key is in every row the core answers with, also with a $select that leaves it out.
			const product = await stored(this, row.ProductID, odataRequest);
			row[METADATA].etag = etagOf(product ?? row);
		}
		return data;
	},

	async updateEntry(keyValues, updatedData, patchData, odataRequest) {
		const sent = odataRequest?.headers?.['if-match'];
		const product = keyValues.ProductID;
		if (!sent)
			refuse(
				this,
				428,
				'MOCK/428',
				`Changing product ${product} needs its ETag in If-Match (Precondition Required). Read it first, or send If-Match: * to override.`
			);
		// The stored product, not updatedData: that holds the body, and a client that sends the whole
		// entity back sends the ChangedAt it read.
		const current = await stored(this, product, odataRequest);
		if (sent !== '*' && sent !== etagOf(current ?? updatedData))
			refuse(
				this,
				412,
				'MOCK/412',
				`Product ${product} was changed since it was read (Precondition Failed): read it again.`
			);
		// Later than the last change also within the same millisecond, so the ETag always changes. In
		// the form OData V2 JSON gives an Edm.DateTime, as the mock holds one it was sent.
		updatedData.ChangedAt = `/Date(${Math.max(Date.now(), changedAt(current ?? updatedData) + 1)})/`;
		await this.base.updateEntry(keyValues, updatedData, patchData, odataRequest);
		// As SAP Gateway: the answer names the new ETag, so a client can change the product again.
		odataRequest?.addResponseHeader?.('etag', etagOf(updatedData));
	}
};
