// Builds zip archives and Word documents for the tests of the .docx reader and the Best Practices
// import, so that no binary file has to be checked in.
import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
	name: string;
	data: string | Uint8Array;
	/** Stored as it is instead of deflated. */
	stored?: boolean;
	/** Bit 0 of the flags: encrypted. */
	encrypted?: boolean;
}

/** A zip archive as a Word document is one: local headers, the central directory, its end. */
export function zip(entries: ZipEntry[]): Uint8Array {
	const locals: Buffer[] = [];
	const central: Buffer[] = [];
	let offset = 0;
	for (const entry of entries) {
		const raw = Buffer.from(entry.data);
		const data = entry.stored ? raw : deflateRawSync(raw);
		const name = Buffer.from(entry.name, 'utf8');
		const flags = entry.encrypted ? 1 : 0;
		const method = entry.stored ? 0 : 8;
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04_03_4b_50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(flags, 6);
		local.writeUInt16LE(method, 8);
		local.writeUInt32LE(crc32(raw), 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(raw.length, 22);
		local.writeUInt16LE(name.length, 26);
		locals.push(local, name, data);
		const head = Buffer.alloc(46);
		head.writeUInt32LE(0x02_01_4b_50, 0);
		head.writeUInt16LE(20, 4);
		head.writeUInt16LE(20, 6);
		head.writeUInt16LE(flags, 8);
		head.writeUInt16LE(method, 10);
		head.writeUInt32LE(crc32(raw), 16);
		head.writeUInt32LE(data.length, 20);
		head.writeUInt32LE(raw.length, 24);
		head.writeUInt16LE(name.length, 28);
		head.writeUInt32LE(offset, 42);
		central.push(head, name);
		offset += 30 + name.length + data.length;
	}
	const directory = Buffer.concat(central);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06_05_4b_50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** Styles as Word writes them: IDs of the document's language, built-in names in English. */
export const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}>
	<w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style>
	<w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/><w:basedOn w:val="Standard"/></w:style>
	<w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/></w:style>
	<w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="berschrift1"/></w:style>
	<w:style w:type="paragraph" w:styleId="SAPHeading3"><w:name w:val="SAP Heading 3"/><w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
	<w:style w:type="paragraph" w:styleId="Loop"><w:name w:val="Loop"/><w:basedOn w:val="Loop"/></w:style>
</w:styles>`;

/** A paragraph: plain, or a heading of a level (1 to 3, by the styles above), or the title. */
export function p(text: string, level?: 0 | 1 | 2 | 3): string {
	const style =
		level === undefined ? '' : ['Titel', 'berschrift1', 'berschrift2', 'SAPHeading3'][level];
	const props = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
	const runs = text
		.split('\n')
		.map(
			(line, i) =>
				`<w:r>${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escape(line)}</w:t></w:r>`
		)
		.join('');
	return `<w:p>${props}${runs}</w:p>`;
}

const escape = (text: string) =>
	text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** A table cell: its text as paragraphs, or as written when it starts with `<`. */
const cell = (text: string) =>
	`<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${text.startsWith('<') ? text : p(text)}</w:tc>`;

/** A table, row by row. */
export function tbl(rows: string[][]): string {
	const body = rows.map((r) => `<w:tr>${r.map((c) => cell(c)).join('')}</w:tr>`).join('');
	return `<w:tbl><w:tblPr/>${body}</w:tbl>`;
}

function documentXml(body: string): string {
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`;
}

function coreXml(title: string): string {
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(title)}</dc:title></cp:coreProperties>`;
}

/** A Word document with the body given, the styles above and, when given, a title. */
export function docx(body: string, options: { title?: string; styles?: string } = {}): Uint8Array {
	const entries: ZipEntry[] = [
		{ name: '[Content_Types].xml', data: '<Types/>' },
		{ name: 'word/document.xml', data: documentXml(body) },
		{ name: 'word/styles.xml', data: options.styles ?? STYLES }
	];
	if (options.title) entries.push({ name: 'docProps/core.xml', data: coreXml(options.title) });
	return zip(entries);
}
