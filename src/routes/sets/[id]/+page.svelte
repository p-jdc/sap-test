<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import { editSetHref, flowHref, runsHref, setsHref } from '#lib/client/links.js';
	import { errorMessage, runAndOpen } from '#lib/client/run-actions.js';
	import { ruleText } from '#lib/client/set-rules.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { getStability } from '#lib/remote/runs.remote.js';
	import { getImportedProcess, getImportedProcesses } from '#lib/remote/signavio.remote.js';
	import { deleteTestSet, getTestSet } from '#lib/remote/test-sets.remote.js';
	import { MAX_RUN_FILES } from '#lib/shared/failed-again.js';
	import { specName } from '#lib/shared/format.js';
	import { stepTitle } from '#lib/shared/signavio.js';
	import type { SetRule } from '#lib/shared/test-sets.js';

	const id = $derived(page.params.id ?? '');
	const found = $derived(getTestSet(id));
	const stab = getStability();
	const processes = getImportedProcesses();
	const lastStatus = $derived(
		new Map((stab.current?.rows ?? []).map((r) => [r.key, r.lastStatus]))
	);

	let error = $state<string | null>(null);
	let busy = $state(false);
	let asking = $state(false);

	async function run() {
		busy = true;
		error = await runAndOpen({ set: id });
		busy = false;
	}
	async function remove() {
		asking = false;
		busy = true;
		try {
			await deleteTestSet(id);
			await goto(setsHref());
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	// Processes and their steps by name, where they are imported.
	const processName = (model: string) =>
		processes.current?.find((p) => p.model.id === model)?.model.name;
	function words(rule: SetRule): string {
		const steps =
			'process' in rule && rule.step !== undefined && processName(rule.process) !== undefined
				? getImportedProcess(rule.process).current?.outline.steps
				: undefined;
		return ruleText(rule, t().sets.rule, {
			technical: view.technical,
			process: processName,
			step: (_, step) => {
				const named = steps?.find((s) => s.id === step);
				return named ? stepTitle(named, lang()) : undefined;
			}
		});
	}
</script>

{#snippet ruleList(rules: SetRule[])}
	<ul class="rules">
		{#each rules as rule, i (i)}
			<li>{i > 0 ? `${t().sets.or} ` : ''}{words(rule)}</li>
		{/each}
	</ul>
{/snippet}

{#if found.current === undefined && !found.error}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if !found.current}
	<ui5-message-strip design="Negative" hide-close-button>
		{t().sets.gone} <a href={setsHref()}>{t().sets.all}</a>
	</ui5-message-strip>
{:else}
	{@const { set, tests, entries, unmatched, runs } = found.current}
	<div class="page-head">
		<div>
			<ui5-title level="H2">{set.name}</ui5-title>
			<div class="muted"><a href={setsHref()}>{t().sets.all}</a></div>
		</div>
		<span class="spacer"></span>
		<ui5-button
			icon="play"
			design="Emphasized"
			disabled={busy || tests.length === 0 || entries > MAX_RUN_FILES || undefined}
			onclick={run}
		>
			{t().sets.run}
		</ui5-button>
		<ui5-button icon="edit" onclick={() => goto(editSetHref(set.id))}>{t().sets.edit}</ui5-button>
		<ui5-button icon="delete" design="Transparent" onclick={() => (asking = true)}>
			{t().sets.delete}
		</ui5-button>
	</div>

	{#if set.description}<p class="description">{set.description}</p>{/if}
	{#if error}
		<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
	{/if}

	<section class="rule-block">
		<ui5-title level="H5">{t().sets.takes}</ui5-title>
		{@render ruleList(set.include)}
		{#if set.exclude?.length}
			<ui5-title level="H5">{t().sets.leavesOut}</ui5-title>
			{@render ruleList(set.exclude)}
		{/if}
	</section>

	{#if unmatched.length > 0}
		<ui5-message-strip design="Critical" hide-close-button>
			{t().sets.lost}
			{unmatched.map((r) => words(r)).join('; ')}
		</ui5-message-strip>
	{/if}
	{#if entries > MAX_RUN_FILES}
		<ui5-message-strip design="Critical" hide-close-button>
			{t().sets.tooMany(entries, MAX_RUN_FILES)}
		</ui5-message-strip>
	{/if}

	<div class="tests-head">
		<ui5-title level="H4">
			{tests.length === 0 ? t().sets.picksNone : t().sets.picks(tests.length)}
		</ui5-title>
		<span class="spacer"></span>
		{#if runs > 0}
			<a href={runsHref(set.id)}>{t().sets.results(runs)}</a>
		{:else}
			<span class="muted">{t().sets.results(0)}</span>
		{/if}
	</div>
	{#if tests.length > 0}
		<ui5-table overflow-mode="Popin">
			<ui5-table-header-row slot="headerRow">
				<ui5-table-header-cell min-width="260px">{t().common.test}</ui5-table-header-cell>
				<ui5-table-header-cell min-width="160px">{t().sets.file}</ui5-table-header-cell>
				<ui5-table-header-cell width="8rem">{t().common.lastResult}</ui5-table-header-cell>
			</ui5-table-header-row>
			{#each tests as test, i (test.key + i)}
				<ui5-table-row>
					<ui5-table-cell><a href={flowHref(test.key)}>{test.title}</a></ui5-table-cell>
					<ui5-table-cell class={[view.technical && 'mono']}>
						{view.technical ? `${test.file}:${test.line}` : specName(test.file)}
					</ui5-table-cell>
					<ui5-table-cell><StatusTag status={lastStatus.get(test.key)} /></ui5-table-cell>
				</ui5-table-row>
			{/each}
		</ui5-table>
	{/if}

	{#if asking}
		<ui5-dialog
			open
			header-text={t().sets.delete}
			state="Critical"
			onclose={() => (asking = false)}
		>
			<p class="ask">{t().sets.deleteConfirm(set.name)}</p>
			<div slot="footer" class="footer">
				<ui5-button design="Negative" onclick={remove}>{t().sets.delete}</ui5-button>
				<ui5-button design="Transparent" onclick={() => (asking = false)}>
					{t().sets.editor.cancel}
				</ui5-button>
			</div>
		</ui5-dialog>
	{/if}
{/if}

<style>
	.description {
		max-width: 52rem;
		margin: 0 0 0.75rem;
	}
	.rule-block {
		margin-bottom: 0.75rem;
	}
	.rules {
		margin: 0.25rem 0 0.5rem;
		padding-left: 1.25rem;
	}
	.tests-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 1rem 0 0.5rem;
	}
	.spacer {
		flex: 1;
	}
	.ask {
		max-width: 32rem;
		margin: 0;
	}
	.footer {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		width: 100%;
		padding: 0.25rem 0;
	}
</style>
