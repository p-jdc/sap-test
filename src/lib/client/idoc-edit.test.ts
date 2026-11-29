/** The IDoc editor's segment list: segments are added and put where their type puts them. */
import { describe, expect, test } from 'vitest';
import {
	addSegment,
	editedSegment,
	inTypeOrder,
	newSegment,
	type EditedSegment
} from './idoc-edit.js';
import type { IdocSegmentDef } from '#lib/shared/idoc.js';

const def = (name: string, children: IdocSegmentDef[] = [], min = 0): IdocSegmentDef => ({
	name,
	min,
	max: null,
	fields: [{ name: 'F', length: 3 }],
	children
});
const DEFS = [
	def('E1EDK01', [], 1),
	def('E1EDK14'),
	def('E1EDKA1', [def('E1EDKA3')]),
	def('E1EDP01')
];
const names = (list: EditedSegment[]) => list.map((segment) => segment.name);
const segment = (name: string, children: EditedSegment[] = []) => ({
	...editedSegment({ name, fields: {}, children: [] }),
	children
});

describe('the segment list', () => {
	test('a new segment goes where the type puts it, after its own kind', () => {
		const list = [segment('E1EDK01'), segment('E1EDKA1'), segment('E1EDP01')];
		addSegment(list, DEFS, DEFS[1]!);
		addSegment(list, DEFS, DEFS[2]!);
		expect(names(list)).toEqual(['E1EDK01', 'E1EDK14', 'E1EDKA1', 'E1EDKA1', 'E1EDP01']);
	});

	test('a new segment goes before the segments the type does not have', () => {
		const list = [segment('E1EDK01'), segment('E1EDKA1'), segment('ZUNKNOWN')];
		addSegment(list, DEFS, DEFS[1]!);
		addSegment(list, DEFS, DEFS[3]!);
		expect(names(list)).toEqual(['E1EDK01', 'E1EDK14', 'E1EDKA1', 'E1EDP01', 'ZUNKNOWN']);
	});

	test('an opened sample is put in the type order at every level, unknown segments last', () => {
		const list = [
			segment('E1EDP01'),
			segment('ZUNKNOWN'),
			segment('E1EDKA1', [segment('ZINNER'), segment('E1EDKA3')]),
			segment('E1EDK01')
		];
		const sorted = inTypeOrder(list, DEFS);
		expect(names(sorted)).toEqual(['E1EDK01', 'E1EDKA1', 'E1EDP01', 'ZUNKNOWN']);
		expect(names(sorted[1]!.children)).toEqual(['E1EDKA3', 'ZINNER']);
	});

	test('a new segment brings the segments its type requires under it', () => {
		const parent = def('E1EDP01', [def('E1EDP19', [], 2), def('E1EDP02')]);
		expect(names(newSegment(parent).children)).toEqual(['E1EDP19', 'E1EDP19']);
	});
});
