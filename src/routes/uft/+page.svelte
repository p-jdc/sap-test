<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import ImportedNext from '#lib/components/ImportedNext.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { testsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t, view } from '#lib/client/view.svelte.js';
	import {
		addUftUpload,
		fetchUftRepository,
		getUftSetup,
		importUft,
		scanUft,
		startUftUpload
	} from '#lib/remote/uft.remote.js';
	import {
		decodeUftFile,
		UFT_FILE,
		UFT_LIMITS,
		type UftImportResult,
		type UftTestSummary
	} from '#lib/shared/uft.js';

	const setup = getUftSetup();
	const gitReady = $derived(
		setup.current !== undefined &&
			setup.current.git.missing.length === 0 &&
			!setup.current.git.problem
	);

	type Source = { kind: 'upload'; id: string } | { kind: 'git' };
	let way = $state<'upload' | 'git'>('upload');
	let source = $state.raw<Source | null>(null);
	const scanned = $derived(source ? scanUft(source) : undefined);
	const tests = $derived(scanned?.current?.tests ?? []);

	const selected = new SvelteSet<string>();
	let replacePlans = $state(false);
	let busy = $state(false);
	let progress = $state<string | null>(null);
	let error = $state<string | null>(null);
	let imported = $state.raw<UftImportResult[]>([]);
	let picker = $state<HTMLInputElement>();

	function choose(next: 'upload' | 'git') {
		way = next;
		source = next === 'git' ? { kind: 'git' } : null;
		selected.clear();
		imported = [];
	}

	/** Characters per request: well under the server's 512 kB for one request body. */
	const CHUNK = 100_000;

	/** Ends a part before a character that UTF-16 keeps in two halves, so none is cut in two. */
	function partEnd(text: string, at: number): number {
		const end = Math.min(text.length, at + CHUNK);
		// A code point above U+FFFF that starts at end - 1 has its second half at end.
		return end < text.length && (text.codePointAt(end - 1) ?? 0) > 0xffff ? end - 1 : end;
	}

	async function upload(list: FileList | null) {
		const files = [...(list ?? [])].filter((f) => UFT_FILE.test(f.webkitRelativePath || f.name));
		if (picker) picker.value = '';
		if (files.length === 0) {
			error = t().uft.noScripts;
			return;
		}
		if (files.length > UFT_LIMITS.files) {
			error = t().uft.tooManyFiles(UFT_LIMITS.files);
			return;
		}
		busy = true;
		error = null;
		imported = [];
		selected.clear();
		try {
			const { id } = await startUftUpload();
			let batch: { path: string; text: string }[] = [];
			let size = 0;
			const send = async () => {
				if (batch.length === 0) return;
				await addUftUpload({ id, parts: batch });
				batch = [];
				size = 0;
			};
			for (const [n, file] of files.entries()) {
				progress = t().uft.reading(n + 1, files.length);
				// oxlint-disable-next-line no-await-in-loop -- one file at a time keeps the browser's memory low
				const text = decodeUftFile(new Uint8Array(await file.arrayBuffer()));
				if (text.length > UFT_LIMITS.fileChars) continue;
				const path = file.webkitRelativePath || file.name;
				let at = 0;
				do {
					const end = partEnd(text, at);
					// oxlint-disable-next-line no-await-in-loop -- the parts of a file are appended in order
					if (size + (end - at) > CHUNK || batch.length >= 400) await send();
					batch.push({ path, text: text.slice(at, end) });
					size += end - at;
					at = end;
				} while (at < text.length);
			}
			await send();
			source = { kind: 'upload', id };
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
			progress = null;
		}
	}

	async function readGit() {
		busy = true;
		error = null;
		imported = [];
		selected.clear();
		progress = t().uft.readingRepository;
		try {
			await fetchUftRepository();
			source = { kind: 'git' };
			await scanUft({ kind: 'git' }).refresh();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
			progress = null;
		}
	}

	async function runImport() {
		if (!source || selected.size === 0) return;
		busy = true;
		error = null;
		try {
			imported = await importUft({ source, paths: [...selected], replacePlans });
			selected.clear();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	type Design = 'Positive' | 'Negative' | 'Critical' | 'Information' | 'Neutral';

	/** Where a UFT test stands on its way to being retired. */
	function stage(test: UftTestSummary): { text: string; design: Design; hint: string } {
		const m = test.imported;
		const words = t().uft.stage;
		if (!m) return { text: words.notImported, design: 'Neutral', hint: '' };
		if (m.open > 0) return { text: words.open(m.open), design: 'Critical', hint: words.openHint };
		if (m.fixme) return { text: words.ready, design: 'Information', hint: words.readyHint };
		if (!m.reviewer) return { text: words.review, design: 'Information', hint: words.reviewHint };
		if (m.streak >= m.target)
			return {
				text: words.done,
				design: 'Positive',
				hint: words.doneHint(m.streak, m.reviewer)
			};
		if (m.lastStatus && m.lastStatus !== 'passed')
			return { text: words.lastRun(m.lastStatus), design: 'Negative', hint: words.lastRunHint };
		return {
			text: words.streak(m.streak, m.target),
			design: 'Information',
			hint: words.streakHint
		};
	}

	const counts = $derived({
		imported: tests.filter((test) => test.imported).length,
		retired: tests.filter((test) => stage(test).design === 'Positive').length
	});

	const allSelected = $derived(tests.length > 0 && tests.every((test) => selected.has(test.path)));
	function toggleAll(on: boolean) {
		for (const test of tests) {
			if (on) selected.add(test.path);
			else selected.delete(test.path);
		}
	}
	function toggle(path: string, on: boolean) {
		if (on) selected.add(path);
		else selected.delete(path);
	}
	const share = (test: UftTestSummary) =>
		test.statements === 0 ? 0 : Math.round((test.translated / test.statements) * 100);
</script>

<div class="page-head">
	<ui5-title level="H2">{t().nav.uft}</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		<Sentence text={t().uft.technical(setup.current?.retireAfter ?? '')} />
	{:else}
		{t().uft.plain}
	{/if}
</ui5-message-strip>

<ui5-card class="block">
	<ui5-card-header slot="header" title-text={t().uft.where}></ui5-card-header>
	<div class="card-body">
		<ui5-segmented-button
			accessible-name={t().uft.where}
			onselection-change={(e: CustomEvent<{ selectedItems: HTMLElement[] }>) =>
				choose(e.detail.selectedItems[0]?.dataset.way === 'git' ? 'git' : 'upload')}
		>
			<ui5-segmented-button-item data-way="upload" selected={way === 'upload' || undefined}>
				{t().uft.upload}
			</ui5-segmented-button-item>
			<ui5-segmented-button-item data-way="git" selected={way === 'git' || undefined}>
				{t().uft.git}
			</ui5-segmented-button-item>
		</ui5-segmented-button>

		{#if way === 'upload'}
			<p class="muted">{t().uft.uploadHint}</p>
			<div class="row">
				<input
					bind:this={picker}
					class="picker"
					type="file"
					webkitdirectory
					multiple
					aria-label={t().uft.folder}
					onchange={(e) => upload(e.currentTarget.files)}
				/>
				<ui5-button icon="attachment" disabled={busy || undefined} onclick={() => picker?.click()}>
					{t().uft.chooseFolder}
				</ui5-button>
			</div>
		{:else if setup.current && !gitReady}
			<ui5-message-strip design="Critical" hide-close-button>
				{setup.current.git.problem ?? t().uft.gitNotSetUp}
				<SettingsLink />
			</ui5-message-strip>
		{:else if setup.current}
			<div class="row">
				<span class="mono">{setup.current.git.repository}</span>
				<ui5-button icon="refresh" disabled={busy || undefined} onclick={readGit}>
					{t().uft.read}
				</ui5-button>
			</div>
		{/if}
		{#if busy}
			<div class="row">
				<ui5-busy-indicator active size="S"></ui5-busy-indicator>
				<span class="muted">{progress ?? t().uft.working}</span>
			</div>
		{/if}
	</div>
</ui5-card>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}

{#if scanned?.error}
	<ui5-message-strip design="Negative" hide-close-button>
		{errorMessage(scanned.error)}
	</ui5-message-strip>
{:else if scanned && !scanned.ready}
	<ui5-busy-indicator active></ui5-busy-indicator>
{:else if scanned && scanned.current === null && !busy}
	<p class="muted">{t().uft.notRead}</p>
{:else if scanned?.current}
	{@const result = scanned.current}
	{#each result.notes as note (note)}
		<ui5-message-strip design="Critical" hide-close-button>{note}</ui5-message-strip>
	{/each}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text={t().uft.tests}
			subtitle-text={t().uft.found({
				found: tests.length,
				origin: result.origin,
				imported: counts.imported,
				retired: counts.retired
			})}
		></ui5-card-header>
		<div class="card-body">
			{#if tests.length === 0}
				<p class="muted">{t().uft.none}</p>
			{:else}
				<ui5-table accessible-name={t().uft.tests}>
					<ui5-table-header-row slot="headerRow">
						<ui5-table-header-cell width="3rem">
							<ui5-checkbox
								accessible-name={t().uft.selectAll}
								checked={allSelected || undefined}
								onchange={(e: Event) => toggleAll((e.target as HTMLInputElement).checked)}
							></ui5-checkbox>
						</ui5-table-header-cell>
						<ui5-table-header-cell min-width="14rem">{t().common.test}</ui5-table-header-cell>
						<ui5-table-header-cell>{t().uft.drives}</ui5-table-header-cell>
						<ui5-table-header-cell min-width="10rem">{t().uft.translated}</ui5-table-header-cell>
						<ui5-table-header-cell min-width="10rem">{t().uft.status}</ui5-table-header-cell>
					</ui5-table-header-row>
					{#each tests as test (test.path)}
						{@const s = stage(test)}
						<ui5-table-row>
							<ui5-table-cell>
								<ui5-checkbox
									accessible-name={t().imports.select(test.name)}
									checked={selected.has(test.path) || undefined}
									onchange={(e: Event) => toggle(test.path, (e.target as HTMLInputElement).checked)}
								></ui5-checkbox>
							</ui5-table-cell>
							<ui5-table-cell>
								<div>
									<strong>{test.name}</strong>
									<div class="muted">{test.actions.join(' · ')}</div>
									{#if view.technical}
										<div class="muted mono">{test.path}</div>
										<div class="muted mono">sap-tests/{test.imported?.spec ?? test.spec}</div>
									{/if}
								</div>
							</ui5-table-cell>
							<ui5-table-cell>{t().uft.target[test.target]}</ui5-table-cell>
							<ui5-table-cell>
								<div class="translated">
									<ui5-progress-indicator
										value={share(test)}
										display-value={t().uft.share(test.translated, test.statements)}
										accessible-name={t().uft.shareName(test.translated, test.statements)}
									></ui5-progress-indicator>
								</div>
							</ui5-table-cell>
							<ui5-table-cell>
								<div>
									<ui5-tag design={s.design}>{s.text}</ui5-tag>
									{#if s.hint}<div class="muted">{s.hint}</div>{/if}
								</div>
							</ui5-table-cell>
						</ui5-table-row>
					{/each}
				</ui5-table>
			{/if}
		</div>
	</ui5-card>

	{#if tests.length > 0}
		<ui5-card class="block form-card">
			<ui5-card-header
				slot="header"
				title-text={t().imports.import}
				subtitle-text={setup.current
					? t().uft.folders(setup.current.folders.webgui ?? '?', setup.current.folders.fiori ?? '?')
					: ''}
			></ui5-card-header>
			<div class="form">
				<ui5-label for="replace" show-colon>{t().imports.plansBefore}</ui5-label>
				<ui5-checkbox
					id="replace"
					text={t().uft.replace}
					checked={replacePlans || undefined}
					onchange={(e: Event) => (replacePlans = (e.target as HTMLInputElement).checked)}
				></ui5-checkbox>
				<span></span>
				<p class="muted">{t().uft.neverReplaced}</p>
				<span></span>
				<div class="row">
					<ui5-button
						icon="process"
						design="Emphasized"
						disabled={busy || selected.size === 0 || undefined}
						onclick={runImport}
					>
						{t().imports.importCount(selected.size)}
					</ui5-button>
					{#if selected.size === 0}<span class="muted">{t().imports.selectFirst}</span>{/if}
				</div>
			</div>
		</ui5-card>
	{/if}
{/if}

{#if imported.length > 0}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text={t().imports.imported}
			subtitle-text={view.technical ? t().uft.importedTechnical : t().uft.importedPlain}
		></ui5-card-header>
		<div class="card-body">
			<ul class="imported">
				{#each imported as result (result.path)}
					<li>
						{#snippet name()}<strong>{result.name}</strong>{/snippet}
						<Sentence
							text={t().uft.importedLine({
								translated: result.translated,
								statements: result.statements,
								spec: t().imports.outcome[result.spec.outcome],
								plan: t().imports.outcome[result.plan.outcome],
								technical: view.technical
							})}
							parts={{ name }}
						/>
						<ImportedNext spec={result.spec.file} plan={result.plan.file} />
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
	.translated {
		min-width: 9rem;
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
	.form p {
		margin: 0;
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
