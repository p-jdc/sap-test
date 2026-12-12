// The languages the app speaks. English is complete; every other language falls back to it text by
// text (catalogue.ts), and a check names the texts it lacks (catalogue.test.ts).
export const LANGUAGES = ['en', 'de'] as const;
export type Lang = (typeof LANGUAGES)[number];

/** Each language by its own name, as the language choice offers it. */
export const LANGUAGE_NAMES: Record<Lang, string> = { en: 'English', de: 'Deutsch' };

/**
 * The cookie the browser sends the chosen language in, so that the server words what it says in it
 * (server/request-lang.ts). Not a secret and no choice of its own: the page writes it from the
 * language it shows.
 */
export const LANGUAGE_COOKIE = 'sap-test-lab.language';

export const isLang = (value: unknown): value is Lang =>
	typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);

/**
 * The locale for dates and numbers in a language. English keeps the browser's own format, as the
 * app always did; German takes the browser's German variant (de-CH, de-AT) where it has one.
 */
export function locale(lang: Lang): string | undefined {
	if (lang === 'en') return undefined;
	const browser = typeof navigator === 'undefined' ? undefined : navigator.language;
	return typeof browser === 'string' && browser.toLowerCase().startsWith(`${lang}-`)
		? browser
		: 'de-DE';
}
