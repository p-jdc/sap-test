import { when } from './format.js';
import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';
import type { OpenReview, ReviewAsk } from './types.js';

/** Who asked for a review of code an AI assistant wrote, and when, as a sentence. */
export function askedText(asked: ReviewAsk, lang: Lang = 'en'): string {
	return texts(lang).reviews.asked(asked.by, when(asked.at, lang));
}

/** What waits for a review, for a person who does not read code. */
export function reviewLabel(review: OpenReview, lang: Lang = 'en'): string {
	const t = texts(lang).reviews;
	if (review.by === 'generator') return t.generated(review.title.split('/').pop() ?? review.title);
	return t.repair(review.title);
}
