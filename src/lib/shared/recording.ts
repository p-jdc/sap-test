// The name of a second attempt at a recording, as the Record a test page offers it.

/** The file name a recording's name becomes (as the server makes it). */
export function slugOf(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, '-')
		.replaceAll(/^-|-$/g, '');
}

/** A number at the end of a name counts as a counter up to this; an order number or a year does not. */
const COUNTER_MAX = 99;

/**
 * The name for recording a test once more: "create order" → "create order 2" → "create order 3".
 * A longer number at the end belongs to the name ("Close period 2026" → "Close period 2026 2").
 * `taken` says whether a test file of that name exists; the name counts on until one is free.
 */
export function nextName(name: string, taken: (slug: string) => boolean = () => false): string {
	const trimmed = name.trim();
	if (!trimmed) return '';
	const numbered = /^(.*\S)\s+(\d{1,2})$/.exec(trimmed);
	const base = numbered?.[1] ?? trimmed;
	let n = numbered?.[2] ? Number(numbered[2]) + 1 : 2;
	while (n < COUNTER_MAX && taken(slugOf(`${base} ${n}`))) n++;
	return `${base} ${n}`;
}
