// A rule of a saved test set in words, for the set's page and the list.
import { specName } from '#lib/shared/format.js';
import type { Catalogue } from '#lib/shared/i18n/catalogue.js';
import type { SetRule } from '#lib/shared/test-sets.js';

/** The title of a test from its key (`<file>::<title path>`). */
export const titleOfKey = (key: string) => key.slice(key.indexOf('::') + 2) || key;

export function ruleText(
	rule: SetRule,
	say: Catalogue['sets']['rule'],
	o: {
		technical: boolean;
		/** The name of an imported process, and of one of its steps, when they are known. */
		process?: (model: string) => string | undefined;
		step?: (model: string, step: string) => string | undefined;
	}
): string {
	if ('test' in rule) return say.test(titleOfKey(rule.test));
	if ('file' in rule) return say.file(o.technical ? rule.file : specName(rule.file));
	if ('folder' in rule) return say.folder(rule.folder);
	if ('tag' in rule) return say.tag(rule.tag);
	if ('process' in rule) {
		const name = o.process?.(rule.process) ?? rule.process;
		if (rule.step === undefined) return say.process(name);
		return say.step(o.step?.(rule.process, rule.step) ?? rule.step, name);
	}
	return say.name(rule.name);
}
