<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import ImportedNext from '#lib/components/ImportedNext.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { settingsHref, testsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t, view } from '#lib/client/view.svelte.js';
	import {
		getOctaneSetup,
		importOctaneTests,
		searchOctaneTests
	} from '#lib/remote/octane.remote.js';
	import { getEnvStatus } from '#lib/remote/specs.remote.js';
	import { MAX_IMPORT, type OctaneImportResult } from '#lib/shared/octane.js';

	const setup = getOctaneSetup();
	const env = getEnvStatus();
	const ready = $derived(setup.current?.missing.length === 0 && !setup.current.problem);

	let draft = $state('');
	let search = $state({ text: '', offset: 0 });
	const results = $derived(ready ? searchOctaneTests(search) : undefined);
	const pageSize = $derived(setup.current?.pageSize ?? 50);

	const selected = new SvelteSet<string>();
	let chosenFolder = $state<string | null>(null);
	// Every folder a system records into, named by its system (sap-tests/systems.json).
	const folders = $derived(
		(setup.current?.folders ?? []).map((folder) => {
			const system = env.current?.systems.find((s) => s.record.some((r) => r.folder === folder));
			return { folder, label: system ? `${system.title} (tests/${folder})` : `tests/${folder}` };
		})
	);
	const folder = $derived(
		folders.find((f) => f.folder === chosenFolder)?.folder ?? folders[0]?.folder
	);
	let replacePlans = $state(false);
	// The selection is kept across pages; one import takes at most MAX_IMPORT.
	const tooMany = $derived(selected.size > MAX_IMPORT);

	let busy = $state(false);
	let error = $state<string | null>(null);
	let imported = $state.raw<OctaneImportResult[]>([]);

	function find() {
		selected.clear();
		search = { text: draft.trim(), offset: 0 };
	}

	function page(offset: number) {
		search = { ...search, offset };
	}

	async function runImport() {
		if (!folder || selected.size === 0 || tooMany) return;
		busy = true;
		error = null;
		try {
			imported = await importOctaneTests({ ids: [...selected], folder, replacePlans });
			selected.clear();
			await results?.refresh();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	const allOnPage = $derived(
		(results?.current?.tests.length ?? 0) > 0 &&
			(results?.current?.tests ?? []).every((test) => selected.has(test.id))
	);
	function toggleAll(on: boolean) {
		for (const test of results?.current?.tests ?? []) {
			if (on) selected.add(test.id);
			else selected.delete(test.id);
		}
	}
	function toggle(id: string, on: boolean) {
		if (on) selected.add(id);
		else selected.delete(id);
	}
</script>

<div class="page-head">
	<ui5-title level="H2">{t().nav.octane}</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		{#snippet settings()}<a href={settingsHref()}>{t().nav.settings}</a>{/snippet}
		<Sentence text={t().octane.technical} parts={{ settings }} />
	{:else}
		{t().octane.plain}
	{/if}
</ui5-message-strip>

{#if setup.current && !ready}
	<ui5-message-strip design="Critical" hide-close-button>
		{#if setup.current.problem}
			{setup.current.problem}
		{:else}
			{t().octane.notSetUp(view.technical ? setup.current.missing.join(', ') : '')}
		{/if}
		<SettingsLink />
	</ui5-message-strip>
{/if}

{#if ready}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text={t().octane.tests}
			subtitle-text={setup.current?.server ? t().octane.on(setup.current.server) : ''}
		></ui5-card-header>
		<div class="card-body">
			<div class="row">
				<ui5-input
					class="search"
					value={draft}
					placeholder={t().octane.searchPlaceholder}
					accessible-name={t().octane.searchName}
					oninput={(e: Event) => (draft = (e.target as HTMLInputElement).value)}
					onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && find()}
				></ui5-input>
				<ui5-button icon="search" onclick={find}>{t().common.search}</ui5-button>
			</div>

			{#if results?.error}
				<ui5-message-strip design="Negative" hide-close-button>
					{errorMessage(results.error)}
				</ui5-message-strip>
			{:else if !results?.current}
				<ui5-busy-indicator active></ui5-busy-indicator>
			{:else if results.current.tests.length === 0}
				<p class="muted">{t().octane.none}</p>
			{:else}
				{@const found = results.current}
				<ui5-table accessible-name={t().octane.tests}>
					<ui5-table-header-row slot="headerRow">
						<ui5-table-header-cell width="3rem">
							<ui5-checkbox
								accessible-name={t().octane.selectAll}
								checked={allOnPage || undefined}
								onchange={(e: Event) => toggleAll((e.target as HTMLInputElement).checked)}
							></ui5-checkbox>
						</ui5-table-header-cell>
						<ui5-table-header-cell min-width="16rem">{t().common.test}</ui5-table-header-cell>
						<ui5-table-header-cell>{t().octane.kind}</ui5-table-header-cell>
						<ui5-table-header-cell>{t().octane.phase}</ui5-table-header-cell>
						<ui5-table-header-cell min-width="12rem">{t().imports.imported}</ui5-table-header-cell>
					</ui5-table-header-row>
					{#each found.tests as test (test.id)}
						<ui5-table-row>
							<ui5-table-cell>
								<ui5-checkbox
									accessible-name={t().imports.select(test.name)}
									checked={selected.has(test.id) || undefined}
									onchange={(e: Event) => toggle(test.id, (e.target as HTMLInputElement).checked)}
								></ui5-checkbox>
							</ui5-table-cell>
							<ui5-table-cell>
								<div>
									<ui5-link href={test.link} target="_blank" tooltip={t().octane.open}>
										{test.name}
									</ui5-link>
									<div class="muted">
										{test.id}{test.productAreas.length
											? ` · ${test.productAreas.join(', ')}`
											: ''}{test.tags.length ? ` · ${test.tags.join(', ')}` : ''}
									</div>
								</div>
							</ui5-table-cell>
							<ui5-table-cell>
								{test.kind === 'gherkin' ? t().octane.gherkin : t().octane.manual}
							</ui5-table-cell>
							<ui5-table-cell>{test.phase ?? ''}</ui5-table-cell>
							<ui5-table-cell>
								{#if test.plan || test.spec}
									<div>
										<ui5-tag design="Positive">{t().imports.imported}</ui5-tag>
										{#if view.technical}
											<div class="muted mono">{test.plan ?? ''}</div>
											<div class="muted mono">{test.spec ?? ''}</div>
										{/if}
									</div>
								{/if}
							</ui5-table-cell>
						</ui5-table-row>
					{/each}
				</ui5-table>
				<div class="row pager">
					<span class="muted">
						{t().common.range(found.offset + 1, found.offset + found.tests.length, found.total)}
					</span>
					<ui5-button
						design="Transparent"
						disabled={found.offset === 0 || undefined}
						onclick={() => page(Math.max(0, found.offset - pageSize))}
					>
						{t().common.previous}
					</ui5-button>
					<ui5-button
						design="Transparent"
						disabled={found.offset + pageSize >= found.total || undefined}
						onclick={() => page(found.offset + pageSize)}
					>
						{t().common.next}
					</ui5-button>
				</div>
			{/if}
		</div>
	</ui5-card>

	<ui5-card class="block form-card">
		<ui5-card-header slot="header" title-text={t().imports.import}></ui5-card-header>
		<div class="form">
			<ui5-label for="folder" show-colon>{t().octane.saveIn}</ui5-label>
			<ui5-select
				id="folder"
				onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
					(chosenFolder = e.detail.selectedOption.dataset.value ?? null)}
			>
				{#each folders as f (f.folder)}
					<ui5-option data-value={f.folder} selected={f.folder === folder || undefined}>
						{f.label}
					</ui5-option>
				{/each}
			</ui5-select>

			<ui5-label for="replace" show-colon>{t().imports.plansBefore}</ui5-label>
			<ui5-checkbox
				id="replace"
				text={t().octane.replace}
				checked={replacePlans || undefined}
				onchange={(e: Event) => (replacePlans = (e.target as HTMLInputElement).checked)}
			></ui5-checkbox>

			<span></span>
			<div class="row">
				<ui5-button
					icon="download"
					design="Emphasized"
					disabled={busy || selected.size === 0 || tooMany || !folder || undefined}
					onclick={runImport}
				>
					{t().imports.importCount(selected.size)}
				</ui5-button>
				{#if busy}<ui5-busy-indicator active size="S"></ui5-busy-indicator>{/if}
				{#if selected.size === 0}<span class="muted">{t().imports.selectFirst}</span>{/if}
				{#if tooMany}
					<span class="muted">{t().octane.tooMany(MAX_IMPORT)}</span>
				{/if}
			</div>
		</div>
	</ui5-card>
{/if}

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}

{#if imported.length > 0}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text={t().imports.imported}
			subtitle-text={view.technical ? t().octane.importedTechnical : t().octane.importedPlain}
		></ui5-card-header>
		<div class="card-body">
			<ul class="imported">
				{#each imported as result (result.id)}
					<li>
						{#snippet name()}<strong>{result.name}</strong>{/snippet}
						<Sentence
							text={t().octane.importedLine({
								id: result.id,
								spec: t().imports.outcome[result.spec.outcome],
								plan: t().imports.outcome[result.plan.outcome],
								technical: view.technical
							})}
							parts={{ name }}
						/>
						<ImportedNext
							spec={result.spec.file}
							plan={result.plan.file}
							write={result.spec.outcome !== 'kept'}
						/>
						{#each result.notes as note (note)}<div class="muted">{note}</div>{/each}
					</li>
				{/each}
			</ul>
			<p><a href={testsHref()}>{t().imports.openTests}</a></p>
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
	.pager {
		justify-content: flex-end;
		margin-top: 0.5rem;
	}
	.form-card {
		max-width: 44rem;
	}
	.form {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.75rem 1rem;
		align-items: center;
		padding: 1rem;
	}
	.form ui5-select {
		justify-self: start;
		min-width: 16rem;
	}
	.imported {
		margin: 0;
		padding-left: 1.25rem;
	}
	.imported li + li {
		margin-top: 0.5rem;
	}
	@media (max-width: 600px) {
		.form {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.25rem;
		}
	}
</style>
