<script lang="ts">
	import { goto } from '$app/navigation';
	import Sentence from '#lib/components/Sentence.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import { newSetHref, runHref, setHref, testsHref } from '#lib/client/links.js';
	import { runAndOpen } from '#lib/client/run-actions.js';
	import { lang, t } from '#lib/client/view.svelte.js';
	import { getTestSets } from '#lib/remote/test-sets.remote.js';
	import { when } from '#lib/shared/format.js';

	const sets = getTestSets();
	let error = $state<string | null>(null);
	/** The set whose run is being started. */
	let starting = $state<string | null>(null);

	async function run(id: string) {
		starting = id;
		error = await runAndOpen({ set: id });
		starting = null;
	}
</script>

{#snippet tests()}<a href={testsHref()}>{t().sets.testsPage}</a>{/snippet}

<div class="page-head">
	<ui5-title level="H2">{t().sets.title}</ui5-title>
	<span class="spacer"></span>
	<ui5-button icon="add" design="Emphasized" onclick={() => goto(newSetHref())}>
		{t().sets.new}
	</ui5-button>
</div>
<p class="muted intro">{t().sets.intro}</p>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if sets.current?.error}
	<ui5-message-strip design="Negative" hide-close-button>
		{t().sets.fileBroken(sets.current.error)}
	</ui5-message-strip>
{/if}

{#if !sets.current}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if sets.current.sets.length === 0}
	<ui5-illustrated-message name="NoData" title-text={t().sets.none}>
		<span slot="subtitle"><Sentence text={t().sets.noneHint} parts={{ tests }} /></span>
	</ui5-illustrated-message>
{:else}
	<ui5-table overflow-mode="Popin">
		<ui5-table-header-row slot="headerRow">
			<ui5-table-header-cell min-width="240px">{t().sets.name}</ui5-table-header-cell>
			<ui5-table-header-cell width="12rem">{t().sets.tests}</ui5-table-header-cell>
			<ui5-table-header-cell width="16rem">{t().sets.lastRun}</ui5-table-header-cell>
			<ui5-table-header-cell width="8rem">{t().sets.actions}</ui5-table-header-cell>
		</ui5-table-header-row>
		{#each sets.current.sets as set (set.id)}
			<ui5-table-row>
				<ui5-table-cell>
					<div>
						<a href={setHref(set.id)}>{set.name}</a>
						{#if set.description}<div class="muted">{set.description}</div>{/if}
					</div>
				</ui5-table-cell>
				<ui5-table-cell>
					<div>
						{t().sets.count(set.tests)}
						{#if set.unmatched > 0}
							<div>
								<ui5-tag design="Critical" hide-state-icon
									>{t().sets.unmatched(set.unmatched)}</ui5-tag
								>
							</div>
						{/if}
					</div>
				</ui5-table-cell>
				<ui5-table-cell>
					{#if set.lastRun}
						<div class="row">
							<StatusTag status={set.lastRun.status} />
							<a href={runHref(set.lastRun.id)}>{when(set.lastRun.startedAt, lang())}</a>
						</div>
					{:else}
						<span class="muted">{t().sets.notRun}</span>
					{/if}
				</ui5-table-cell>
				<ui5-table-cell>
					<ui5-button
						icon="play"
						disabled={set.tests === 0 || starting === set.id || undefined}
						onclick={() => run(set.id)}
					>
						{t().sets.run}
					</ui5-button>
				</ui5-table-cell>
			</ui5-table-row>
		{/each}
	</ui5-table>
{/if}

<style>
	.intro {
		max-width: 52rem;
		margin: 0 0 1rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.spacer {
		flex: 1;
	}
</style>
