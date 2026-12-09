// Words for the Record a test page: how a check is recorded with each recorder, and the name of a
// second attempt.
import type { Recorder } from './types.js';

const CODEGEN =
	'In the recorder’s toolbar at the top of the browser window, pick one of the “Assert” buttons (text, value or visibility), then click what the test should verify.';

/** How a person records a check; the UI5 recorder has its own button, codegen its toolbar. */
export const HOW_TO_CHECK: Record<Recorder, string> = {
	ui5: 'Press “Check” on the red “Recording” mark at the top of the page, then click the value, text or box the test should verify. That click is written down as a check and does nothing in the app.',
	webgui: CODEGEN,
	web: CODEGEN
};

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
