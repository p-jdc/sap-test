import { requestLang } from './request-lang.js';
import { texts, type Catalogue } from '#lib/shared/i18n/catalogue.js';

/** A part of the catalogue's server texts, such as `run` or `workflow`. */
type ServerPart = keyof Catalogue['server'];

/**
 * Why a queued start did not happen, in the language of the person reading it. The reason was
 * worded at the queue's turn, when nobody was asking, so it is kept in English: a fixed sentence
 * of the catalogue's `parts` is found again and said in the reader's language. Anything else, such
 * as a sentence that names a file or an error from elsewhere, stays as it was kept.
 */
export function reworded(english: string, parts: readonly ServerPart[]): string {
	const lang = requestLang();
	if (lang === 'en') return english;
	for (const part of parts) {
		const kept = Object.entries(texts('en').server[part]).find(([, said]) => said === english);
		if (!kept) continue;
		const now = Object.entries(texts(lang).server[part]).find(([name]) => name === kept[0]);
		if (typeof now?.[1] === 'string') return now[1];
	}
	return english;
}
