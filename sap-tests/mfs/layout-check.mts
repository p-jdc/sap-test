// Checks a telegram layout against reality before the Mock PLC is connected to an EWM: where every field of a
// telegram type sits (to compare with the EWM Customizing of the PLC interface type), and whether telegrams
// taken from a real system fit the layout, with the place where they stop fitting.
import { z } from 'zod';
import { TelegramLayoutSchema, type FieldDef, type TelegramLayout } from './telegram.mts';

/** The JSON Schema of a layout file, for the editor. What needs two fields to tell is checked when read. */
export function layoutJsonSchema(): unknown {
	return {
		...z.toJSONSchema(TelegramLayoutSchema, { io: 'input' }),
		title: 'Telegram layout of the Mock PLC',
		description:
			'One PLC interface type: fields, framing and what the telegrams mean. See sap-tests/mfs/README.md, "Telegram layout". `bun run mfs:check <file>` checks what this schema cannot.'
	};
}

/** A field and where it sits in the telegram: characters counted from 1, without the start character. */
export interface FieldPlace {
	part: 'header' | 'body';
	name: string;
	from: number;
	to: number;
	length: number;
	type: 'char' | 'numc';
}

const placed = (defs: FieldDef[], part: FieldPlace['part'], offset: number): FieldPlace[] => {
	let at = offset;
	return defs.map((def) => {
		const place = {
			part,
			name: def.name,
			from: at + 1,
			to: at + def.length,
			length: def.length,
			type: def.type ?? 'char'
		};
		at += def.length;
		return place;
	});
};

/** Every field of a telegram type in the order it travels, the header first. */
export function fieldPlaces(layout: TelegramLayout, type: string): FieldPlace[] {
	const header = placed(layout.header, 'header', 0);
	return [...header, ...placed(layout.telegrams[type] ?? [], 'body', header.at(-1)?.to ?? 0)];
}

/** How long a telegram of this type is on the wire, without start and end characters. */
export function telegramLength(layout: TelegramLayout, type: string): number {
	return layout.length ?? fieldPlaces(layout, type).at(-1)?.to ?? 0;
}

const shown = (text: string) => JSON.stringify(text);
const range = (place: { from: number; to: number }) =>
	place.from === place.to ? `character ${place.from}` : `characters ${place.from}-${place.to}`;

function framing(layout: TelegramLayout): string {
	const edge = (char: string | undefined) => (char === undefined ? 'none' : shown(char));
	const cut =
		layout.end === undefined
			? layout.length === undefined
				? 'after the length of its type'
				: `after ${layout.length} characters`
			: `at the end character`;
	return `start ${edge(layout.start)}, end ${edge(layout.end)}, fill ${shown(layout.fill)}; a telegram ends ${cut}`;
}

/** The layout as a table per telegram type, to hold next to the structures in EWM. */
export function describeLayout(layout: TelegramLayout): string {
	const lines = [`Interface type ${layout.interfaceType}: ${framing(layout)}`];
	const meaning = new Map<string, string[]>();
	const note = (type: string, what: string) =>
		meaning.set(type, [...(meaning.get(type) ?? []), what]);
	note(layout.roles.life, 'life telegram');
	if (layout.handshake.mode === 'telegram') note(layout.handshake.type, 'acknowledgement');
	for (const [kind, message] of Object.entries(layout.messages))
		if (message) note(message.type, kind);
	for (const type of Object.keys(layout.telegrams)) {
		const places = fieldPlaces(layout, type);
		const used = places.at(-1)?.to ?? 0;
		const length = telegramLength(layout, type);
		const rest = length > used ? `, ${length - used} of them fill at the end` : '';
		lines.push(
			'',
			`${type} (${meaning.get(type)?.join(', ') ?? 'not used by the Mock PLC'}): ${length} characters${rest}`
		);
		const width = Math.max(...places.map((place) => place.name.length));
		for (const place of places)
			lines.push(
				`  ${String(place.from).padStart(4)}-${String(place.to).padEnd(4)} ${String(place.length).padStart(3)}  ${place.type}  ${place.name.padEnd(width)}  ${place.part === 'header' ? 'header' : ''}`.trimEnd()
			);
	}
	return lines.join('\n');
}

/** What became of one telegram held against the layout. */
export interface TelegramCheck {
	/** The telegram without start and end characters. */
	raw: string;
	/** Its type, when the layout knows it. */
	type?: string;
	/** Why it does not fit the layout. Empty: it fits. */
	problems: string[];
	/** Fits, but looks as if a field boundary were off. */
	hints: string[];
	/** The fields as far as they could be read, as they stand in the telegram (padding included). */
	values: (FieldPlace & { value: string })[];
}

const unfilled = (value: string, fill: string) => {
	let end = value.length;
	while (end > 0 && value[end - 1] === fill) end--;
	return value.slice(0, end);
};

/** Where a type name of the layout stands in the telegram instead of at the type field, if anywhere. */
function typeElsewhere(layout: TelegramLayout, raw: string, at: FieldPlace): string | undefined {
	// The longest name that is found: LIFE must not be found inside LIFEX.
	let best: { type: string; found: number } | undefined;
	for (const type of Object.keys(layout.telegrams)) {
		const found = raw.indexOf(type);
		if (found !== -1 && found !== at.from - 1 && type.length > (best?.type.length ?? 0))
			best = { type, found };
	}
	if (!best) return undefined;
	const by = best.found - (at.from - 1);
	return `"${best.type}" stands at character ${best.found + 1}: the header fields before "${at.name}" are together ${Math.abs(by)} ${Math.abs(by) === 1 ? 'character' : 'characters'} ${by > 0 ? 'longer' : 'shorter'} than the layout says?`;
}

/**
 * Holds one telegram from a real system against the layout. `text` may carry the start and end characters or
 * not (a telegram copied from a log has usually lost them).
 */
export function checkTelegram(layout: TelegramLayout, text: string): TelegramCheck {
	let raw = text;
	if (layout.start !== undefined && raw.startsWith(layout.start)) raw = raw.slice(1);
	if (layout.end !== undefined && raw.endsWith(layout.end)) raw = raw.slice(0, -1);
	const check: TelegramCheck = { raw, problems: [], hints: [], values: [] };
	const { problems, hints } = check;
	const strange = raw
		.split('')
		.findIndex((char) => char !== layout.fill && !/^[\x20-\x7e]$/.test(char));
	if (strange !== -1)
		problems.push(
			`character ${strange + 1} (${shown(raw[strange] ?? '')}) is outside printable ASCII: the Mock PLC reads no binary fields`
		);
	const header = placed(layout.header, 'header', 0);
	const headerLength = header.at(-1)?.to ?? 0;
	if (raw.length < headerLength) {
		problems.push(
			`${raw.length} characters, shorter than the header of the layout (${headerLength})`
		);
		return check;
	}
	const typeAt = header.find((place) => place.name === layout.roles.typeField);
	const type = typeAt ? unfilled(raw.slice(typeAt.from - 1, typeAt.to), layout.fill) : '';
	const known = Object.hasOwn(layout.telegrams, type);
	const places = known ? fieldPlaces(layout, type) : header;
	for (const place of places) {
		const value = raw.slice(place.from - 1, place.to);
		check.values.push({ ...place, value });
		if (value.length < place.length) continue;
		if (place.type === 'numc' && !/^\d+$/.test(value))
			problems.push(
				`${place.name} (${range(place)}) is numc in the layout but holds ${shown(value)}: a field before it has another length, or the field is not numeric`
			);
		else if (place.type === 'char' && value.startsWith(layout.fill) && unfilled(value, layout.fill))
			hints.push(
				`${place.name} (${range(place)}) holds ${shown(value)}, with fill before the value: a field boundary before it may be off`
			);
	}
	if (!known) {
		const elsewhere = typeAt && typeElsewhere(layout, raw, typeAt);
		problems.push(
			`the type field${typeAt ? ` "${typeAt.name}" (${range(typeAt)})` : ''} holds ${shown(type)}, which is no telegram type of the layout (${Object.keys(layout.telegrams).join(', ')})${elsewhere ? `. ${elsewhere}` : ''}`
		);
		return check;
	}
	check.type = type;
	const used = places.at(-1)?.to ?? 0;
	const expected = telegramLength(layout, type);
	if (raw.length < expected) {
		const cut = places.find((place) => place.to > raw.length);
		problems.push(
			`telegram ${type} has ${raw.length} characters, ${expected - raw.length} fewer than the layout says (${expected})${cut ? `: it ends in ${cut.name} (${range(cut)})` : ''}. If it ended in fill characters, the file may have lost them (spaces at the end of a line)`
		);
	} else if (raw.length > expected)
		problems.push(
			`telegram ${type} has ${raw.length} characters, ${raw.length - expected} more than the layout says (${expected}): ${shown(raw.slice(expected))} follows the last character. A field is missing in the layout, or one is too short`
		);
	const rest = raw.slice(used, expected);
	if (unfilled(rest, layout.fill))
		problems.push(
			`${range({ from: used + 1, to: Math.min(expected, raw.length) })} lie behind the last field (${places.at(-1)?.name}) and should be fill, but hold ${shown(rest)}: a field is missing in the layout`
		);
	return check;
}

/** One checked telegram as text: its fields with their places, then what is wrong. */
export function describeCheck(check: TelegramCheck, fill: string): string {
	const verdict = check.problems.length > 0 ? 'does not fit' : 'fits';
	const lines = [shown(check.raw), `  ${check.type ?? 'unknown type'}: ${verdict}`];
	const width = Math.max(0, ...check.values.map((entry) => entry.name.length));
	for (const entry of check.values)
		lines.push(
			`  ${String(entry.from).padStart(4)}-${String(entry.to).padEnd(4)} ${entry.name.padEnd(width)}  ${shown(entry.type === 'numc' ? entry.value : unfilled(entry.value, fill))}`
		);
	for (const problem of check.problems) lines.push(`  ✗ ${problem}`);
	for (const hint of check.hints) lines.push(`  ? ${hint}`);
	return lines.join('\n');
}
