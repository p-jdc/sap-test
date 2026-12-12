<script lang="ts">
	import { recorderHref, runHref, workflowHref } from '#lib/client/links.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { getOpenReviews } from '#lib/remote/review.remote.js';
	import { getWorkflows } from '#lib/remote/workflow.remote.js';
	import { askedText, reviewLabel } from '#lib/shared/review-text.js';
	import type { OpenReview } from '#lib/shared/types.js';

	/**
	 * Code an AI assistant wrote that nobody has read yet (Home): each with who asked for a review,
	 * and the way to the page where someone who reads code reads it. Admins only; nothing shows for
	 * anyone else, or when nothing waits.
	 */
	const reviews = getOpenReviews();

	const workflows = getWorkflows();

	/** The workflow whose tests these are, while they wait to be read there. */
	const workflowOf = (session: string) =>
		(workflows.current ?? []).find(
			(one) => one.step === 'reading' && one.tests?.session === session
		);

	function href(review: OpenReview) {
		if (review.by !== 'generator') return runHref(review.runId);
		const workflow = workflowOf(review.runId);
		return workflow ? workflowHref(workflow.id) : recorderHref('write', undefined, review.runId);
	}
</script>

{#if reviews.current?.length}
	<ui5-card class="reviews" data-open-reviews>
		<ui5-card-header
			slot="header"
			title-text={t().reviews.title}
			subtitle-text={t().reviews.subtitle}
		></ui5-card-header>
		<ul>
			{#each reviews.current as review (`${review.runId}/${review.testId}`)}
				<li>
					<a href={href(review)}>{reviewLabel(review, lang())}</a>
					<span class="muted">
						{review.asked ? askedText(review.asked, lang()) : t().reviews.nobodyAsked}
					</span>
				</li>
			{/each}
		</ul>
		{#if !view.technical}
			<p class="muted note">{t().reviews.note}</p>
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
