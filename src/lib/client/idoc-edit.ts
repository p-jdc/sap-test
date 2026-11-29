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
