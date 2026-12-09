import { when } from './format.js';
import type { OpenReview, ReviewAsk } from './types.js';

/** Who asked for a review of code an AI assistant wrote, and when, as a sentence. */
export function askedText(asked: ReviewAsk): string {
	return asked.by
		? `${asked.by} asked for a review on ${when(asked.at)}.`
		: `A review was asked for on ${when(asked.at)}.`;
}

/** What waits for a review, for a person who does not read code. */
export function reviewLabel(review: OpenReview): string {
	if (review.by === 'generator') {
		const plan = review.title.split('/').pop() ?? review.title;
		return `Tests the AI wrote from the plan ${plan}`;
	}
	return `The healer's repair of “${review.title}”`;
}
