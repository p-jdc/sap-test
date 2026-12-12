import { texts, type Catalogue } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';

type Said = Catalogue['server']['activity'];

/**
 * Something a person did, as the activity list keeps it: the key of its words in the catalogue
 * (`server.activity`) with the values they take. The list words it in the language of the person
 * who reads it.
 */
export type ActivityEvent = {
	[K in keyof Said]: { key: K } & (Parameters<Said[K]> extends [infer P] ? P : unknown);
}[keyof Said];

/** Whether a stored value is an event this version can word: one with a key of the catalogue. */
export function isActivityEvent(value: unknown): value is ActivityEvent {
	if (typeof value !== 'object' || value === null || !('key' in value)) return false;
	const { key } = value;
	return typeof key === 'string' && Object.hasOwn(texts('en').server.activity, key);
}

/** The line of the activity list for an event, in the person's language. */
export function activityText(event: ActivityEvent, lang: Lang = 'en'): string {
	// One function per key, each taking the event of its key: the key picks the right one.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the key and the values come together
	const say = texts(lang).server.activity[event.key] as (e: ActivityEvent) => string;
	return say(event);
}
