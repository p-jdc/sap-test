import { describe, expect, test } from 'vitest';
import { docx, p, STYLES, tbl, zip } from '../../test/docx.js';
import { DOCX_LIMITS, DocxError, readDocx, readZipText } from './docx.js';

const problem = async (promise: Promise<unknown>) => {
	try {
		await promise;
	} catch (e) {
		if (e instanceof DocxError) return e.problem;
		throw e;
	}
	return 'none';
};

describe('readZipText', () => {
	test('unpacks deflated and stored entries, and leaves out those the archive lacks', async () => {
		const bytes = zip([
			{ name: 'a.xml', data: '<a>Grüße</a>' },
			{ name: 'b.xml', data: '<b/>', stored: true }
		]);
		const parts = await readZipText(bytes, ['a.xml', 'b.xml', 'c.xml']);
		expect([...parts]).toEqual([
			['a.xml', '<a>Grüße</a>'],
			['b.xml', '<b/>']
		]);
	});

	test('refuses what is no zip archive, or a damaged one', async () => {
		expect(await problem(readZipText(new TextEncoder().encode('just text'), ['a']))).toBe('notZip');
		const bytes = zip([{ name: 'a.xml', data: '<a/>' }]);
		// The central directory pointing past its end.
		const broken = bytes.slice();
		new DataView(broken.buffer).setUint32(broken.byteLength - 6, 0x7f_ff_ff_ff, true);
		expect(await problem(readZipText(broken, ['a.xml']))).toBe('damaged');
		// Deflated data that is not.
		const garbage = zip([{ name: 'a.xml', data: '<a/>' }]);
		garbage.fill(0xff, 30 + 'a.xml'.length, 30 + 'a.xml'.length + 4);
		expect(await problem(readZipText(garbage, ['a.xml']))).toBe('damaged');
	});

	test('refuses an encrypted entry', async () => {
		const bytes = zip([{ name: 'a.xml', data: '<a/>', encrypted: true }]);
		expect(await problem(readZipText(bytes, ['a.xml']))).toBe('encrypted');
	});

	test('stops unpacking an entry that grows beyond the limit, whatever its header says', async () => {
		// Twenty megabytes and a bit of zeros: a few kilobytes deflated.
		const bomb = zip([{ name: 'a.xml', data: new Uint8Array(DOCX_LIMITS.entryBytes + 1) }]);
		expect(bomb.byteLength).toBeLessThan(100_000);
		expect(await problem(readZipText(bomb, ['a.xml']))).toBe('tooLarge');
	});

	test('refuses a file larger than the limit before reading it', async () => {
		expect(await problem(readZipText(new Uint8Array(DOCX_LIMITS.fileBytes + 1), ['a']))).toBe(
			'tooLarge'
		);
	});
});

describe('readDocx', () => {
	test('reads paragraphs in order, with the heading levels of their styles', async () => {
		const bytes = docx(
			[p('The title', 0), p('One', 1), p('Two', 2), p('Three', 3), p('Text\nwith a break')].join(
				''
			),
			{ title: 'Sell from Stock (BD9)' }
		);
		expect(await readDocx(bytes)).toEqual({
			title: 'Sell from Stock (BD9)',
			blocks: [
				{ kind: 'paragraph', text: 'The title', title: true },
				{ kind: 'paragraph', text: 'One', level: 1 },
				{ kind: 'paragraph', text: 'Two', level: 2 },
				{ kind: 'paragraph', text: 'Three', level: 3 },
				{ kind: 'paragraph', text: 'Text\nwith a break' }
			]
		});
	});

	test('reads tables row by row, with a table inside a cell one row per line', async () => {
		const inner = tbl([
			['Field', 'Value'],
			['Customer', '']
		]);
		const merged =
			'<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Wide</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Top</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p/></w:tc><w:tc><w:p/></w:tc><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p><w:r><w:t>Top again</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
		const { blocks } = await readDocx(docx(tbl([['a', `${p('Enter:')}${inner}`]]) + merged));
		expect(blocks).toEqual([
			{ kind: 'table', rows: [['a', 'Enter:\nField | Value\nCustomer']] },
			{
				kind: 'table',
				rows: [
					['Wide', '', 'Top'],
					['', '', '']
				]
			}
		]);
	});

	test('leaves out deleted text, field codes and pictures', async () => {
		const body =
			'<w:p><w:r><w:t>Kept</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:tab/><w:t>too</w:t></w:r><w:r><w:drawing><w:t>caption</w:t></w:drawing></w:r></w:p>';
		const { blocks } = await readDocx(docx(body));
		expect(blocks).toEqual([{ kind: 'paragraph', text: 'Kept too' }]);
	});

	test('finds headings by outline level and by a style based on a heading', async () => {
		const styles = STYLES.replace(
			'</w:styles>',
			'<w:style w:type="paragraph" w:styleId="Mine"><w:name w:val="Mine"/><w:basedOn w:val="berschrift2"/></w:style></w:styles>'
		);
		const body =
			'<w:p><w:pPr><w:pStyle w:val="Mine"/></w:pPr><w:r><w:t>Based</w:t></w:r></w:p><w:p><w:pPr><w:outlineLvl w:val="3"/></w:pPr><w:r><w:t>Outline</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Loop"/></w:pPr><w:r><w:t>Loop</w:t></w:r></w:p>';
		const { blocks } = await readDocx(docx(body, { styles }));
		expect(blocks).toEqual([
			{ kind: 'paragraph', text: 'Based', level: 2 },
			{ kind: 'paragraph', text: 'Outline', level: 4 },
			{ kind: 'paragraph', text: 'Loop' }
		]);
	});

	test('refuses an archive without a Word document, and a document type', async () => {
		expect(await problem(readDocx(zip([{ name: 'other.xml', data: '<x/>' }])))).toBe('notWord');
		const entity = zip([
			{
				name: 'word/document.xml',
				data: '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><w:document><w:body/></w:document>'
			}
		]);
		expect(await problem(readDocx(entity))).toBe('damaged');
	});
});
