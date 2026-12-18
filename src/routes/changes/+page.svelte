<script lang="ts">
	import Sentence from '#lib/components/Sentence.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { settingsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { getChanges, getChangesSetup, proposeTestChange } from '#lib/remote/changes.remote.js';
	import type { ChangeState } from '#lib/shared/changes.js';
	import { when } from '#lib/shared/format.js';

	const setup = getChangesSetup();
	const changes = getChanges();
	const ready = $derived(setup.current?.missing.length === 0 && !setup.current.problem);

	/** The branch being proposed, while it is. */
	let proposing = $state<string | null>(null);
	let error = $state<string | null>(null);
	let done = $state<string | null>(null);

	async function propose(branch: string) {
		proposing = branch;
		error = null;
		done = null;
		try {
			const pr = await proposeTestChange(branch);
			done = t().changes.proposedLine(pr.number);
		} catch (e) {
			error = errorMessage(e);
		} finally {
			proposing = null;
		}
	}

	const DESIGN: Record<ChangeState, string> = {
		saved: 'Neutral',
		proposed: 'Information',
		published: 'Positive',
		closed: 'Critical'
	};
</script>

<div class="page-head">
	<ui5-title level="H2">{t().nav.changes}</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		{#snippet settings()}<a href={settingsHref()}>{t().nav.settings}</a>{/snippet}
		<Sentence text={t().changes.technical} parts={{ settings }} />
	{:else}
		{t().changes.plain}
	{/if}
</ui5-message-strip>

{#if setup.current?.mode === 'off'}
	<ui5-message-strip design="Critical" hide-close-button>{t().changes.off}</ui5-message-strip>
{:else if setup.current && !ready}
	<ui5-message-strip design="Critical" hide-close-button>
		{#if setup.current.problem}
			{setup.current.problem}
		{:else}
			{t().changes.notSetUp(view.technical ? setup.current.missing.join(', ') : '')}
		{/if}
		<SettingsLink />
	</ui5-message-strip>
{/if}

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if done}
	<ui5-message-strip design="Positive" onclose={() => (done = null)}>{done}</ui5-message-strip>
{/if}
{#if changes.current?.problem}
	<ui5-message-strip design="Critical" hide-close-button>
		{t().changes.stale(changes.current.problem)}
	</ui5-message-strip>
{/if}

<ui5-card class="block">
	<ui5-card-header
		slot="header"
		title-text={t().nav.changes}
		subtitle-text={ready && setup.current?.repository
			? t().changes.on(setup.current.repository)
			: ''}
	></ui5-card-header>
	<div class="card-body">
		{#if changes.error}
			<ui5-message-strip design="Negative" hide-close-button>
				{errorMessage(changes.error)}
			</ui5-message-strip>
		{:else if !changes.current}
			<ui5-busy-indicator active></ui5-busy-indicator>
		{:else if changes.current.changes.length === 0}
			<p class="muted">{t().changes.none}</p>
		{:else}
			<ui5-table accessible-name={t().nav.changes}>
				<ui5-table-header-row slot="headerRow">
					<ui5-table-header-cell min-width="16rem">{t().changes.change}</ui5-table-header-cell>
					<ui5-table-header-cell min-width="10rem">{t().changes.savedBy}</ui5-table-header-cell>
					<ui5-table-header-cell min-width="12rem">{t().changes.state}</ui5-table-header-cell>
				</ui5-table-header-row>
				{#each changes.current.changes as change (change.branch)}
					<ui5-table-row>
						<ui5-table-cell>
							<div>
								<div>{change.subject || change.branch}</div>
								<div class="muted" title={change.files.join('\n')}>
									{#if view.technical}
										<span class="mono">{change.branch}</span> ·
									{/if}
									{t().changes.files(change.files.length)}
								</div>
							</div>
						</ui5-table-cell>
						<ui5-table-cell>
							<div>
								<div>{change.author}</div>
								<div class="muted">{when(change.savedAt, lang())}</div>
							</div>
						</ui5-table-cell>
						<ui5-table-cell>
							<div class="state">
								<ui5-tag design={DESIGN[change.state]}>
									{t().changes.states[change.state]}
								</ui5-tag>
								{#if change.pullRequest}
									<ui5-link href={change.pullRequest.url} target="_blank">
										{t().changes.pullRequest(change.pullRequest.number)}
									</ui5-link>
								{/if}
								<!-- A closed pull request can be followed by a new one. -->
								{#if ready && (change.state === 'saved' || change.state === 'closed')}
									<ui5-button
										design="Emphasized"
										disabled={proposing !== null || undefined}
										onclick={() => propose(change.branch)}
									>
										{t().changes.propose}
									</ui5-button>
									{#if proposing === change.branch}
										<ui5-busy-indicator active size="S"></ui5-busy-indicator>
									{/if}
								{/if}
							</div>
						</ui5-table-cell>
					</ui5-table-row>
				{/each}
			</ui5-table>
			{#if changes.current.newest}
				<p class="muted">{t().changes.newest(changes.current.newest)}</p>
			{/if}
		{/if}
	</div>
</ui5-card>

<style>
	.block {
		margin-top: 1rem;
	}
	.state {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
</style>
