/**
 * Reads the parts of a Word document (.docx) that an import needs. A .docx is a zip archive: this
 * reads the archive's central directory and unpacks only the entries asked for, each up to a limit,
 * so that a crafted file cannot make the reader unpack gigabytes from a few kilobytes. It runs in
 * the browser (the file never reaches the server) and in Bun, both of which unpack with
 * DecompressionStream. Of the document it keeps the text in its order: paragraphs, with the level
 * of a heading, and tables, row by row. Formatting, pictures and fields' codes are left out.
 */

import { XMLParser } from 'fast-xml-parser';

/** Why a file could not be read. The page words each one. */
export type DocxProblem =
	| 'tooLarge'
	| 'notZip'
	| 'notWord'
	| 'damaged'
	| 'encrypted'
	| 'unsupported';

export class DocxError extends Error {
	constructor(readonly problem: DocxProblem) {
		super(problem);
	}
}

export const DOCX_LIMITS = {
	/** Bytes of the file. A test script with screenshots is a few megabytes. */
	fileBytes: 50_000_000,
	/** Entries of the archive. A Word document has a few dozen. */
	entries: 10_000,
	/** Bytes of one entry once unpacked. The text of a long test script is a few megabytes. */
	entryBytes: 20_000_000
} as const;

const EOCD = 0x06_05_4b_50;
const CENTRAL = 0x02_01_4b_50;
const LOCAL = 0x04_03_4b_50;

interface Entry {
	method: number;
	flags: number;
	compressed: number;
	offset: number;
}

/** The end of central directory record: the last one in the file, before a comment of any length. */
function findEnd(view: DataView): number {
	const last = view.byteLength - 22;
	const first = Math.max(0, last - 0xff_ff);
	for (let at = last; at >= first; at--) if (view.getUint32(at, true) === EOCD) return at;
	throw new DocxError('notZip');
}

function centralDirectory(bytes: Uint8Array): Map<string, Entry> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.byteLength < 22) throw new DocxError('notZip');
	const end = findEnd(view);
	const count = view.getUint16(end + 10, true);
	const size = view.getUint32(end + 12, true);
	const start = view.getUint32(end + 16, true);
	// Zip64 marks its values as all ones: a Word document never needs it.
	if (count === 0xff_ff || start === 0xff_ff_ff_ff) throw new DocxError('unsupported');
	if (count > DOCX_LIMITS.entries) throw new DocxError('tooLarge');
	if (start + size > end) throw new DocxError('damaged');
	const entries = new Map<string, Entry>();
	const names = new TextDecoder('utf-8');
	let at = start;
	for (let i = 0; i < count; i++) {
		if (at + 46 > end || view.getUint32(at, true) !== CENTRAL) throw new DocxError('damaged');
		const nameLength = view.getUint16(at + 28, true);
		const extraLength = view.getUint16(at + 30, true);
		const commentLength = view.getUint16(at + 32, true);
		if (at + 46 + nameLength > end) throw new DocxError('damaged');
		const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength));
		entries.set(name, {
			flags: view.getUint16(at + 8, true),
			method: view.getUint16(at + 10, true),
			compressed: view.getUint32(at + 20, true),
			offset: view.getUint32(at + 42, true)
		});
		at += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

/** Unpacks a deflated entry, stopping as soon as it grows beyond the limit. */
async function inflate(data: Uint8Array): Promise<Uint8Array> {
	// A copy on an ArrayBuffer of its own: Blob takes no view of a SharedArrayBuffer.
	const stream = new Blob([new Uint8Array(data)])
		.stream()
		.pipeThrough(new DecompressionStream('deflate-raw'));
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			// oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk after the other
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > DOCX_LIMITS.entryBytes) {
				// oxlint-disable-next-line no-await-in-loop -- once, on the way out
				await reader.cancel();
				throw new DocxError('tooLarge');
			}
			chunks.push(value);
		}
	} catch (e) {
		if (e instanceof DocxError) throw e;
		throw new DocxError('damaged');
	}
	const out = new Uint8Array(total);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.byteLength;
	}
	return out;
}

function unpack(bytes: Uint8Array, entry: Entry): Promise<Uint8Array> {
	if (entry.flags & 1) throw new DocxError('encrypted');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const at = entry.offset;
	if (at + 30 > bytes.byteLength || view.getUint32(at, true) !== LOCAL)
		throw new DocxError('damaged');
	const from = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
	const to = from + entry.compressed;
	if (to > bytes.byteLength) throw new DocxError('damaged');
	const data = bytes.subarray(from, to);
	if (entry.method === 0) {
		if (data.byteLength > DOCX_LIMITS.entryBytes) throw new DocxError('tooLarge');
		return Promise.resolve(data);
	}
	if (entry.method === 8) return inflate(data);
	throw new DocxError('unsupported');
}

/**
 * The entries of `names` that the archive holds, as text (UTF-8, as Word writes its XML). An entry
 * the archive lacks is left out; a file that is no zip archive, or a damaged one, is refused.
 */
export async function readZipText(
	bytes: Uint8Array,
	names: readonly string[]
): Promise<Map<string, string>> {
	if (bytes.byteLength > DOCX_LIMITS.fileBytes) throw new DocxError('tooLarge');
	const entries = centralDirectory(bytes);
	const out = new Map<string, string>();
	const text = new TextDecoder('utf-8');
	for (const name of names) {
		const entry = entries.get(name);
		if (!entry) continue;
		// oxlint-disable-next-line no-await-in-loop -- a few entries, one after the other keeps memory low
		out.set(name, text.decode(await unpack(bytes, entry)));
	}
	return out;
}

// ---- The document -----------------------------------------------------------------------------

/** A paragraph (with its heading level, 1 to 9, when it is a heading) or a table, row by row. */
export type DocxBlock =
	| { kind: 'paragraph'; text: string; level?: number; title?: boolean }
	| { kind: 'table'; rows: string[][] };

export interface DocxContent {
	blocks: DocxBlock[];
	/** The title in the document's properties (File › Info), when it has one. */
	title?: string;
}

/** An element as fast-xml-parser gives it in document order: its tag's children, and `:@`. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- the XML parser's own output shape, read through the checks below
type XNode = Record<string, unknown>;

const parser = new XMLParser({
	preserveOrder: true,
	ignoreAttributes: false,
	attributeNamePrefix: '',
	trimValues: false,
	parseTagValue: false,
	parseAttributeValue: false,
	ignoreDeclaration: true,
	ignorePiTags: true
});

function parseXml(xml: string): XNode[] {
	// Word never writes a document type; one could declare entities that expand without end.
	if (/<!DOCTYPE/i.test(xml)) throw new DocxError('damaged');
	try {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- preserveOrder gives an array of such nodes
		return parser.parse(xml) as XNode[];
	} catch {
		throw new DocxError('damaged');
	}
}

const tagOf = (node: XNode) => Object.keys(node).find((k) => k !== ':@');

function kids(node: XNode): XNode[] {
	const tag = tagOf(node);
	const value = tag ? node[tag] : undefined;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- preserveOrder gives arrays of nodes
	return Array.isArray(value) ? (value as XNode[]) : [];
}

function attr(node: XNode, name: string): string | undefined {
	const attrs = node[':@'];
	if (typeof attrs !== 'object' || attrs === null) return undefined;
	const value: unknown = Object.getOwnPropertyDescriptor(attrs, name)?.value;
	return typeof value === 'string' ? value : undefined;
}

const child = (node: XNode, tag: string) => kids(node).find((k) => tagOf(k) === tag);

/** The first element named `tag`, looking through the nodes and their children, depth first. */
function find(nodes: XNode[], tag: string): XNode | undefined {
	for (const node of nodes) {
		if (tagOf(node) === tag) return node;
		const inner = find(kids(node), tag);
		if (inner) return inner;
	}
	return undefined;
}

interface StyleInfo {
	level?: number;
	title?: boolean;
}

/**
 * The paragraph styles that are headings, by their ID. A style is a heading by its built-in name
 * ("heading 2": Word keeps the English name whatever the language of the document), by its
 * outline level, or by the style it is based on.
 */
function readStyles(xml: string | undefined): Map<string, StyleInfo> {
	const own = new Map<string, { info: StyleInfo; basedOn?: string }>();
	const root = xml ? find(parseXml(xml), 'w:styles') : undefined;
	for (const style of root ? kids(root) : []) {
		if (tagOf(style) !== 'w:style' || attr(style, 'w:type') !== 'paragraph') continue;
		const id = attr(style, 'w:styleId');
		if (!id) continue;
		const name = attr(child(style, 'w:name') ?? {}, 'w:val') ?? '';
		const info: StyleInfo = {};
		const heading = /^heading (\d)$/i.exec(name);
		const outline = attr(child(child(style, 'w:pPr') ?? {}, 'w:outlineLvl') ?? {}, 'w:val');
		if (heading) info.level = Number(heading[1]);
		else if (outline && Number(outline) < 9) info.level = Number(outline) + 1;
		if (/^title$/i.test(name)) info.title = true;
		const basedOn = attr(child(style, 'w:basedOn') ?? {}, 'w:val');
		own.set(id, basedOn ? { info, basedOn } : { info });
	}
	const resolved = new Map<string, StyleInfo>();
	for (const [id] of own) {
		const info: StyleInfo = {};
		let at: string | undefined = id;
		// Ten styles deep at most: a style based on itself, through others, ends here too.
		for (let depth = 0; at && depth < 10; depth++) {
			const style = own.get(at);
			if (!style) break;
			info.level ??= style.info.level;
			info.title ??= style.info.title;
			at = style.basedOn;
		}
		resolved.set(id, info);
	}
	return resolved;
}

/** Parts of a paragraph whose text is not what a reader sees: deleted text, field codes, pictures. */
const HIDDEN = new Set([
	'w:pPr',
	'w:rPr',
	'w:del',
	'w:moveFrom',
	'w:delText',
	'w:instrText',
	'w:drawing',
	'w:pict',
	'w:object',
	'mc:AlternateContent'
]);

function runText(nodes: XNode[]): string {
	let text = '';
	for (const node of nodes) {
		const tag = tagOf(node);
		if (!tag || HIDDEN.has(tag)) continue;
		if (tag === 'w:t')
			text += kids(node)
				.map((k) => (typeof k['#text'] === 'string' ? k['#text'] : ''))
				.join('');
		else if (tag === 'w:tab' || tag === 'w:ptab') text += ' ';
		else if (tag === 'w:br' || tag === 'w:cr') text += '\n';
		else if (tag === 'w:noBreakHyphen') text += '-';
		else text += runText(kids(node));
	}
	return text;
}

/** A text with its spaces as a reader sees them: one between words, line breaks kept. */
const tidy = (text: string) =>
	text
		.split('\n')
		.map((line) => line.replaceAll(/[\s ]+/g, ' ').trim())
		.filter(Boolean)
		.join('\n');

function paragraph(node: XNode, styles: Map<string, StyleInfo>): DocxBlock {
	const props = child(node, 'w:pPr');
	const styleId = attr(child(props ?? {}, 'w:pStyle') ?? {}, 'w:val');
	const style = styleId ? styles.get(styleId) : undefined;
	const outline = attr(child(props ?? {}, 'w:outlineLvl') ?? {}, 'w:val');
	const level = outline ? (Number(outline) < 9 ? Number(outline) + 1 : undefined) : style?.level;
	const block: DocxBlock = { kind: 'paragraph', text: tidy(runText(kids(node))) };
	if (level) block.level = level;
	if (style?.title) block.title = true;
	return block;
}

/** The text of a table cell: its paragraphs one per line, a table inside it one row per line. */
function cellText(node: XNode, styles: Map<string, StyleInfo>): string {
	return blocksOf(kids(node), styles)
		.map((b) =>
			b.kind === 'paragraph'
				? b.text
				: b.rows.map((row) => row.filter(Boolean).join(' | ')).join('\n')
		)
		.filter(Boolean)
		.join('\n');
}

/** Rows and cells, also those Word wraps in a content control (w:sdt). */
function unwrap(nodes: XNode[], tag: string): XNode[] {
	return nodes.flatMap((n) => {
		const t = tagOf(n);
		if (t === tag) return [n];
		if (t === 'w:sdt' || t === 'w:customXml')
			return unwrap(kids(child(n, 'w:sdtContent') ?? n), tag);
		return [];
	});
}

/**
 * A table row by row. A cell that spans columns (gridSpan) leaves the columns it covers empty, so
 * that each column stays under its heading; a cell merged with the one above (vMerge) is empty.
 */
function table(node: XNode, styles: Map<string, StyleInfo>): DocxBlock {
	const rows = unwrap(kids(node), 'w:tr').map((row) =>
		unwrap(kids(row), 'w:tc').flatMap((cell) => {
			const props = child(cell, 'w:tcPr');
			const span = Math.min(
				64,
				Math.max(1, Number(attr(child(props ?? {}, 'w:gridSpan') ?? {}, 'w:val') ?? 1) || 1)
			);
			const merge = child(props ?? {}, 'w:vMerge');
			const continued = merge !== undefined && attr(merge, 'w:val') !== 'restart';
			const text = continued ? '' : cellText(cell, styles);
			const cells = Array.from({ length: span }, () => '');
			cells[0] = text;
			return cells;
		})
	);
	return { kind: 'table', rows };
}

function blocksOf(nodes: XNode[], styles: Map<string, StyleInfo>): DocxBlock[] {
	return nodes.flatMap((node): DocxBlock[] => {
		const tag = tagOf(node);
		if (tag === 'w:p') return [paragraph(node, styles)];
		if (tag === 'w:tbl') return [table(node, styles)];
		if (tag === 'w:sdt') return blocksOf(kids(child(node, 'w:sdtContent') ?? {}), styles);
		if (tag === 'w:customXml') return blocksOf(kids(node), styles);
		return [];
	});
}

function coreTitle(xml: string | undefined): string | undefined {
	const title = xml ? find(parseXml(xml), 'dc:title') : undefined;
	const text = title ? tidy(runText([{ 'w:t': kids(title) }])) : '';
	return text || undefined;
}

/** The text of a Word document, block by block. */
export async function readDocx(bytes: Uint8Array): Promise<DocxContent> {
	const parts = await readZipText(bytes, [
		'word/document.xml',
		'word/styles.xml',
		'docProps/core.xml'
	]);
	const document = parts.get('word/document.xml');
	if (!document) throw new DocxError('notWord');
	const styles = readStyles(parts.get('word/styles.xml'));
	const body = find(parseXml(document), 'w:body');
	if (!body) throw new DocxError('notWord');
	const content: DocxContent = { blocks: blocksOf(kids(body), styles) };
	const title = coreTitle(parts.get('docProps/core.xml'));
	if (title) content.title = title;
	return content;
}
