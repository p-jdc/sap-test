<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import ImportedNext from '#lib/components/ImportedNext.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import { testsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t, view } from '#lib/client/view.svelte.js';
	import {
		getBestPracticesSetup,
		importBestPracticesScript
	} from '#lib/remote/best-practices.remote.js';
	import { getEnvStatus } from '#lib/remote/specs.remote.js';
	import {
		BpError,
		procedureFile,
		readTestScript,
		SCOPE_ITEM,
		type BpImportResult,
		type BpProblem,
		type BpScript
	} from '#lib/shared/best-practices.js';

	const setup = getBestPracticesSetup();
	const env = getEnvStatus();

	/** One chosen file: the script read from it, or why none could be. */
	interface Entry {
		id: number;
		fileName: string;
		script?: BpScript;
		problem?: BpProblem;
		/** The scope item, as the script names it or as the person entered it. */
		scopeItem: string;
	}

	let picker = $state<HTMLInputElement>();
	let entries = $state.raw<Entry[]>([]);
	let nextId = 0;
	let reading = $state(false);

	/** Selected procedures, as `<entry id>:<number>`. */
	const selected = new SvelteSet<string>();
	const pick = (entry: Entry, n: number) => `${entry.id}:${n}`;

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

	let busy = $state(false);
	let error = $state<string | null>(null);
	let imported = $state.raw<BpImportResult[]>([]);

	async function read(files: FileList | null) {
		if (!files || files.length === 0) return;
		reading = true;
		const added: Entry[] = [];
		for (const file of files) {
			const entry: Entry = { id: nextId++, fileName: file.name, scopeItem: '' };
			try {
				// One file after the other: each may be megabytes, unpacked in this browser.
				// oxlint-disable-next-line no-await-in-loop
				const script = await readTestScript(new Uint8Array(await file.arrayBuffer()), file.name);
				entry.script = script;
				entry.scopeItem = script.scopeItem;
				for (const p of script.procedures) selected.add(pick(entry, p.number));
			} catch (e) {
				// Any other error (the file gone since it was chosen, markup nested too deep to
				// read) is one of this file, not of the page.
				entry.problem = e instanceof BpError ? e.problem : 'damaged';
			} finally {
				added.push(entry);
			}
		}
		entries = [...entries, ...added];
		reading = false;
		// The same file can be chosen again after it was removed.
		if (picker) picker.value = '';
	}

	function remove(entry: Entry) {
		entries = entries.filter((e) => e !== entry);
		for (const key of selected) if (key.startsWith(`${entry.id}:`)) selected.delete(key);
	}

	function setScopeItem(entry: Entry, value: string) {
		entries = entries.map((e) =>
			e === entry ? { ...e, scopeItem: value.trim().toUpperCase() } : e
		);
	}

	const validScope = (entry: Entry) => SCOPE_ITEM.test(entry.scopeItem);

	/** The procedures to import, by script; a script without a valid scope item is left out. */
	const chosen = $derived(
		entries.flatMap((entry) => {
			if (!entry.script || !validScope(entry)) return [];
			const numbers = entry.script.procedures
				.map((p) => p.number)
				.filter((n) => selected.has(pick(entry, n)));
			return numbers.length > 0 ? [{ entry, script: entry.script, numbers }] : [];
		})
	);
	const count = $derived(chosen.reduce((n, c) => n + c.numbers.length, 0));

	async function runImport() {
		if (!folder || count === 0) return;
		busy = true;
		error = null;
		const results: BpImportResult[] = [];
		try {
			// One script per request: each stays well under the server's limit for a request.
			for (const { entry, script, numbers } of chosen) {
				// The steps of the procedures to import only; the others go as their names.
				const sent: BpScript = {
					...script,
					scopeItem: entry.scopeItem,
					procedures: script.procedures.map((p) =>
						numbers.includes(p.number)
							? p
							: { number: p.number, name: p.name, intro: '', steps: [] }
					)
				};
				const input = { script: sent, numbers, folder, replacePlans };
				// oxlint-disable-next-line no-await-in-loop -- one script after the other
				const got = await importBestPracticesScript(input);
				results.push(...got);
				for (const n of numbers) selected.delete(pick(entry, n));
			}
		} catch (e) {
			error = errorMessage(e);
		} finally {
			imported = results;
			busy = false;
		}
	}

	function toggleAll(entry: Entry, on: boolean) {
		for (const p of entry.script?.procedures ?? []) {
			if (on) selected.add(pick(entry, p.number));
			else selected.delete(pick(entry, p.number));
		}
	}
	function toggle(entry: Entry, n: number, on: boolean) {
		if (on) selected.add(pick(entry, n));
		else selected.delete(pick(entry, n));
	}
</script>

<div class="page-head">
	<ui5-title level="H2">{t().nav.bestPractices}</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{view.technical ? t().bestPractices.technical : t().bestPractices.plain}
</ui5-message-strip>

<ui5-card class="block">
	<ui5-card-header slot="header" title-text={t().bestPractices.scripts}></ui5-card-header>
	<div class="card-body">
		<p class="muted">{t().bestPractices.chooseHint}</p>
		<div class="row">
			<input
				bind:this={picker}
				class="picker"
				type="file"
				accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
				multiple
				aria-label={t().bestPractices.chooseName}
				onchange={(e) => read(e.currentTarget.files)}
			/>
			<ui5-button icon="attachment" disabled={reading || undefined} onclick={() => picker?.click()}>
				{t().bestPractices.choose}
			</ui5-button>
			{#if reading}
				<ui5-busy-indicator active size="S"></ui5-busy-indicator>
				<span class="muted">{t().bestPractices.reading}</span>
			{/if}
		</div>
	</div>
</ui5-card>

{#each entries as entry (entry.id)}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text={entry.script?.title ?? entry.fileName}
			subtitle-text={entry.script
				? t().bestPractices.facts({
						product: entry.script.product,
						language: entry.script.language,
						procedures: entry.script.procedures.length,
						roles: entry.script.roles.length
					})
				: entry.fileName}
		>
			<ui5-button slot="action" design="Transparent" icon="decline" onclick={() => remove(entry)}>
				{t().bestPractices.remove}
			</ui5-button>
		</ui5-card-header>
		<div class="card-body">
			{#if entry.problem}
				<ui5-message-strip design="Negative" hide-close-button>
					{t().bestPractices.problem[entry.problem]}
				</ui5-message-strip>
			{:else if entry.script}
				{@const script = entry.script}
				{#if view.technical}<p class="muted mono">{entry.fileName}</p>{/if}
				<!-- The scope item as the script names it, or as the reader guessed it: it can be corrected. -->
				<div class="row">
					<ui5-label for="scope-{entry.id}" show-colon>{t().bestPractices.scopeItem}</ui5-label>
					<ui5-input
						id="scope-{entry.id}"
						value={entry.scopeItem}
						placeholder="BD9"
						maxlength="4"
						value-state={entry.scopeItem && !validScope(entry) ? 'Negative' : 'None'}
						accessible-name={t().bestPractices.scopeItem}
						oninput={(e: Event) => setScopeItem(entry, (e.target as HTMLInputElement).value)}
					>
						<div slot="valueStateMessage">{t().bestPractices.scopeItemHint}</div>
					</ui5-input>
					{#if !script.scopeItem}
						<span class="muted">{t().bestPractices.scopeItemMissing}</span>
					{/if}
				</div>
				<ui5-table accessible-name={script.title}>
					<ui5-table-header-row slot="headerRow">
						<ui5-table-header-cell width="3rem">
							<ui5-checkbox
								accessible-name={t().bestPractices.selectAll(script.title)}
								checked={script.procedures.every((p) => selected.has(pick(entry, p.number))) ||
									undefined}
								onchange={(e: Event) => toggleAll(entry, (e.target as HTMLInputElement).checked)}
							></ui5-checkbox>
						</ui5-table-header-cell>
						<ui5-table-header-cell min-width="16rem">
							{t().bestPractices.procedure}
						</ui5-table-header-cell>
						<ui5-table-header-cell width="6rem">{t().bestPractices.steps}</ui5-table-header-cell>
						<ui5-table-header-cell min-width="12rem">{t().imports.imported}</ui5-table-header-cell>
					</ui5-table-header-row>
					{#each script.procedures as procedure (procedure.number)}
						{@const before = validScope(entry)
							? setup.current?.imported[procedureFile(entry.scopeItem, procedure)]
							: undefined}
						<ui5-table-row>
							<ui5-table-cell>
								<ui5-checkbox
									accessible-name={t().imports.select(procedure.name)}
									checked={selected.has(pick(entry, procedure.number)) || undefined}
									onchange={(e: Event) =>
										toggle(entry, procedure.number, (e.target as HTMLInputElement).checked)}
								></ui5-checkbox>
							</ui5-table-cell>
							<ui5-table-cell>
								<div>
									<div>{procedure.number}. {procedure.name}</div>
									{#if procedure.intro}<div class="muted intro">{procedure.intro}</div>{/if}
								</div>
							</ui5-table-cell>
							<ui5-table-cell>{procedure.steps.length}</ui5-table-cell>
							<ui5-table-cell>
								{#if before}
									<div>
										<ui5-tag design="Positive">{t().imports.imported}</ui5-tag>
										{#if view.technical}
											<div class="muted mono">{before.plan ?? ''}</div>
											<div class="muted mono">{before.spec ?? ''}</div>
										{/if}
									</div>
								{/if}
							</ui5-table-cell>
						</ui5-table-row>
					{/each}
				</ui5-table>
			{/if}
		</div>
	</ui5-card>
{/each}

{#if entries.some((e) => e.script)}
	<ui5-card class="block form-card">
		<ui5-card-header slot="header" title-text={t().imports.import}></ui5-card-header>
		<div class="form">
			<ui5-label for="folder" show-colon>{t().bestPractices.saveIn}</ui5-label>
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
				text={t().bestPractices.replace}
				checked={replacePlans || undefined}
				onchange={(e: Event) => (replacePlans = (e.target as HTMLInputElement).checked)}
			></ui5-checkbox>

			<span></span>
			<div class="row">
				<ui5-button
					icon="download"
					design="Emphasized"
					disabled={busy || count === 0 || !folder || undefined}
					onclick={runImport}
				>
					{t().imports.importCount(count)}
				</ui5-button>
				{#if busy}<ui5-busy-indicator active size="S"></ui5-busy-indicator>{/if}
				{#if count === 0}<span class="muted">{t().imports.selectFirst}</span>{/if}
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
			subtitle-text={view.technical
				? t().bestPractices.importedTechnical
				: t().bestPractices.importedPlain}
		></ui5-card-header>
		<div class="card-body">
			<ul class="imported">
				<!-- By place: two scripts of one scope item (English and German, say) give the same keys. -->
				{#each imported as result, i (i)}
					<li>
						{#snippet name()}<strong>{result.name}</strong>{/snippet}
						<Sentence
							text={t().bestPractices.importedLine({
								key: result.key,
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
	.picker {
		display: none;
	}
	.intro {
		white-space: pre-line;
		max-height: 4.5em;
		overflow: hidden;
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
