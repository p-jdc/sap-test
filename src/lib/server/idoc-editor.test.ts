/**
 * The IDoc editor's files: types imported from a schema, samples opened, saved and deleted. Each test works in a
 * copy of sap-tests/idoc of its own (SAP_TESTS_DIR), so the samples of the repository stay as they are.
 */
import { gzipSync } from 'node:zlib';
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Idoc } from '../../../sap-tests/idoc/idoc.mts';
import { parseIdocXml } from '../../../sap-tests/idoc/xml.mts';

const REPO_IDOC = resolve(import.meta.dirname, '../../../sap-tests/idoc');

/** The editor and the sample list against a copy of the types and samples. */
async function editor() {
	const root = mkdtempSync(join(tmpdir(), 'idoc-editor-'));
	roots.push(root);
	cpSync(resolve(REPO_IDOC, 'types'), join(root, 'idoc/types'), { recursive: true });
	cpSync(resolve(REPO_IDOC, 'samples'), join(root, 'idoc/samples'), { recursive: true });
	vi.stubEnv('SAP_TESTS_DIR', root);
	vi.resetModules();
	return {
		root,
		...(await import('./idoc-editor.js')),
		listSamples: (await import('./idoc.js')).listSamples
	};
}

/** A copy of the IDoc whose header segment E1EDK01 holds just these fields. */
function withHeader(idoc: Idoc, fields: Record<string, string>): Idoc {
	const copy = structuredClone(idoc);
	const header = copy.segments.find((segment) => segment.name === 'E1EDK01');
	if (!header) throw new Error('the sample has no E1EDK01');
	header.fields = fields;
	return copy;
}

const packed = (text: string) => gzipSync(text).toString('base64');
const schema = (name: string) => readFileSync(resolve(REPO_IDOC, 'types', name), 'utf8');

/** The copies this file made; each test's is removed after it. */
const roots: string[] = [];

afterEach(() => {
	vi.unstubAllEnvs();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('IDoc types', () => {
	test('are listed with their description and size; a broken file says why', async () => {
		const { root, listIdocTypes } = await editor();
		writeFileSync(join(root, 'idoc/types/BROKEN.xsd'), '<nothing/>');
		expect(listIdocTypes()).toEqual([
			{ file: 'BROKEN.xsd', error: 'not an XML schema: the root element is not xsd:schema' },
			{ file: 'ORDERS05.xsd', name: 'ORDERS05', description: 'Purchasing/Sales', segments: 57 },
			{
				file: 'ZPWMOCK01.xsd',
				name: 'ZPWMOCK01',
				description: 'Made-up custom IDoc type for the IDoc mock',
				segments: 4
			}
		]);
	});

	test('import saves the schema under its type, replacing one of the same name', async () => {
		const { root, importIdocSchema, readIdocType } = await editor();
		const renamed = schema('ZPWMOCK01.xsd').replaceAll('ZPWMOCK01', 'ZPWMOCK02');
		expect(importIdocSchema(packed(renamed))).toEqual({ name: 'ZPWMOCK02', replaced: false });
		expect(readFileSync(join(root, 'idoc/types/ZPWMOCK02.xsd'), 'utf8')).toBe(renamed);
		expect(readIdocType('ZPWMOCK02').segments.map((s) => s.name)).toEqual([
			'Z1PWHDR',
			'/PWM/Z1NOTE'
		]);
		expect(importIdocSchema(packed(renamed))).toEqual({ name: 'ZPWMOCK02', replaced: true });

		// A namespaced type gets SAP's _- in its file name.
		const namespaced = renamed.replaceAll('name="ZPWMOCK02"', 'name="_-PWM_-ZORD01"');
		expect(importIdocSchema(packed(namespaced))).toEqual({ name: '/PWM/ZORD01', replaced: false });
		expect(existsSync(join(root, 'idoc/types/_-PWM_-ZORD01.xsd'))).toBe(true);
		expect(readIdocType('/PWM/ZORD01').name).toBe('/PWM/ZORD01');
	});

	test('what is not the schema of an IDoc type is refused, and nothing is written', async () => {
		const { root, importIdocSchema, IdocEditorError } = await editor();
		expect(() => importIdocSchema(packed('<root/>'))).toThrow(IdocEditorError);
		expect(() => importIdocSchema(packed('<root/>'))).toThrow(/Not the schema of an IDoc type/);
		expect(() => importIdocSchema('not gzip')).toThrow(/could not be read/);
		// Something that unpacks to more than 10 MB stops there.
		expect(() => importIdocSchema(packed(' '.repeat(11 * 1024 * 1024)))).toThrow(
			/could not be read/
		);
		const tooLong = schema('ZPWMOCK01.xsd').replaceAll('ZPWMOCK01', `Z${'X'.repeat(40)}`);
		expect(() => importIdocSchema(packed(tooLong))).toThrow(/not an IDoc type name/);
		expect(existsSync(join(root, `idoc/types/Z${'X'.repeat(40)}.xsd`))).toBe(false);
	});

	test('no more types are imported than the app keeps; one of a name already there is still replaced', async () => {
		const { root, importIdocSchema, listIdocTypes, MAX_TYPES } = await editor();
		const text = schema('ZPWMOCK01.xsd');
		const have = listIdocTypes().length;
		for (let n = have; n < MAX_TYPES; n++)
			writeFileSync(
				join(root, `idoc/types/ZFILL${n}.xsd`),
				text.replaceAll('ZPWMOCK01', `ZFILL${n}`)
			);
		expect(listIdocTypes()).toHaveLength(MAX_TYPES);
		expect(() => importIdocSchema(packed(text.replaceAll('ZPWMOCK01', 'ZONEMORE')))).toThrow(
			/200 IDoc types already/
		);
		expect(existsSync(join(root, 'idoc/types/ZONEMORE.xsd'))).toBe(false);
		expect(importIdocSchema(packed(text))).toEqual({ name: 'ZPWMOCK01', replaced: true });
	});

	test('a type file changed on disk is listed as it is now', async () => {
		const { root, listIdocTypes } = await editor();
		const file = join(root, 'idoc/types/ZPWMOCK01.xsd');
		expect(listIdocTypes().find((t) => t.file === 'ZPWMOCK01.xsd')?.name).toBe('ZPWMOCK01');
		writeFileSync(file, '<root/>');
		expect(listIdocTypes().find((t) => t.file === 'ZPWMOCK01.xsd')?.error).toBeDefined();
		rmSync(file);
		expect(listIdocTypes().some((t) => t.file === 'ZPWMOCK01.xsd')).toBe(false);
	});

	test('a type file that cannot be read is listed with why, and the others as they are', async () => {
		const { root, listIdocTypes } = await editor();
		symlinkSync(join(root, 'idoc/types/nowhere'), join(root, 'idoc/types/GONE.xsd'));
		const types = listIdocTypes();
		expect(types.find((t) => t.file === 'GONE.xsd')?.error).toContain('ENOENT');
		expect(types.filter((t) => t.name)).toHaveLength(2);
	});

	test('a type that is not imported, or not a type name, is refused', async () => {
		const { readIdocType } = await editor();
		expect(() => readIdocType('DESADV01')).toThrow(
			/not imported: import its schema from WE60 first/
		);
		expect(() => readIdocType('../secret')).toThrow(/not an IDoc type name/);
	});
});

describe('samples', () => {
	test('one opens with its IDoc, description and type; one that does not fit says where', async () => {
		const { root, readSample } = await editor();
		const sample = readSample('orders05-inbound.xml');
		expect(sample).toMatchObject({ type: 'ORDERS05', problems: [] });
		expect(sample.description).toMatch(/^Made-up purchase order \(ORDERS\)/);
		expect(sample.idoc.segments[0]?.name).toBe('E1EDK01');

		const xml = readFileSync(join(root, 'idoc/samples/orders05-inbound.xml'), 'utf8');
		writeFileSync(
			join(root, 'idoc/samples/broken.xml'),
			xml.replace('<E1EDK01 SEGMENT="1">', '<E1EDK01 SEGMENT="1"><NOFIELD>x</NOFIELD>')
		);
		expect(readSample('broken.xml').problems).toEqual([
			{ path: 'E1EDK01[1]', message: 'E1EDK01 has no field NOFIELD' }
		]);
		// Two IDocs in one file: not for the editor.
		expect(() => readSample('zpwmock01.xml')).toThrow(/holds 2 IDocs/);
		expect(() => readSample('missing.xml')).toThrow(/There is no sample/);
	});

	test('saved, a sample is IDoc-XML with its description, listed with its type and direction', async () => {
		const { root, readSample, saveSample, listSamples } = await editor();
		const { idoc } = readSample('orders05-inbound.xml');
		const changed = withHeader(idoc, { CURCY: 'CHF', BELNR: 'PO-4712' });
		// `$` in a description stays as typed: it is not a replacement pattern.
		const dollars = saveSample({
			name: 'orders-usd.xml',
			description: "Order of US$1 items, $' and $& stay.",
			idoc: changed,
			soap: false,
			overwrite: false
		});
		expect(dollars).toEqual({ saved: true, replaced: false });
		expect(readFileSync(join(root, 'idoc/samples/orders-usd.xml'), 'utf8').split('\n')[1]).toBe(
			"<!-- Order of US$1 items, $' and $& stay. -->"
		);
		expect(
			saveSample({
				name: 'orders-chf.xml',
				description: 'Order in francs.',
				idoc: changed,
				soap: false,
				overwrite: false
			})
		).toEqual({ saved: true, replaced: false });
		const xml = readFileSync(join(root, 'idoc/samples/orders-chf.xml'), 'utf8');
		expect(xml.split('\n').slice(0, 3)).toEqual([
			'<?xml version="1.0" encoding="UTF-8"?>',
			'<!-- Order in francs. -->',
			'<ORDERS05>'
		]);
		expect(parseIdocXml(xml).idocs).toEqual([changed]);
		expect(listSamples().find((s) => s.name === 'orders-chf.xml')).toEqual({
			name: 'orders-chf.xml',
			description: 'Order in francs.',
			type: 'ORDERS05',
			inbound: true
		});
		expect(listSamples().find((s) => s.name === 'orders05.xml')).toMatchObject({ inbound: false });

		// Replacing needs saying so.
		const again = {
			name: 'orders-chf.xml',
			description: 'Order in francs.',
			idoc: changed,
			soap: false,
			overwrite: false
		};
		expect(() => saveSample(again)).toThrow(/There is a sample "orders-chf.xml" already/);
		expect(saveSample({ ...again, soap: false, overwrite: true })).toEqual({
			saved: true,
			replaced: true
		});
	});

	test('a sample in a SOAP envelope opens as such and is saved in its envelope again', async () => {
		const { root, readSample, saveSample } = await editor();
		const sample = readSample('orders05-soap.xml');
		expect(sample.soap).toBe(true);
		expect(
			saveSample({
				name: 'orders05-soap.xml',
				description: 'The order confirmation in a SOAP envelope.',
				idoc: sample.idoc,
				soap: sample.soap,
				overwrite: true
			})
		).toEqual({ saved: true, replaced: true });
		const xml = readFileSync(join(root, 'idoc/samples/orders05-soap.xml'), 'utf8');
		expect(xml.split('\n').slice(0, 3)).toEqual([
			'<?xml version="1.0" encoding="UTF-8"?>',
			'<!-- The order confirmation in a SOAP envelope. -->',
			'<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">'
		]);
		expect(parseIdocXml(xml)).toMatchObject({ soap: true, idocs: [sample.idoc] });
	});

	test('an IDoc that does not fit its type is not saved; the problems come back', async () => {
		const { root, readSample, saveSample } = await editor();
		const { idoc } = readSample('orders05-inbound.xml');
		const tooLong = withHeader(idoc, { CURCY: 'EURO' });
		expect(
			saveSample({
				name: 'bad.xml',
				description: 'Bad.',
				idoc: tooLong,
				soap: false,
				overwrite: false
			})
		).toEqual({
			saved: false,
			problems: [{ path: 'E1EDK01[1]', message: 'CURCY holds 4 characters, at most 3' }]
		});
		expect(existsSync(join(root, 'idoc/samples/bad.xml'))).toBe(false);
	});

	test('names, descriptions and types the editor would write wrongly are refused', async () => {
		const { readSample, saveSample } = await editor();
		const { idoc } = readSample('orders05-inbound.xml');
		const save = (name: string, description: string, doc = idoc) =>
			saveSample({ name, description, idoc: doc, soap: false, overwrite: false });
		expect(() => save('../escape.xml', 'x')).toThrow(/not a sample name/);
		expect(() => save('Upper.xml', 'x')).toThrow(/not a sample name/);
		expect(() => save('ok.xml', '  ')).toThrow(/Describe the sample/);
		expect(() => save('ok.xml', 'a -- b')).toThrow(/may not hold "--"/);
		expect(() => save('ok.xml', 'x'.repeat(301))).toThrow(/longer than 300/);
		expect(() =>
			save('ok.xml', 'x', { ...idoc, control: { ...idoc.control, IDOCTYP: 'DESADV01' } })
		).toThrow(/DESADV01 is not imported/);
		// A line break in the control record could pass for a line of its own in a log.
		expect(() =>
			save('ok.xml', 'x', { ...idoc, control: { ...idoc.control, MESTYP: 'X\nIDOC_READY {' } })
		).toThrow(/control field MESTYP holds a line break/);
		expect(() =>
			save('ok.xml', 'x', { ...idoc, control: { ...idoc.control, SNDPRN: 'A\tB' } })
		).toThrow(/control field SNDPRN holds a line break/);
	});

	test('deleted, a sample is gone', async () => {
		const { root, deleteSample } = await editor();
		deleteSample('orders05-soap.xml');
		expect(existsSync(join(root, 'idoc/samples/orders05-soap.xml'))).toBe(false);
		expect(() => {
			deleteSample('orders05-soap.xml');
		}).toThrow(/There is no sample/);
		expect(() => {
			deleteSample('../types/ORDERS05.xsd');
		}).toThrow(/not a sample name/);
	});
});
