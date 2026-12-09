<script lang="ts">
	import { recorderHref, runHref } from '#lib/client/links.js';
	import { view } from '#lib/client/view.svelte.js';
	import { getOpenReviews } from '#lib/remote/review.remote.js';
	import { askedText, reviewLabel } from '#lib/shared/review-text.js';
	import type { OpenReview } from '#lib/shared/types.js';

	/**
	 * Code an AI assistant wrote that nobody has read yet (Home): each with who asked for a review,
	 * and the way to the page where someone who reads code reads it. Admins only; nothing shows for
	 * anyone else, or when nothing waits.
	 */
	const reviews = getOpenReviews();

	const href = (review: OpenReview) =>
		review.by === 'generator'
			? recorderHref('write', undefined, review.runId)
			: runHref(review.runId);
</script>

{#if reviews.current?.length}
	<ui5-card class="reviews" data-open-reviews>
		<ui5-card-header
			slot="header"
			title-text="Waiting for a review"
			subtitle-text="Tests an AI assistant wrote or repaired. They do not run until someone who reads test code has read them; all other tests do."
		></ui5-card-header>
		<ul>
			{#each reviews.current as review (`${review.runId}/${review.testId}`)}
				<li>
					<a href={href(review)}>{reviewLabel(review)}</a>
					<span class="muted">
						{review.asked ? askedText(review.asked) : 'Nobody has asked for a review yet.'}
					</span>
				</li>
			{/each}
		</ul>
		{#if !view.technical}
			<p class="muted note">
				Reading the code needs “Technical details” on. If you do not read code, open it and ask for
				a review: it then shows here for your colleagues.
			</p>
		{/if}
	</ui5-card>
{/if}

<style>
	.reviews {
		margin-bottom: 1rem;
	}
	ul {
		margin: 0;
		padding: 0.5rem 1rem 0.5rem 2rem;
	}
	li {
		padding: 0.25rem 0;
	}
	li .muted {
		margin-left: 0.5rem;
	}
	.note {
		margin: 0;
		padding: 0 1rem 1rem;
	}
</style>
