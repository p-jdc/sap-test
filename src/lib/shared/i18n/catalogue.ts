// The texts of a language: English, with each text another language has in its place. A text a
// language lacks is shown in English; `missingTexts` names it, and a unit test fails on it, so it is
// found by the check and not by a person who uses the app.
import { de } from './de.js';
import { en } from './en.js';
import type { Lang } from './lang.js';

export type Catalogue = typeof en;

/** A language's catalogue: any part of the English one, with the same keys and the same values. */
export type Translation<T> = T extends string | readonly unknown[] | ((...args: never[]) => unknown)
	? T
	: { [K in keyof T]?: Translation<T[K]> };

/** A text, or a group of texts by name. */
type Text = string | readonly string[] | ((...args: never[]) => string) | TextGroup;
interface TextGroup {
	readonly [key: string]: Text | undefined;
}

const isGroup = (value: Text | undefined): value is TextGroup =>
	typeof value === 'object' && !Array.isArray(value);

/** English with each text the other language has in its place. Keys English lacks are left out. */
function merge(base: Text, over: Text | undefined): Text {
	if (over === undefined) return base;
	if (!isGroup(base) || !isGroup(over)) return over;
	const merged: Record<string, Text> = {};
	for (const [key, value] of Object.entries(base))
		// oxlint-disable-next-line secure-coding/detect-object-injection -- the keys are those of the app's own English texts
		if (value !== undefined) merged[key] = merge(value, over[key]);
	return merged;
}

function paths(value: Text | undefined, prefix = ''): string[] {
	if (!isGroup(value)) return [prefix];
	return Object.entries(value).flatMap(([key, inner]) =>
		paths(inner, prefix ? `${prefix}.${key}` : key)
	);
}

/** The texts of English that a language does not have, as paths (`home.runAll`). */
export function missingTexts(own: Text): string[] {
	const has = new Set(paths(own));
	return paths(en).filter((path) => !has.has(path));
}

/** The texts a language has that English does not: a typo in a key, or a text English dropped. */
export function extraTexts(own: Text): string[] {
	const known = new Set(paths(en));
	return paths(own).filter((path) => !known.has(path));
}

/** Whether a merged catalogue has every text of English, as merge() makes it. */
const complete = (value: Text): value is Catalogue =>
	isGroup(value) && missingTexts(value).length === 0;

/** A language's texts with English in place of each one it lacks. */
export function withEnglish(own: Translation<Catalogue>): Catalogue {
	const merged = merge(en, own);
	return complete(merged) ? merged : en;
}

const CATALOGUES: Record<Lang, Catalogue> = { en, de: withEnglish(de) };

/** The texts of a language, English where it has none of its own. */
export const texts = (lang: Lang): Catalogue => CATALOGUES[lang];

/**
 * A text with places for links or emphasis (`{settings}`) and names from code in backticks, in
 * pieces for a page to render: the text around them as it is, each place by its name, each name
 * from code as code.
 */
export function segments(text: string): ({ text: string } | { slot: string } | { code: string })[] {
	return text
		.split(/(\{\w+\}|`[^`]+`)/)
		.filter(Boolean)
		.map((part) => {
			const slot = /^\{(\w+)\}$/.exec(part)?.[1];
			if (slot !== undefined) return { slot };
			const code = /^`([^`]+)`$/.exec(part)?.[1];
			return code === undefined ? { text: part } : { code };
		});
}
