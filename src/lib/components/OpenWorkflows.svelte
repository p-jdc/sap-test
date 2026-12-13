<script lang="ts">
	import { workflowHref } from '#lib/client/links.js';
	import { t } from '#lib/client/view.svelte.js';
	import { getOpenWorkflows } from '#lib/remote/workflow.remote.js';
	import { workflowTitle, workflowWait } from '#lib/shared/workflow.js';

	/**
	 * The inbox of open approvals (Home): the workflows that go on only after a person has read or
	 * decided something, each with what it waits for. Admins only, like the workflows themselves;
	 * nothing shows for anyone else, or when nothing waits.
	 */
	const workflows = getOpenWorkflows();

	const waiting = $derived(
		(workflows.current ?? []).flatMap((one) => {
			const wait = workflowWait(one);
			return wait ? [{ one, wait }] : [];
		})
	);

	// While an AI works for a workflow, its step changes when the session ends: look again, so
	// that it shows here once it waits.
	const working = $derived(
		(workflows.current ?? []).some(
			(one) =>
				one.step === 'planning' ||
				one.step === 'writing' ||
				one.step === 'queued' ||
				one.step === 'testing'
		)
	);
	$effect(() => {
		if (!working) return;
		const timer = setInterval(() => void workflows.refresh(), 3000);
		return () => {
			clearInterval(timer);
		};
	});
</script>

{#if waiting.length}
	<ui5-card class="inbox" data-open-workflows>
		<ui5-card-header
			slot="header"
			title-text={t().workflows.inbox}
			subtitle-text={t().workflows.inboxSubtitle}
			additional-text={String(waiting.length)}
		></ui5-card-header>
		<ul>
			{#each waiting as { one, wait } (one.id)}
				<li data-workflow={one.id} data-wait={wait}>
					<a href={workflowHref(one.id)}>{workflowTitle(one)}</a>
					<span class="muted">{t().workflows.waits[wait]}</span>
				</li>
			{/each}
		</ul>
	</ui5-card>
{/if}

<style>
	.inbox {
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
</style>
