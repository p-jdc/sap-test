<script lang="ts">
	import { settingsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { view } from '#lib/client/view.svelte.js';
	import {
		browseSignavio,
		getSignavioProcess,
		getSignavioSetup,
		searchSignavio
	} from '#lib/remote/signavio.remote.js';
	import { when } from '#lib/shared/format.js';
	import type {
		ProcessStep,
		ProcessStepKind,
		SignavioFolder,
		SignavioModel
	} from '#lib/shared/signavio.js';

	const setup = getSignavioSetup();
	const ready = $derived(setup.current?.missing.length === 0 && !setup.current.problem);
	const pageSize = $derived(setup.current?.pageSize ?? 50);

	// The way from the workspace to the open folder. Empty: the folders the workspace starts with.
	let trail = $state.raw<SignavioFolder[]>([]);
	let draft = $state('');
	// A search replaces the folders until it is cleared.
	let search = $state.raw<{ text: string; offset: number } | null>(null);

	const content = $derived(
		ready && !search ? browseSignavio({ folder: trail.at(-1)?.id ?? null }) : undefined
	);
	const found = $derived(ready && search ? searchSignavio(search) : undefined);
	const models = $derived(search ? found?.current?.models : content?.current?.models);

	let chosen = $state.raw<SignavioModel | null>(null);
	const process = $derived(chosen ? getSignavioProcess(chosen.id) : undefined);

	function find() {
		const text = draft.trim();
		search = text ? { text, offset: 0 } : null;
	}

	function clearSearch() {
		draft = '';
		search = null;
	}

	function open(folder: SignavioFolder) {
		trail = [...trail, folder];
	}

	/** Back to a folder on the way, or with -1 to the start. */
	function back(index: number) {
		trail = trail.slice(0, index + 1);
	}

	const KIND: Record<ProcessStepKind, string> = {
		task: 'Task',
		subprocess: 'Sub-process',
		gateway: 'Decision',
		start: 'Start',
		end: 'End',
		event: 'Event'
	};

	const steps = $derived(process?.current?.outline.steps ?? []);
	const stepNames = $derived(new Map(steps.map((s) => [s.id, s.name])));
	const stepKinds = $derived(new Map(steps.map((s) => [s.id, s.kind])));
	const tasks = $derived(steps.filter((s) => s.kind === 'task').length);
	const lanes = $derived((process?.current?.outline.pools ?? []).flatMap((p) => p.lanes));

	/** What a step is called in the list: its label, or what it is where the diagram gives none. */
	const title = (step: ProcessStep) =>
		step.name || `(${KIND[step.kind].toLowerCase()} without a label)`;

	/** Where the flow goes on from a step, in words. */
	function onward(step: ProcessStep): string {
		return step.next
			.map(({ to, label }) => {
				const kind = stepKinds.get(to);
				// A step without a label is named by what it is: "the end", "the decision".
				const target =
					stepNames.get(to) || (kind ? `the ${KIND[kind].toLowerCase()}` : 'the next step');
				return label ? `${label}: ${target}` : target;
			})
			.join(' · ');
	}
</script>

<div class="page-head">
	<ui5-title level="H2">Processes from Signavio</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		Reads process models from SAP Signavio Process Manager through its API, signed in as the
		technical user from <a href={settingsHref()}>Settings</a>. A BPMN diagram is read from its BPMN
		2.0 export into a list of steps, each with its BPMN ID, lane and connections. Nothing is stored
		yet and nothing is written to Signavio.
	{:else}
		Look up the processes modelled in SAP Signavio and see the steps of each one. Signavio stays the
		place where processes are changed: nothing is written back.
	{/if}
</ui5-message-strip>

{#if setup.current && !ready}
	<ui5-message-strip design="Critical" hide-close-button>
		{#if setup.current.problem}
			{setup.current.problem}
		{:else}
			The connection to Signavio is not set up yet{view.technical
				? `: ${setup.current.missing.join(', ')}`
				: ''}.
		{/if}
		<a href={settingsHref()}>Open Settings</a>
	</ui5-message-strip>
{/if}

{#if ready}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text="Models in Signavio"
			subtitle-text={setup.current?.server ? `The workspace on ${setup.current.server}` : ''}
		></ui5-card-header>
		<div class="card-body">
			<div class="row">
				<ui5-input
					class="search"
					value={draft}
					placeholder="Part of the name"
					accessible-name="Search models by name"
					oninput={(e: Event) => (draft = (e.target as HTMLInputElement).value)}
					onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && find()}
				></ui5-input>
				<ui5-button icon="search" onclick={find}>Search</ui5-button>
				{#if search}
					<ui5-button design="Transparent" onclick={clearSearch}>Back to the folders</ui5-button>
				{/if}
			</div>

			{#if search}
				<p class="muted">Models that match "{search.text}"</p>
			{:else}
				<nav class="trail" aria-label="Folder">
					<ui5-button
						design="Transparent"
						disabled={trail.length === 0 || undefined}
						onclick={() => back(-1)}
					>
						Workspace
					</ui5-button>
					{#each trail as folder, index (folder.id)}
						<span class="muted" aria-hidden="true">/</span>
						<ui5-button
							design="Transparent"
							disabled={index === trail.length - 1 || undefined}
							onclick={() => back(index)}
						>
							{folder.name}
						</ui5-button>
					{/each}
				</nav>
			{/if}

			{#if (search ? found : content)?.error}
				<ui5-message-strip design="Negative" hide-close-button>
					{errorMessage((search ? found : content)?.error)}
				</ui5-message-strip>
			{:else if !models}
				<ui5-busy-indicator active></ui5-busy-indicator>
			{:else}
				{#if !search && content?.current}
					{#if content.current.folders.length > 0}
						<ul class="folders" aria-label="Folders">
							{#each content.current.folders as folder (folder.id)}
								<li>
									<ui5-button
										design="Transparent"
										icon="navigation-right-arrow"
										onclick={() => open(folder)}
									>
										{folder.name}
									</ui5-button>
								</li>
							{/each}
						</ul>
					{/if}
				{/if}

				{#if models.length === 0}
					<p class="muted">
						{#if search}
							No model matches.
						{:else if trail.length === 0}
							Open a folder to see its models.
						{:else if content?.current?.folders.length === 0}
							This folder is empty.
						{:else}
							No models directly in this folder.
						{/if}
					</p>
				{:else}
					<ui5-table accessible-name="Models in Signavio">
						<ui5-table-header-row slot="headerRow">
							<ui5-table-header-cell min-width="16rem">Model</ui5-table-header-cell>
							<ui5-table-header-cell min-width="10rem">Type</ui5-table-header-cell>
							<ui5-table-header-cell>Revision</ui5-table-header-cell>
							<ui5-table-header-cell min-width="10rem">Changed</ui5-table-header-cell>
							<ui5-table-header-cell min-width="8rem">Steps</ui5-table-header-cell>
						</ui5-table-header-row>
						{#each models as model (model.id)}
							<ui5-table-row>
								<ui5-table-cell>
									<div>
										<ui5-link href={model.link} target="_blank" tooltip="Open in Signavio">
											{model.name}
										</ui5-link>
										<div class="muted">
											{search && model.folder ? model.folder : ''}{view.technical
												? `${search && model.folder ? ' · ' : ''}${model.id}`
												: ''}
										</div>
									</div>
								</ui5-table-cell>
								<ui5-table-cell>{model.type ?? ''}</ui5-table-cell>
								<ui5-table-cell>{model.revision ?? ''}</ui5-table-cell>
								<ui5-table-cell>{when(model.updated)}</ui5-table-cell>
								<ui5-table-cell>
									{#if model.bpmn}
										<ui5-button
											design={chosen?.id === model.id ? 'Emphasized' : 'Default'}
											accessible-name="Show the steps of {model.name}"
											onclick={() => (chosen = model)}
										>
											Show steps
										</ui5-button>
									{:else}
										<span class="muted">Not a BPMN diagram</span>
									{/if}
								</ui5-table-cell>
							</ui5-table-row>
						{/each}
					</ui5-table>
				{/if}

				{#if search && found?.current && found.current.total > 0}
					{@const result = found.current}
					<div class="row pager">
						<span class="muted">
							{result.offset + 1}–{result.offset + result.models.length} of {result.total}
						</span>
						<ui5-button
							design="Transparent"
							disabled={result.offset === 0 || undefined}
							onclick={() =>
								(search = {
									text: search?.text ?? '',
									offset: Math.max(0, result.offset - pageSize)
								})}
						>
							Previous
						</ui5-button>
						<ui5-button
							design="Transparent"
							disabled={result.offset + pageSize >= result.total || undefined}
							onclick={() =>
								(search = { text: search?.text ?? '', offset: result.offset + pageSize })}
						>
							Next
						</ui5-button>
					</div>
				{/if}
			{/if}
		</div>
	</ui5-card>
{/if}

{#if chosen && process}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text="Steps of {chosen.name}"
			subtitle-text={process.current
				? `${tasks === 1 ? 'One task' : `${tasks} tasks`}${lanes.length ? ` · ${lanes.join(', ')}` : ''}`
				: ''}
		></ui5-card-header>
		<div class="card-body">
			{#if process.error}
				<ui5-message-strip design="Negative" hide-close-button>
					{errorMessage(process.error)}
				</ui5-message-strip>
			{:else if !process.current}
				<ui5-busy-indicator active></ui5-busy-indicator>
			{:else}
				<p class="muted">
					Revision {process.current.model.revision ?? '–'}, changed {when(
						process.current.model.updated
					)}.
					<ui5-link href={process.current.model.link} target="_blank">Open in Signavio</ui5-link>
				</p>
				<ui5-table accessible-name="Steps of {chosen.name}">
					<ui5-table-header-row slot="headerRow">
						<ui5-table-header-cell width="3rem">No.</ui5-table-header-cell>
						<ui5-table-header-cell min-width="14rem">Step</ui5-table-header-cell>
						<ui5-table-header-cell>Kind</ui5-table-header-cell>
						<ui5-table-header-cell min-width="10rem">Lane</ui5-table-header-cell>
						<ui5-table-header-cell min-width="14rem">Goes on to</ui5-table-header-cell>
					</ui5-table-header-row>
					{#each steps as step, index (step.id)}
						<ui5-table-row>
							<ui5-table-cell>{index + 1}</ui5-table-cell>
							<ui5-table-cell>
								<div class={[step.inside && 'inside']}>
									<span class={[step.kind === 'task' && 'task', !step.name && 'muted']}>
										{title(step)}
									</span>
									{#if step.inside}
										<div class="muted">in {stepNames.get(step.inside) || 'a sub-process'}</div>
									{/if}
									{#if view.technical}
										<div class="muted mono">{step.id} · {step.element}</div>
									{/if}
								</div>
							</ui5-table-cell>
							<ui5-table-cell>{KIND[step.kind]}</ui5-table-cell>
							<ui5-table-cell>{step.lane ?? ''}</ui5-table-cell>
							<ui5-table-cell>{onward(step)}</ui5-table-cell>
						</ui5-table-row>
					{/each}
				</ui5-table>
			{/if}
		</div>
	</ui5-card>
{/if}

<style>
	.block {
		margin-bottom: 1rem;
	}
	.search {
		flex: 1;
		min-width: 12rem;
		max-width: 32rem;
	}
	.trail {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.125rem;
		margin: 0.5rem 0;
	}
	.folders {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
		margin: 0 0 0.75rem;
		padding: 0;
		list-style: none;
	}
	.pager {
		justify-content: flex-end;
		margin-top: 0.5rem;
	}
	.task {
		font-weight: 600;
	}
	.inside {
		padding-left: 1.25rem;
	}
</style>
