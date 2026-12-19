<script lang="ts">
	import { issueText } from '#lib/shared/i18n/finding.js';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { SvelteSet } from 'svelte/reactivity';
	import QualityHelp from '#lib/components/QualityHelp.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import { flowHref, newSetHref, recorderHref, testsHref } from '#lib/client/links.js';
	import { picks } from '#lib/client/set-picks.svelte.js';
	import { runAndOpen } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { isDestructive } from '#lib/shared/destructive.js';
	import { kindLabel, specName } from '#lib/shared/format.js';
	import { isInternal, searchSpecs } from '#lib/shared/internal.js';
	import { qualityHint } from '#lib/shared/quality.js';
	import { getSpecs, getSystems } from '#lib/remote/specs.remote.js';
	import { getStability } from '#lib/remote/runs.remote.js';
	import type { SetRule } from '#lib/shared/test-sets.js';
	import type { SpecFile, Surface } from '#lib/shared/types.js';

	const specs = getSpecs();
	const systems = getSystems();
	const stab = getStability();

	// Neither a system id (lower case letters, digits, dashes) nor a surface group.
	const ALL = '*';
	/**
	 * Tests that start signed in to no system of sap-tests/systems.json are grouped by what they
	 * drive (the Fiori demo kit, API, demo, the plugin's own tests).
	 */
	const SURFACES: Surface[] = ['fiori', 'webgui', 'api', 'demo', 'other'];
	const surfaceGroup = (surface: Surface) => `surface:${surface}`;

	/** With more files than this, they start closed, so the page is a list to pick from. */
	const OPEN_UP_TO = 8;

	// The group and the search are kept in the address, so a link opens the same view.
	const wanted = $derived(page.url.searchParams.get('show') ?? ALL);
	const q = $derived(page.url.searchParams.get('q') ?? '');
	function show(change: { show?: string; q?: string }) {
		const next = { show: filter, q, ...change };
		// Typing goes on in the search field, and the list stays where it is.
		void goto(testsHref({ show: next.show === ALL ? null : next.show, q: next.q }), {
			replace: true,
			reset: false
		});
	}
	let error = $state<string | null>(null);

	const groupOf = (f: SpecFile) => f.system ?? surfaceGroup(f.surface);
	// The tests of the project's own tools are for the people who work on them.
	const listed = $derived(
		(specs.current ?? []).filter((f) => view.technical || !isInternal(f.file))
	);
	const hidden = $derived((specs.current?.length ?? 0) - listed.length);
	const nameOf = (f: SpecFile) => (view.technical ? f.file : specName(f.file));
	// The systems in the order of systems.json, then the other tests.
	const groups = $derived([
		...new Set([
			...(systems.current ?? []).map((s) => s.id),
			...listed.flatMap((f) => (f.system ? [f.system] : [])),
			...SURFACES.map((s) => surfaceGroup(s))
		])
	]);
	const title = (group: string) => {
		const surface = SURFACES.find((s) => surfaceGroup(s) === group);
		if (surface) return kindLabel(surface, undefined, lang());
		return systems.current?.find((s) => s.id === group)?.title ?? group;
	};
	const counts = $derived(
		listed.reduce((acc, f) => {
			acc.set(groupOf(f), (acc.get(groupOf(f)) ?? 0) + f.tests.length);
			return acc;
		}, new Map<string, number>())
	);
	const total = $derived([...counts.values()].reduce((a, b) => a + b, 0));
	// Only groups that have tests get a filter; the selected one stays even when it empties.
	const filters = $derived([ALL, ...groups.filter((g) => counts.get(g) || g === wanted)]);
	const filter = $derived(filters.includes(wanted) ? wanted : ALL);
	const inGroup = $derived(listed.filter((f) => filter === ALL || groupOf(f) === filter));
	const files = $derived(searchSpecs(inGroup, q, nameOf));
	const closed = $derived(files.length > OPEN_UP_TO && !q.trim());
	// A search can leave only some tests of a file; its Run button then runs the ones shown.
	const sizes = $derived(new Map(listed.map((f) => [f.file, f.tests.length])));
	const shown = (f: SpecFile) =>
		f.tests.length === sizes.get(f.file)
			? [f.file]
			: f.tests.map((test) => `${f.file}:${test.line}`);
	const lastStatus = $derived(
		new Map((stab.current?.rows ?? []).map((r) => [r.key, r.lastStatus]))
	);

	function onFilter(e: CustomEvent<{ selectedItems: HTMLElement[] }>) {
		const value = e.detail.selectedItems[0]?.dataset.value;
		show({ show: filters.find((f) => f === value) ?? ALL });
	}

	async function run(specFiles: string[]) {
		error = await runAndOpen({ files: specFiles });
	}

	// Tests picked for a new test set, by key: they stay picked while the search or group changes.
	const picked = new SvelteSet<string>();
	const pickedIn = (f: SpecFile) => f.tests.filter((test) => picked.has(test.key)).length;
	function pickFile(f: SpecFile, on: boolean) {
		for (const test of f.tests) {
			if (on) picked.add(test.key);
			else picked.delete(test.key);
		}
	}
	/** A file whose tests are all picked becomes a rule for the file, which takes its new tests too. */
	function saveAsSet() {
		picks.rules = (specs.current ?? []).flatMap((f): SetRule[] => {
			const keys = f.tests.filter((test) => picked.has(test.key)).map((test) => test.key);
			if (keys.length === 0) return [];
			if (keys.length === f.tests.length) return [{ file: f.file }];
			return [...new Set(keys)].map((key) => ({ test: key }));
		});
		void goto(newSetHref());
	}
</script>

<div class="page-head">
	<ui5-title level="H2">{t().tests.title}</ui5-title>
	{#if filters.length > 2}
		<ui5-segmented-button onselection-change={onFilter} accessible-name={t().tests.filter}>
			{#each filters as f (f)}
				<ui5-segmented-button-item data-value={f} selected={filter === f || undefined}>
					{f === ALL ? t().tests.all : title(f)} ({f === ALL ? total : (counts.get(f) ?? 0)})
				</ui5-segmented-button-item>
			{/each}
		</ui5-segmented-button>
	{/if}
	<span class="spacer"></span>
	{#if picked.size > 0}
		<span class="muted">{t().tests.picked(picked.size)}</span>
		<ui5-button icon="list" design="Emphasized" onclick={saveAsSet}
			>{t().tests.saveAsSet}</ui5-button
		>
		<ui5-button design="Transparent" onclick={() => picked.clear()}
			>{t().tests.clearPicks}</ui5-button
		>
	{/if}
	<ui5-input
		class="search"
		type="Search"
		value={q}
		placeholder={t().tests.search}
		accessible-name={t().tests.searchName}
		show-clear-icon
		oninput={(e: Event) => show({ q: (e.target as HTMLInputElement).value })}
	>
		<ui5-icon slot="icon" name="search"></ui5-icon>
	</ui5-input>
	<ui5-button
		icon="refresh"
		design="Transparent"
		onclick={() => specs.refresh()}
		tooltip={t().tests.lookForNew}
	></ui5-button>
</div>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}

{#if !specs.current}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if files.length === 0 && q.trim()}
	<ui5-illustrated-message name="NoSearchResults" title-text={t().tests.noMatch(q.trim())}>
		<span slot="subtitle">
			{t().tests.searchLooks(filter === ALL ? undefined : title(filter))}
			<a href={testsHref()}>{t().tests.showAll}</a>
		</span>
	</ui5-illustrated-message>
{:else if files.length === 0}
	<ui5-illustrated-message name="NoData" title-text={t().tests.noTests}>
		<span slot="subtitle">
			<Sentence text={t().tests.getStarted(view.technical)} parts={{ record }} />
		</span>
	</ui5-illustrated-message>
{/if}

{#snippet record()}<a href={recorderHref()}>{t().tests.record}</a>{/snippet}

{#each files as file (file.file)}
	{@const name = nameOf(file)}
	<ui5-panel header-text={name} class="file-panel" collapsed={closed || undefined}>
		<div slot="header" class="file-head">
			{@const some = pickedIn(file)}
			<ui5-checkbox
				accessible-name={t().tests.pickFile}
				checked={(some > 0 && some === file.tests.length) || undefined}
				indeterminate={(some > 0 && some < file.tests.length) || undefined}
				onclick={(e: Event) => e.stopPropagation()}
				onchange={(e: Event) => pickFile(file, (e.target as HTMLInputElement).checked)}
			></ui5-checkbox>
			<ui5-title level="H5">{name}</ui5-title>
			<ui5-tag hide-state-icon>{kindLabel(file.surface, file.systemTitle, lang())}</ui5-tag>
			<span class="spacer"></span>
			<ui5-button
				icon="play"
				design="Transparent"
				onclick={(e: Event) => {
					e.stopPropagation();
					void run(shown(file));
				}}
			>
				{t().tests.runFile(file.tests.length)}
			</ui5-button>
		</div>
		{#if file.parseError}
			<ui5-message-strip design="Negative" hide-close-button>
				{t().tests.parseError(view.technical ? file.parseError : undefined)}
			</ui5-message-strip>
		{/if}
		{#each file.issues as issue (issue.rule + issue.line)}
			<ui5-message-strip design="Critical" hide-close-button>
				{view.technical ? t().common.line(issue.line) : ''}{issueText(issue, lang())}
			</ui5-message-strip>
		{/each}
		<ui5-table overflow-mode="Popin">
			<ui5-table-header-row slot="headerRow">
				<!-- Fixed widths for the short columns, so the title gets the rest and every file's table lines up. -->
				<ui5-table-header-cell min-width="260px">{t().common.test}</ui5-table-header-cell>
				<ui5-table-header-cell width="5rem">{t().tests.steps}</ui5-table-header-cell>
				<ui5-table-header-cell width="13rem">
					<span class="row">{t().tests.quality} <QualityHelp /></span>
				</ui5-table-header-cell>
				<ui5-table-header-cell width="8rem">{t().common.lastResult}</ui5-table-header-cell>
				<ui5-table-header-cell width="15rem">{t().tests.actions}</ui5-table-header-cell>
			</ui5-table-header-row>
			{#each file.tests as test, i (test.key + i)}
				{@const errors = test.issues.filter((i) => i.severity === 'error').length}
				{@const warnings = test.issues.filter((i) => i.severity === 'warning').length}
				{@const infos = test.issues.filter((i) => i.severity === 'info').length}
				<ui5-table-row>
					<ui5-table-cell>
						<div class="pick">
							<ui5-checkbox
								accessible-name={t().tests.pick}
								checked={picked.has(test.key) || undefined}
								onchange={(e: Event) => {
									if ((e.target as HTMLInputElement).checked) picked.add(test.key);
									else picked.delete(test.key);
								}}
							></ui5-checkbox>
							<div>
								<a href={flowHref(test.key)}>{test.title}</a>
								{#if isDestructive(test)}
									<ui5-tag design="Negative" hide-state-icon title={t().tests.destructiveHint}>
										{t().tests.destructive}
									</ui5-tag>
								{/if}
								{#if view.technical}
									<div class="muted">
										{t().tests.lineOf(test.line, !!test.dynamic)}
									</div>
								{/if}
							</div>
						</div>
					</ui5-table-cell>
					<ui5-table-cell>{test.steps.length}</ui5-table-cell>
					<ui5-table-cell>
						<div class="row">
							{#if errors}
								<ui5-tag design="Negative" title={qualityHint('error', lang())}>
									{t().quality.count('error', errors)}
								</ui5-tag>
							{/if}
							{#if warnings}
								<ui5-tag design="Critical" title={qualityHint('warning', lang())}>
									{t().quality.count('warning', warnings)}
								</ui5-tag>
							{/if}
							{#if infos}
								<ui5-tag design="Information" title={qualityHint('info', lang())}>
									{t().quality.count('info', infos)}
								</ui5-tag>
							{/if}
							{#if !test.issues.length}
								<ui5-tag design="Positive" title={t().quality.none}>{t().tests.noIssues}</ui5-tag>
							{/if}
						</div>
					</ui5-table-cell>
					<ui5-table-cell><StatusTag status={lastStatus.get(test.key)} /></ui5-table-cell>
					<ui5-table-cell>
						<div class="row">
							<ui5-button icon="process" onclick={() => goto(flowHref(test.key))}>
								{t().tests.viewSteps}
							</ui5-button>
							<ui5-button icon="play" onclick={() => run([`${file.file}:${test.line}`])}>
								{t().tests.run}
							</ui5-button>
						</div>
					</ui5-table-cell>
				</ui5-table-row>
			{/each}
		</ui5-table>
	</ui5-panel>
{/each}

{#if hidden > 0}
	<p class="muted hidden-note">{t().tests.hidden(hidden)}</p>
{/if}

<style>
	.search {
		width: 16rem;
		max-width: 100%;
	}
	.hidden-note {
		margin: 0.5rem 0 0;
	}
	.file-panel {
		margin-bottom: 0.75rem;
	}
	.file-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		min-width: 0;
	}
	.file-head ui5-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.file-head ui5-button {
		flex: none;
	}
	.spacer {
		flex: 1;
	}
	.pick {
		display: flex;
		align-items: flex-start;
	}
	.pick ui5-checkbox {
		margin: -0.6rem 0 -0.6rem -0.6rem;
		flex: none;
	}
</style>
