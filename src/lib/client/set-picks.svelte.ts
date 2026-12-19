// Tests picked on the Tests page for a new test set. The Tests page sets them and opens the
// editor, which takes them once. Only written in the browser, by a click: the server never holds
// a person's picks.
import type { SetRule } from '#lib/shared/test-sets.js';

export const picks = $state<{ rules: SetRule[] }>({ rules: [] });

/** The picked tests as rules, and none left for the next editor. */
export function takePicks(): SetRule[] {
	const rules = picks.rules;
	picks.rules = [];
	return rules;
}
