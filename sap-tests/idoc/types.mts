// IDoc types: the structure of a basic type (or of an extension), read from the XML schema SAP exports for it in
// WE60 (Documentation > XML Schema). It says which segments an IDoc of that type holds, under which parent, how
// often, and which fields each segment has with their lengths. The editor builds its form from it, the RFC form
// takes its field lengths from it, and checkIdoc compares an IDoc with it.
//
// The schema comes in two layouts, and both are read: each segment as an element with its type in place (the WE60
// export), or as an element that names a complexType defined elsewhere in the file (schemas from SAP's integration
// tools). Field lengths come from maxLength (or length) of the field's simpleType.
//
// Not yet compared with a real WE60 export: the tests use made-up schemas in both layouts (README, "Still to check
// against a real system").
import { XMLParser } from 'fast-xml-parser';
import { IdocError, idocTypeName, type Idoc, type Segment } from './idoc.mts';
import type { SegmentLayout } from './rfc.mts';

export interface FieldDef {
	name: string;
	/** Characters at most; 0 when the schema doesn't say. */
	length: number;
	description?: string;
}

export interface SegmentDef {
	/** Segment type, for example E1EDK01 or /PWM/Z1NOTE. */
	name: string;
	description?: string;
	/** How often it occurs under its parent: at least `min`, at most `max` (null: no limit). */
	min: number;
	max: number | null;
	/** In the order of the segment definition. */
	fields: FieldDef[];
	/** The segments under it, in their order. */
	children: SegmentDef[];
}

export interface IdocType {
	/** The root element of its IDoc-XML: the basic type, or the extension for an extended type. */
	name: string;
	description?: string;
	/** What its control record holds in IDOCTYP and, for an extension, CIMTYP, as the schema fixes them. */
	basicType?: string;
	extension?: string;
	/** The top-level segments, in their order. */
	segments: SegmentDef[];
}

/** One way an IDoc doesn't fit its type. `path` names the segment, for example `E1EDP01[2]/E1EDP19[1]`. */
export interface IdocProblem {
	path: string;
	message: string;
}

/** A schema has no reason to be larger; ORDERS05's is a few hundred kilobytes. */
export const MAX_SCHEMA = 10 * 1024 * 1024;
/** Deeper than any IDoc type; it stops a schema whose types refer to each other in a circle. */
const MAX_DEPTH = 30;
/** Segments and fields together, far above any IDoc type (ORDERS05 has 57 and 589). A schema of named types can
 * use one type many times at every level, and a few kilobytes would unfold into millions of segments. */
export const MAX_DEFINITIONS = 50_000;

/** A node of the parser's output, read through the checks below. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- the XML parser's own output shape, read through the checks below
type XsdNode = Record<string, unknown>;

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '',
	removeNSPrefix: true,
	parseTagValue: false,
	parseAttributeValue: false,
	ignoreDeclaration: true,
	ignorePiTags: true,
	// These may occur more than once; as arrays, a single one reads like several.
	isArray: (name) =>
		['element', 'complexType', 'simpleType', 'attribute', 'documentation'].includes(name)
});

const isNode = (value: unknown): value is XsdNode =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const nodes = (value: unknown): XsdNode[] =>
	(Array.isArray(value) ? value : value === undefined ? [] : [value]).filter(isNode);
const text = (value: unknown): string | undefined => {
	if (typeof value === 'string') return value;
	if (isNode(value) && typeof value['#text'] === 'string') return value['#text'];
	return undefined;
};
const attribute = (node: XsdNode, name: string): string | undefined => text(node[name]);

/** SAP writes the `/` of namespaced names as `_-` in XML. */
const fromXmlName = (name: string) => name.replaceAll('_-', '/');
/** A reference to a type, without its namespace prefix (`tns:ORDERS05.E1EDK01`). */
const localName = (name: string) => name.slice(name.indexOf(':') + 1);

function describe(node: XsdNode): string | undefined {
	const documentation = nodes(node.annotation).flatMap((a) =>
		(Array.isArray(a.documentation) ? a.documentation : [a.documentation]).map(text)
	);
	const found = documentation.find((d): d is string => Boolean(d?.trim()));
	return found?.replaceAll(/\s+/g, ' ').trim();
}

function occurs(element: XsdNode, where: string): { min: number; max: number | null } {
	const min = attribute(element, 'minOccurs') ?? '1';
	const max = attribute(element, 'maxOccurs') ?? '1';
	if (!/^\d+$/.test(min)) throw new IdocError(`${where}: minOccurs "${min}" is not a number`);
	if (max !== 'unbounded' && !/^\d+$/.test(max))
		throw new IdocError(`${where}: maxOccurs "${max}" is not a number`);
	return { min: Number(min), max: max === 'unbounded' ? null : Number(max) };
}

class Schema {
	/** Segments and fields built so far; see MAX_DEFINITIONS. */
	private built = 0;
	private readonly complexTypes = new Map<string, XsdNode>();
	private readonly simpleTypes = new Map<string, XsdNode>();
	readonly elements: XsdNode[];

	constructor(root: XsdNode) {
		for (const type of nodes(root.complexType)) {
			const name = attribute(type, 'name');
			if (name) this.complexTypes.set(name, type);
		}
		for (const type of nodes(root.simpleType)) {
			const name = attribute(type, 'name');
			if (name) this.simpleTypes.set(name, type);
		}
		this.elements = nodes(root.element);
	}

	/** The element's complexType: in place, or the one its `type` names. */
	complexTypeOf(element: XsdNode): XsdNode | undefined {
		const inPlace = nodes(element.complexType)[0];
		if (inPlace) return inPlace;
		const type = attribute(element, 'type');
		return type ? this.complexTypes.get(localName(type)) : undefined;
	}

	/** The element's simpleType: in place, or the one its `type` names. */
	simpleTypeOf(element: XsdNode): XsdNode | undefined {
		const inPlace = nodes(element.simpleType)[0];
		if (inPlace) return inPlace;
		const type = attribute(element, 'type');
		return type ? this.simpleTypes.get(localName(type)) : undefined;
	}

	/** The elements of a complexType's sequence (or choice or all), in their order. */
	childElements(type: XsdNode): XsdNode[] {
		const groups = [...nodes(type.sequence), ...nodes(type.choice), ...nodes(type.all)];
		return groups.flatMap((group) => nodes(group.element));
	}

	isSegment(element: XsdNode): boolean {
		return this.complexTypeOf(element) !== undefined;
	}

	private count(where: string): void {
		this.built += 1;
		if (this.built > MAX_DEFINITIONS)
			throw new IdocError(
				`${where}: more than ${MAX_DEFINITIONS} segments and fields; no IDoc type has that many`
			);
	}

	field(element: XsdNode, where: string): FieldDef {
		this.count(where);
		const name = attribute(element, 'name');
		if (!name) throw new IdocError(`${where}: a field has no name`);
		const restriction = nodes(this.simpleTypeOf(element)?.restriction)[0];
		const limit = nodes(restriction?.maxLength)[0] ?? nodes(restriction?.length)[0];
		const value = limit ? attribute(limit, 'value') : undefined;
		if (value !== undefined && !/^\d+$/.test(value))
			throw new IdocError(`${where}/${name}: the length "${value}" is not a number`);
		const description = describe(element);
		return {
			name,
			length: value === undefined ? 0 : Number(value),
			...(description ? { description } : {})
		};
	}

	segment(element: XsdNode, where: string, depth: number): SegmentDef {
		const xmlName = attribute(element, 'name');
		if (!xmlName) throw new IdocError(`${where}: a segment has no name`);
		const name = fromXmlName(xmlName);
		const path = `${where}/${name}`;
		if (depth > MAX_DEPTH) throw new IdocError(`${path}: segments nested deeper than ${MAX_DEPTH}`);
		this.count(path);
		const type = this.complexTypeOf(element);
		if (!type) throw new IdocError(`${path}: no definition of the segment`);
		const fields: FieldDef[] = [];
		const children: SegmentDef[] = [];
		for (const child of this.childElements(type)) {
			if (this.isSegment(child)) children.push(this.segment(child, path, depth + 1));
			else fields.push(this.field(child, path));
		}
		const description = describe(element) ?? describe(type);
		return {
			name,
			...(description ? { description } : {}),
			...occurs(element, path),
			fields,
			children
		};
	}
}

/** Reads the XML schema of an IDoc type (WE60). Throws IdocError for anything that isn't one. */
export function parseIdocXsd(xsd: string): IdocType {
	if (xsd.length > MAX_SCHEMA) throw new IdocError('the schema is larger than 10 MB');
	// No IDoc schema has a DOCTYPE; refusing it rules out entity expansion.
	if (/<!DOCTYPE|<!ENTITY/i.test(xsd))
		throw new IdocError('a DOCTYPE is not allowed in the schema');
	let parsed: unknown;
	try {
		parsed = parser.parse(xsd, true);
	} catch (error) {
		throw new IdocError(`not valid XML: ${error instanceof Error ? error.message : String(error)}`);
	}
	const root = isNode(parsed) ? parsed.schema : undefined;
	if (!isNode(root)) throw new IdocError('not an XML schema: the root element is not xsd:schema');
	const schema = new Schema(root);

	// The root element holds IDOC, which holds the control record EDI_DC40 and then the segments.
	for (const element of schema.elements) {
		const rootType = schema.complexTypeOf(element);
		const idoc =
			rootType && schema.childElements(rootType).find((e) => attribute(e, 'name') === 'IDOC');
		const idocType = idoc && schema.complexTypeOf(idoc);
		if (!idocType) continue;
		const name = fromXmlName(attribute(element, 'name') ?? '');
		const [control, ...segments] = schema.childElements(idocType);
		if (!control || attribute(control, 'name') !== 'EDI_DC40')
			throw new IdocError(`${name}: IDOC does not start with the control record EDI_DC40`);
		const description = describe(element);
		// The control record's fields fix the type's names: IDOCTYP the basic type, CIMTYP the extension.
		const fixed = (field: string) => {
			const def = schema
				.childElements(schema.complexTypeOf(control) ?? {})
				.find((e) => attribute(e, 'name') === field);
			return (def && attribute(def, 'fixed')) || undefined;
		};
		const basicType = fixed('IDOCTYP');
		const extension = fixed('CIMTYP');
		return {
			name,
			...(description ? { description } : {}),
			...(basicType ? { basicType } : {}),
			...(extension ? { extension } : {}),
			segments: segments.map((s) => schema.segment(s, name, 1))
		};
	}
	throw new IdocError('not the schema of an IDoc type: no element holds IDOC');
}

/** The field lengths of every segment, for the RFC form (rfc.mts). */
export function segmentLayout(type: IdocType): SegmentLayout {
	const segments: SegmentLayout['segments'] = {};
	const add = (defs: SegmentDef[]) => {
		for (const def of defs) {
			const known = def.fields.filter((f) => f.length > 0);
			if (known.length > 0)
				segments[def.name] = known.map(({ name, length }) => ({ name, length }));
			add(def.children);
		}
	};
	add(type.segments);
	return { ...(type.description ? { description: type.description } : {}), segments };
}

const range = ({ min, max }: SegmentDef) =>
	max === null ? `at least ${min}` : min === max ? `exactly ${min}` : `${min} to ${max}`;

/** Where an IDoc doesn't fit its type: segments and fields the type doesn't have, segments out of order, too few
 * or too many of a segment, and values longer than their field. Empty when it fits. */
export function checkIdoc(type: IdocType, idoc: Idoc): IdocProblem[] {
	const problems: IdocProblem[] = [];
	const name = idocTypeName(idoc);
	if (name !== type.name) {
		problems.push({
			path: 'EDI_DC40',
			message: `the IDoc is of type ${name || '(none)'}, not ${type.name}`
		});
		return problems;
	}
	const walk = (defs: SegmentDef[], segments: Segment[], where: string) => {
		const counts = new Map<string, number>();
		let lastIndex = -1;
		for (const segment of segments) {
			const count = (counts.get(segment.name) ?? 0) + 1;
			counts.set(segment.name, count);
			const path = `${where}${segment.name}[${count}]`;
			const index = defs.findIndex((d) => d.name === segment.name);
			const def = defs[index];
			if (!def) {
				problems.push({
					path,
					message: `${type.name} has no segment ${segment.name} ${where ? `under ${where.slice(0, -1)}` : 'at the top level'}`
				});
				continue;
			}
			if (index < lastIndex)
				problems.push({
					path,
					message: `${segment.name} comes before ${defs[lastIndex]?.name}, not after it`
				});
			lastIndex = Math.max(lastIndex, index);
			for (const [field, value] of Object.entries(segment.fields)) {
				const fieldDef = def.fields.find((f) => f.name === field);
				if (!fieldDef) problems.push({ path, message: `${segment.name} has no field ${field}` });
				else if (fieldDef.length > 0 && value.length > fieldDef.length)
					problems.push({
						path,
						message: `${field} holds ${value.length} characters, at most ${fieldDef.length}`
					});
			}
			walk(def.children, segment.children, `${path}/`);
		}
		for (const def of defs) {
			const count = counts.get(def.name) ?? 0;
			if (count < def.min || (def.max !== null && count > def.max))
				problems.push({
					path: `${where}${def.name}`,
					message: `${def.name} occurs ${count} time${count === 1 ? '' : 's'}${where ? ` under ${where.slice(0, -1)}` : ''}, ${range(def)} allowed`
				});
		}
	};
	walk(type.segments, idoc.segments, '');
	return problems;
}
