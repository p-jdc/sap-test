// KI-generiert, geprüft von: <Name>
// IDoc types (idoc/types.mts): reading an IDoc type's XML schema in both layouts SAP writes it in, its field
// lengths for the RFC form, and checking an IDoc against it. Made-up schemas; no SAP system.
import { readFileSync } from 'node:fs';
import { test, expect } from '../../sap-plugin';
import { IdocError, type Idoc } from '../../idoc/idoc.mts';
import { SegmentLayoutSchema } from '../../idoc/rfc.mts';
import { checkIdoc, parseIdocXsd, segmentLayout } from '../../idoc/types.mts';
import { parseIdocXml } from '../../idoc/xml.mts';

const file = (path: string) => readFileSync(new URL(`../../idoc/${path}`, import.meta.url), 'utf8');
const mock = parseIdocXsd(file('types/ZPWMOCK01.xsd'));

// The other layout: segments name a complexType defined elsewhere, with a namespace prefix on the references
// (schemas from SAP's integration tools look like this).
const named = `<?xml version="1.0" encoding="utf-8"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:x">
	<xs:element name="ZORD01" type="tns:ZORD01"><xs:annotation><xs:documentation>Made-up order</xs:documentation></xs:annotation></xs:element>
	<xs:complexType name="ZORD01"><xs:sequence><xs:element name="IDOC" type="tns:ZORD01.IDOC"/></xs:sequence></xs:complexType>
	<xs:complexType name="ZORD01.IDOC"><xs:sequence>
		<xs:element name="EDI_DC40" type="tns:EDI_DC40"/>
		<xs:element name="Z1HEAD" type="tns:ZORD01.Z1HEAD"/>
		<xs:element name="Z1ITEM" type="tns:ZORD01.Z1ITEM" minOccurs="0" maxOccurs="unbounded"/>
	</xs:sequence></xs:complexType>
	<xs:complexType name="EDI_DC40"><xs:sequence><xs:element name="TABNAM" type="xs:string"/></xs:sequence></xs:complexType>
	<xs:complexType name="ZORD01.Z1HEAD"><xs:annotation><xs:documentation>Header</xs:documentation></xs:annotation>
		<xs:sequence><xs:element name="ORDNO" type="tns:CHAR10" minOccurs="0"/><xs:element name="FREE" type="xs:string" minOccurs="0"/></xs:sequence>
	</xs:complexType>
	<xs:complexType name="ZORD01.Z1ITEM"><xs:sequence><xs:element name="MATNR" type="tns:CHAR18" minOccurs="0"/></xs:sequence></xs:complexType>
	<xs:simpleType name="CHAR10"><xs:restriction base="xs:string"><xs:maxLength value="10"/></xs:restriction></xs:simpleType>
	<xs:simpleType name="CHAR18"><xs:restriction base="xs:string"><xs:length value="18"/></xs:restriction></xs:simpleType>
</xs:schema>`;

test('the WE60 layout: segments in place, with their order, occurrences, fields and lengths', () => {
	expect(mock.name).toBe('ZPWMOCK01');
	expect(mock.description).toBe('Made-up custom IDoc type for the IDoc mock');
	expect(mock.segments.map((s) => [s.name, s.min, s.max])).toEqual([
		['Z1PWHDR', 1, 1],
		['/PWM/Z1NOTE', 0, 1]
	]);
	const [header] = mock.segments;
	expect(header?.fields).toEqual([
		{ name: 'MOCKID', length: 20, description: 'Mock run ID' },
		{ name: 'KIND', length: 1, description: 'Kind of mock run' },
		{ name: 'CREATED', length: 8, description: 'Created on (YYYYMMDD)' }
	]);
	const item = header?.children[0];
	expect(item).toMatchObject({ name: 'Z1PWITM', description: 'Mock item', min: 0, max: 9999 });
	expect(item?.children.map((s) => [s.name, s.max])).toEqual([['Z1PWTXT', 99]]);
});

test('the layout with named types, references with a prefix, and an unbounded segment', () => {
	const type = parseIdocXsd(named);
	expect(type).toEqual({
		name: 'ZORD01',
		description: 'Made-up order',
		segments: [
			{
				name: 'Z1HEAD',
				description: 'Header',
				min: 1,
				max: 1,
				// A field without a length says 0.
				fields: [
					{ name: 'ORDNO', length: 10 },
					{ name: 'FREE', length: 0 }
				],
				children: []
			},
			{ name: 'Z1ITEM', min: 0, max: null, fields: [{ name: 'MATNR', length: 18 }], children: [] }
		]
	});
});

test('an extension names its basic type and itself in the control record it fixes', () => {
	const extension = named
		.replaceAll('ZORD01', 'ZORDX1')
		.replace(
			'<xs:element name="TABNAM" type="xs:string"/>',
			'<xs:element name="TABNAM" type="xs:string"/><xs:element name="IDOCTYP" type="xs:string" fixed="ORDERS05"/><xs:element name="CIMTYP" type="xs:string" fixed="ZORDX1"/>'
		);
	expect(parseIdocXsd(extension)).toMatchObject({
		name: 'ZORDX1',
		basicType: 'ORDERS05',
		extension: 'ZORDX1'
	});
});

test('its field lengths are the layout the RFC form needs', () => {
	const written = SegmentLayoutSchema.parse(JSON.parse(file('samples/zpwmock01.layout.json')));
	expect(segmentLayout(mock).segments).toEqual(written.segments);
});

test('a WE60 export of ORDERS05: every segment and field, with their lengths', () => {
	// types/ORDERS05.xsd, from github.com/daviburg/Sap-Samples (types/ORDERS05.LICENSE).
	const orders = parseIdocXsd(file('types/ORDERS05.xsd'));
	// The control record fixes the basic type; ORDERS05 is no extension.
	expect(orders).toMatchObject({
		name: 'ORDERS05',
		description: 'Purchasing/Sales',
		basicType: 'ORDERS05'
	});
	expect(orders.extension).toBeUndefined();
	const all = (defs: typeof orders.segments): typeof orders.segments =>
		defs.flatMap((d) => [d, ...all(d.children)]);
	expect(all(orders.segments)).toHaveLength(57);
	expect(
		all(orders.segments)
			.flatMap((d) => d.fields)
			.every((f) => f.length > 0)
	).toBe(true);
	const header = orders.segments.find((s) => s.name === 'E1EDK01');
	expect(header).toMatchObject({
		min: 1,
		max: 1,
		description: 'IDoc: Document header general data'
	});
	expect(header?.fields.slice(0, 3)).toEqual([
		{ name: 'ACTION', length: 3, description: expect.any(String) },
		{ name: 'KZABS', length: 1, description: expect.any(String) },
		{ name: 'CURCY', length: 3, description: expect.any(String) }
	]);
	expect(orders.segments.find((s) => s.name === 'E1EDP01')?.children[0]).toMatchObject({
		name: 'E1EDP02',
		min: 0,
		max: 99
	});
});

test('the made-up samples fit their type', () => {
	const orders = parseIdocXsd(file('types/ORDERS05.xsd'));
	for (const sample of ['orders05.xml', 'orders05-inbound.xml', 'orders05-soap.xml'])
		for (const idoc of parseIdocXml(file(`samples/${sample}`)).idocs)
			expect(checkIdoc(orders, idoc)).toEqual([]);
	for (const idoc of parseIdocXml(file('samples/zpwmock01.xml')).idocs)
		expect(checkIdoc(mock, idoc)).toEqual([]);
});

test('checking names each segment and field that does not fit, and where', () => {
	const [sample] = parseIdocXml(file('samples/zpwmock01.xml')).idocs;
	if (!sample) throw new Error('no sample');
	const idoc: Idoc = {
		control: sample.control,
		segments: [
			// The note before the header: out of order.
			{ name: '/PWM/Z1NOTE', fields: { NOTE: 'early' }, children: [] },
			{
				name: 'Z1PWHDR',
				fields: { MOCKID: 'x'.repeat(21), COLOUR: 'red' },
				children: [
					{ name: 'Z1PWITM', fields: {}, children: [{ name: 'Z1PWHDR', fields: {}, children: [] }] }
				]
			},
			{ name: 'E1EDK01', fields: {}, children: [] },
			{ name: '/PWM/Z1NOTE', fields: {}, children: [] }
		]
	};
	expect(checkIdoc(mock, idoc)).toEqual([
		{ path: 'Z1PWHDR[1]', message: 'Z1PWHDR comes before /PWM/Z1NOTE, not after it' },
		{ path: 'Z1PWHDR[1]', message: 'MOCKID holds 21 characters, at most 20' },
		{ path: 'Z1PWHDR[1]', message: 'Z1PWHDR has no field COLOUR' },
		{
			path: 'Z1PWHDR[1]/Z1PWITM[1]/Z1PWHDR[1]',
			message: 'ZPWMOCK01 has no segment Z1PWHDR under Z1PWHDR[1]/Z1PWITM[1]'
		},
		{ path: 'E1EDK01[1]', message: 'ZPWMOCK01 has no segment E1EDK01 at the top level' },
		{ path: '/PWM/Z1NOTE', message: '/PWM/Z1NOTE occurs 2 times, 0 to 1 allowed' }
	]);
	// A required segment left out, and an IDoc of another type.
	expect(checkIdoc(mock, { control: sample.control, segments: [] })).toEqual([
		{ path: 'Z1PWHDR', message: 'Z1PWHDR occurs 0 times, exactly 1 allowed' }
	]);
	expect(checkIdoc(mock, { control: { IDOCTYP: 'ORDERS05' }, segments: [] })).toEqual([
		{ path: 'EDI_DC40', message: 'the IDoc is of type ORDERS05, not ZPWMOCK01' }
	]);
});

test('anything that is not the schema of an IDoc type is refused, and says why', () => {
	const cases: [string, RegExp][] = [
		['<nothing', /not valid XML|not an XML schema/],
		['<root/>', /not an XML schema/],
		[
			'<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:element name="X"/></xsd:schema>',
			/no element holds IDOC/
		],
		['<!DOCTYPE x [<!ENTITY a "b">]><xsd:schema/>', /DOCTYPE/],
		[named.replace('minOccurs="0" maxOccurs="unbounded"', 'maxOccurs="many"'), /maxOccurs "many"/],
		[
			named.replace('<xs:element name="EDI_DC40" type="tns:EDI_DC40"/>', ''),
			/does not start with the control record/
		],
		[
			named.replace('type="tns:ZORD01.Z1ITEM"', 'type="tns:MISSING"'),
			/Z1ITEM: no definition of the segment/
		]
	];
	for (const [xsd, message] of cases) {
		expect(() => parseIdocXsd(xsd)).toThrow(IdocError);
		expect(() => parseIdocXsd(xsd)).toThrow(message);
	}
	// Types that refer to each other in a circle stop at a depth no IDoc type reaches.
	const circle = named.replace(
		'<xs:sequence><xs:element name="MATNR" type="tns:CHAR18" minOccurs="0"/></xs:sequence>',
		'<xs:sequence><xs:element name="Z1ITEM" type="tns:ZORD01.Z1ITEM" minOccurs="0"/></xs:sequence>'
	);
	expect(() => parseIdocXsd(circle)).toThrow(/nested deeper than 30/);
});

test('a small schema that reuses a type at every level is refused before it unfolds', () => {
	// T1 holds two T2, T2 two T3, … T29 two T30: a few kilobytes, about a billion segments unfolded.
	const levels = Array.from({ length: 30 }, (_, i) => i + 1);
	const types = levels
		.map((n) =>
			n < 30
				? `<xs:complexType name="T${n}"><xs:sequence><xs:element name="A${n}" type="T${n + 1}"/><xs:element name="B${n}" type="T${n + 1}"/></xs:sequence></xs:complexType>`
				: `<xs:complexType name="T30"><xs:sequence><xs:element name="F" type="xs:string"/></xs:sequence></xs:complexType>`
		)
		.join('');
	const bomb = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="ZBOMB"><xs:complexType><xs:sequence><xs:element name="IDOC"><xs:complexType><xs:sequence><xs:element name="EDI_DC40" type="xs:string"/><xs:element name="TOP" type="T1"/></xs:sequence></xs:complexType></xs:element></xs:sequence></xs:complexType></xs:element>${types}</xs:schema>`;
	expect(bomb.length).toBeLessThan(10_000);
	const started = Date.now();
	expect(() => parseIdocXsd(bomb)).toThrow(/more than 50000 segments and fields/);
	expect(Date.now() - started).toBeLessThan(2000);
});
