// Atomic changesets for the OData mock (mock.mts). SAP Gateway runs the writes of a $batch changeset
// in one unit of work: when one fails, none of them is kept. SAP's mock server core stops at the
// failing write but keeps those before it. So the mock sends each top-level part of a $batch to the
// core on its own, as a $batch of one part, copies the data of every service before a changeset and
// puts the copy back when the changeset fails. While a changeset runs, no other request reaches the
// core: putting the copy back would otherwise also undo what they wrote meanwhile.

const CRLF = '\r\n';

/**
 * A top-level part of a $batch, as it was sent: from after its delimiter to before the line break
 * that starts the next one (RFC 2046: that line break belongs to the delimiter).
 */
export type BatchPart = { raw: string; changeset: boolean };

const headersOf = (raw: string) => {
	const text = raw.replace(/^\r?\n/, '');
	const end = text.search(/\r?\n\r?\n/);
	return end === -1 ? text : text.slice(0, end);
};
const isMultipart = (raw: string) => /^content-type:\s*multipart\/mixed/im.test(headersOf(raw));

/** The boundary of a multipart content type, or undefined. */
export function boundaryOf(contentType: string | undefined): string | undefined {
	if (!contentType || !/^\s*multipart\/mixed/i.test(contentType)) return undefined;
	return /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType)?.slice(1).find(Boolean);
}

/**
 * The top-level parts of a $batch body (as latin1 text, so every byte stays as it was sent), or
 * undefined when the body is not one: the core then answers it as before.
 */
export function splitBatch(body: string, boundary: string): BatchPart[] | undefined {
	// A delimiter starts a line and is followed by "--" (the last) or the end of its line, so the
	// boundary's text inside a part's data does not split it.
	const escaped = boundary.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
	const pieces = body.split(new RegExp(String.raw`(?:^|\r?\n)--${escaped}(?=--|[ \t]*\r?\n)`));
	// The preamble, the parts, then "--" and the epilogue after the closing delimiter.
	if (pieces.length < 3 || !pieces.at(-1)?.startsWith('--')) return undefined;
	return pieces.slice(1, -1).map((raw) => ({ raw, changeset: isMultipart(raw) }));
}

/** A $batch of the given parts, with the delimiters of `boundary`. */
export function joinBatch(boundary: string, parts: string[]): string {
	return `${parts.map((raw) => `--${boundary}${raw}${CRLF}`).join('')}--${boundary}--${CRLF}`;
}

/** The one part of the core's answer to a $batch of one part; undefined if the answer is not that. */
export function onlyPart(answer: string, boundary: string): string | undefined {
	const parts = splitBatch(answer, boundary);
	return parts?.length === 1 ? parts[0].raw : undefined;
}

/**
 * Whether the core's answer to a changeset says it failed: a changeset that went through is answered
 * with its own multipart part, one that failed with the single error response of the failing write.
 */
export const changesetFailed = (answerPart: string) => !isMultipart(answerPart);

/**
 * The part of the core's data that is copied and put back. Not in its type declarations: per service
 * its entity sets (those it has used), each with its data per tenant.
 */
/** The core's name for the rows of an entity set. */
const ROWS = '_mockData';
type CoreData = { [ROWS]: unknown[]; createKeyIndex(): void };
type CoreEntitySet = { contextBasedMockData: Record<string, CoreData> };
type CoreService = { entitySets: Record<string, CoreEntitySet> };
export type CoreRegistry = { getService(nameOrAlias: string): unknown };

function coreService(registry: CoreRegistry, name: string): CoreService {
	const service = registry.getService(name);
	if (
		typeof service !== 'object' ||
		service === null ||
		!('entitySets' in service) ||
		typeof service.entitySets !== 'object' ||
		service.entitySets === null
	)
		throw new Error(
			`The OData mock cannot copy the data of ${name}: the mock server core no longer holds it as this file expects (changesets.mts).`
		);
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked above as far as it is used
	return service as CoreService;
}

function dataOf(set: CoreEntitySet): [string, CoreData][] {
	const entries = Object.entries(set.contextBasedMockData ?? {});
	for (const [, data] of entries)
		if (!Array.isArray(data[ROWS]) || typeof data.createKeyIndex !== 'function')
			throw new Error(
				'The OData mock cannot copy an entity set: the mock server core no longer holds its rows as this file expects (changesets.mts).'
			);
	return entries;
}

/** A copy of the data of every named service, to put back with `restore`. */
export type DataCopy = Map<CoreEntitySet, Map<string, unknown[]>>;

export function copyData(registry: CoreRegistry, services: string[]): DataCopy {
	const copy: DataCopy = new Map();
	for (const name of services)
		for (const set of Object.values(coreService(registry, name).entitySets))
			copy.set(
				set,
				new Map(dataOf(set).map(([tenant, data]) => [tenant, structuredClone(data[ROWS])]))
			);
	return copy;
}

/**
 * Puts the data back as it was copied. An entity set or tenant that was first used after the copy
 * is dropped, so that the core reads it from its file again on its next use.
 */
export function restore(registry: CoreRegistry, services: string[], copy: DataCopy) {
	for (const name of services)
		for (const set of Object.values(coreService(registry, name).entitySets)) {
			const saved = copy.get(set);
			if (!saved) {
				set.contextBasedMockData = {};
				continue;
			}
			for (const [tenant, data] of dataOf(set)) {
				const rows = saved.get(tenant);
				if (!rows) {
					delete set.contextBasedMockData[tenant];
					continue;
				}
				data[ROWS] = structuredClone(rows);
				data.createKeyIndex();
			}
		}
}

/**
 * Requests share the core; a changeset has it to itself. A changeset waits until the requests that
 * are in the core have been answered, and new requests wait until it is done.
 */
export class CoreAccess {
	private inFlight = 0;
	private exclusive: Promise<void> | undefined;
	private drained: (() => void)[] = [];

	async shared<T>(work: () => Promise<T>): Promise<T> {
		while (this.exclusive) await this.exclusive;
		this.inFlight++;
		try {
			return await work();
		} finally {
			this.inFlight--;
			if (this.inFlight === 0) for (const done of this.drained.splice(0)) done();
		}
	}

	async alone<T>(work: () => Promise<T>): Promise<T> {
		while (this.exclusive) await this.exclusive;
		let release: (() => void) | undefined;
		this.exclusive = new Promise<void>((done) => {
			release = done;
		});
		try {
			if (this.inFlight > 0)
				await new Promise<void>((done) => {
					this.drained.push(done);
				});
			return await work();
		} finally {
			this.exclusive = undefined;
			release?.();
		}
	}
}
