import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, isAdmin, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { askForReview as ask, openReviews } from '#lib/server/healer-review.js';
import type { OpenReview } from '#lib/shared/types.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/**
 * Code an AI assistant wrote that nobody has read yet, each with who asked for a review: for the
 * people who can read it (Home). Admins only, with sign-in on, like the sessions themselves; a
 * record that cannot be read shows as none here, and getHealer says why nothing runs.
 */
export const getOpenReviews = query((): OpenReview[] => {
	if (!isAdmin()) return [];
	try {
		return openReviews().map((open) => {
			const review: OpenReview = {
				by: open.by ?? 'healer',
				runId: open.runId,
				testId: open.testId,
				title: open.title,
				files: open.files
			};
			if (open.asked) review.asked = open.asked;
			return review;
		});
	} catch {
		return [];
	}
});

/**
 * A person who does not read code asks someone who does to read a repair of the healer (the run
 * and the test) or the tests of a generator session (the session and `generated`). The app keeps
 * who asked and when; the code still runs only after a person has read it.
 */
export const askForReview = command(
	z.object({
		runId: z.string().regex(/^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/),
		testId: z.string().regex(/^[\w-]{1,200}$/)
	}),
	async ({ runId, testId }) => {
		requireAdmin();
		let asked: boolean;
		try {
			asked = ask({ runId, testId }, currentUser()?.name);
		} catch (e) {
			error(
				409,
				`The review could not be asked for: ${e instanceof Error ? e.message : String(e)}`
			);
		}
		if (!asked) error(409, texts(requestLang()).server.commands.nothingWaiting);
		await recordActivity('Asked for a review of AI-written tests', `${runId} ${testId}`);
		await getOpenReviews().refresh();
	}
);
