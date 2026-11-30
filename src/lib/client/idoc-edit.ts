// The IDoc editor's segments while they are edited, and the way to and from the IDoc a sample holds.
import type { IdocSegment, IdocSegmentDef } from '#lib/shared/idoc.js';

/** A segment being edited. `id` keys it in the form; `open` is whether its fields show, `allFields` whether the
 * empty ones do too. */
export type EditedSegment = {
	id: number;
	name: string;
	fields: Record<string, string>;
	children: EditedSegment[];
	open: boolean;
	allFields: boolean;
};

let lastId = 0;

/** A new segment of `def`, with the segments under it that the type requires. */
export function newSegment(def: IdocSegmentDef): EditedSegment {
	return {
		id: ++lastId,
		name: def.name,
		fields: {},
		children: def.children.flatMap((child) =>
			Array.from({ length: child.min }, () => newSegment(child))
		),
		open: true,
		allFields: true
	};
}

/** A segment as it came from a sample: closed, so a long IDoc stays readable. */
export function editedSegment(segment: IdocSegment): EditedSegment {
	return {
		id: ++lastId,
		name: segment.name,
		fields: { ...segment.fields },
		children: segment.children.map((child) => editedSegment(child)),
		open: false,
		allFields: false
	};
}

/** The segment without what only the form needs; empty fields are left out. */
export function plainSegment(segment: EditedSegment): IdocSegment {
	return {
		name: segment.name,
		fields: Object.fromEntries(Object.entries(segment.fields).filter(([, value]) => value !== '')),
		children: segment.children.map((child) => plainSegment(child))
	};
}

/** Where a segment comes in its type's order; one the type doesn't have comes after all, as inTypeOrder puts it. */
function rank(defs: IdocSegmentDef[], name: string): number {
	const index = defs.findIndex((def) => def.name === name);
	return index === -1 ? defs.length : index;
}

/** Adds a new segment of `def` to `list` where its type puts it: after the last one that comes before it or is
 * of its kind, and before any the type doesn't have. */
export function addSegment(
	list: EditedSegment[],
	defs: IdocSegmentDef[],
	def: IdocSegmentDef
): void {
	const own = rank(defs, def.name);
	const after = list.findLastIndex((item) => rank(defs, item.name) <= own);
	list.splice(after + 1, 0, newSegment(def));
}

/** The segments in the order of their type, each level and the levels below; ones the type doesn't have come last,
 * so the editor shows them and they can be removed. The order among segments of one kind stays as it was. */
export function inTypeOrder(segments: EditedSegment[], defs: IdocSegmentDef[]): EditedSegment[] {
	return segments
		.map((segment) => {
			const def = defs.find((d) => d.name === segment.name);
			segment.children = def ? inTypeOrder(segment.children, def.children) : segment.children;
			return segment;
		})
		.toSorted((a, b) => rank(defs, a.name) - rank(defs, b.name));
}
