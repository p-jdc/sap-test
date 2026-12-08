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

/** The name for recording a test once more: "create order" → "create order 2" → "create order 3". */
export function nextName(name: string): string {
	const trimmed = name.trim();
	const numbered = /^(.*\S)\s+(\d+)$/.exec(trimmed);
	if (numbered?.[1] && numbered[2]) return `${numbered[1]} ${Number(numbered[2]) + 1}`;
	return trimmed ? `${trimmed} 2` : '';
}
