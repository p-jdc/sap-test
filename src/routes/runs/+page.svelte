<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Sentence from '#lib/components/Sentence.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import { homeHref, runHref, runsHref, testsHref } from '#lib/client/links.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { scopeLabel, when } from '#lib/shared/format.js';
	import { plainDuration } from '#lib/shared/handover.js';
	import { errorMessage, runAndOpen } from '#lib/client/run-actions.js';
	import { MAX_RUN_FILES } from '#lib/shared/failed-again.js';
	import {
		cancelQueuedRun,
		getFailedOf,
		getLandscapes,
		getOlderRuns,
		getRuns,
		getRunsOf
	} from '#lib/remote/runs.remote.js';
	import { getTestSets } from '#lib/remote/test-sets.remote.js';
	import { SET_ID } from '#lib/shared/test-sets.js';
	import type { QueuedRun, QueueWait, RunMeta } from '#lib/shared/types.js';

	/** How often the list is asked again while runs go or wait. */
	const REFRESH_MS = 5000;

	const runs = getRuns();
	const queue = $derived(runs.current?.queue ?? []);
	const anyBy = $derived(queue.some((q) => q.by !== undefined));
	/** What went wrong in the last action on the list: taking a run out of the queue, or starting one. */
	let actionError = $state<string | null>(null);
	let cancelling = $state<string | null>(null);
	/** The run whose failed tests are being started again. */
	let starting = $state<string | null>(null);

	// The list is no live stream: while runs go or wait, it is asked again now and then, so a run
	// that leaves the queue shows up among the results.
	$effect(() => {
		if ((runs.current?.active.length ?? 0) === 0 && queue.length === 0) return;
		const timer = setInterval(() => {
			void runs.refresh();
			void filtered?.refresh();
		}, REFRESH_MS);
		return () => {
			clearInterval(timer);
		};
	});

	async function cancel(q: QueuedRun) {
		cancelling = q.id;
		actionError = null;
		try {
			await cancelQueuedRun(q.id);
		} catch (e) {
			actionError = errorMessage(e);
		} finally {
			cancelling = null;
		}
	}

	/** Starts the tests of a run that failed again ("Run failed again", failed-again.ts). */
	async function rerunFailed(r: RunMeta) {
		starting = r.id;
		actionError = null;
		try {
			const files = await getFailedOf(r.id);
			actionError =
				files.length === 0
					? t().run.noneFailed
					: files.length > MAX_RUN_FILES
						? t().run.tooManyFailed(files.length, MAX_RUN_FILES)
						: await runAndOpen({ files, target: r.target ?? null, repeats: r.id });
		} catch (e) {
			actionError = errorMessage(e);
		} finally {
			starting = null;
		}
	}

	/** What a queued run waits for, in words; a run on the same system is named in waitsOnRun. */
	function waitsText(wait: QueueWait): string {
		const say = t().runs.queue;
		switch (wait.kind) {
			case 'next':
				return say.next;
			case 'turn':
				return say.turn;
			case 'full':
				return say.full(wait.runs);
			case 'healer':
				return say.healer(wait.title);
			case 'assistant':
				return say.assistant;
			case 'workflow':
				return say.workflow;
			case 'system':
				return say.system;
		}
	}

	// The landscapes runs went to (systems.json, `targets`): a column and a filter once there are any.
	const landscapes = getLandscapes();
	const targets = $derived(landscapes.current ?? []);
	/** The landscape the list is limited to; undefined for all runs. */
	let target = $state<string>();
	// The saved test set the list is limited to, from the address (a set's page links here).
	const testSets = getTestSets();
	const sets = $derived(testSets.current?.sets ?? []);
	const wantedSet = $derived(page.url.searchParams.get('set') ?? '');
	const set = $derived(SET_ID.test(wantedSet) ? wantedSet : undefined);
	const where = $derived({
		...(target === undefined ? {} : { target }),
		...(set === undefined ? {} : { set })
	});
	const filtered = $derived(
		target === undefined && set === undefined ? undefined : getRunsOf(where)
	);
	const list = $derived(filtered ? filtered.current : runs.current);
	/** A set's name: from the sets, or from a run of it, for one deleted since. */
	const setName = (id: string) =>
		sets.find((s) => s.id === id)?.name ??
		list?.runs.find((r) => r.testSet?.id === id)?.testSet?.name ??
		id;
	const showTarget = $derived(
		targets.length > 0 || (list?.runs ?? []).some((r) => r.target !== undefined)
	);
	const targetTitle = (id: string | undefined) =>
		id === undefined ? '–' : (targets.find((l) => l.id === id)?.title ?? id);

	// The list starts with the newest runs. Each "show older" adds the page after the last run
	// shown; `after` holds the run each added page starts behind.
	let after = $state<string[]>([]);
	const older = $derived(after.map((id) => getOlderRuns({ before: id, ...where })));
	const shown = $derived(
		(list?.runs.length ?? 0) + older.reduce((n, chunk) => n + (chunk.current?.length ?? 0), 0)
	);
	const last = $derived(older.at(-1)?.current?.at(-1) ?? list?.runs.at(-1));
	const loading = $derived(older.some((chunk) => !chunk.current));

	function showOlder() {
		if (last) after.push(last.id);
	}
	function refresh() {
		after = [];
		void runs.refresh();
		void filtered?.refresh();
	}
	function filterBy(e: CustomEvent<{ selectedOption: HTMLElement }>) {
		after = [];
		target = e.detail.selectedOption.dataset.id || undefined;
	}
	function filterBySet(e: CustomEvent<{ selectedOption: HTMLElement }>) {
		after = [];
		void goto(runsHref(e.detail.selectedOption.dataset.id || undefined), { replaceState: true });
	}
</script>

{#snippet row(r: RunMeta)}
	<ui5-table-row interactive onclick={() => goto(runHref(r.id))} style="cursor: pointer">
		<ui5-table-cell>
			<div>
				<a href={runHref(r.id)}>{r.name ?? when(r.startedAt, lang())}</a>
				{#if r.name}<div class="muted">{when(r.startedAt, lang())}</div>{/if}
			</div>
		</ui5-table-cell>
		<ui5-table-cell><StatusTag status={r.status} /></ui5-table-cell>
		{#if showTarget}
			<ui5-table-cell>{targetTitle(r.target)}</ui5-table-cell>
		{/if}
		<ui5-table-cell>{t().common.counts(r.stats)}</ui5-table-cell>
		<ui5-table-cell>
			{r.finishedAt
				? plainDuration(
						Date.parse(r.finishedAt) - Date.parse(r.startedAt),
						view.technical,
						t().common.underSecond,
						lang()
					)
				: '…'}
		</ui5-table-cell>
		{#if view.technical}
			<ui5-table-cell class="mono">
				{r.files.length ? r.files.join(', ') : t().common.allTests}{r.grep
					? ` · grep ${r.grep}`
					: ''}
			</ui5-table-cell>
		{:else}
			<ui5-table-cell>
				{r.testSet ? t().runs.ofSet(r.testSet.name) : scopeLabel(r.files, lang())}
			</ui5-table-cell>
		{/if}
		<ui5-table-cell>
			{#if r.status !== 'running' && r.stats.failed > 0}
				<ui5-button
					design="Transparent"
					icon="restart"
					disabled={starting === r.id || undefined}
					onclick={(e: Event) => {
						// The row opens the run; this button starts its failed tests instead.
						e.stopPropagation();
						void rerunFailed(r);
					}}
				>
					{t().runs.failedAgain}
				</ui5-button>
			{/if}
		</ui5-table-cell>
	</ui5-table-row>
{/snippet}

{#snippet waitsFor(q: QueuedRun)}
	{#if q.problem}
		<ui5-tag design="Negative" hide-state-icon>{t().runs.queue.notStarted}</ui5-tag>
		<div class="problem">{q.problem}</div>
	{:else if q.waits?.kind === 'system'}
		{@const wait = q.waits}
		{#snippet system()}{wait.system}{/snippet}
		{#snippet run()}<a href={runHref(wait.run)}>{t().runs.queue.theRun}</a>{/snippet}
		<Sentence text={t().runs.queue.system} parts={{ system, run }} />
	{:else if q.waits}
		{waitsText(q.waits)}
	{/if}
{/snippet}

{#snippet home()}<a href={homeHref()}>{t().runs.homePage}</a>{/snippet}
{#snippet tests()}<a href={testsHref()}>{t().runs.testsPage}</a>{/snippet}

<div class="page-head">
	<ui5-title level="H2">{t().runs.title}</ui5-title>
	<span class="spacer"></span>
	{#if sets.length > 0 || set !== undefined}
		<ui5-select class="target-filter" accessible-name={t().runs.set} onchange={filterBySet}>
			<ui5-option data-id="" selected={set === undefined || undefined}>
				{t().runs.allSets}
			</ui5-option>
			{#each sets as s (s.id)}
				<ui5-option data-id={s.id} selected={set === s.id || undefined}>{s.name}</ui5-option>
			{/each}
			{#if set !== undefined && !sets.some((s) => s.id === set)}
				<ui5-option data-id={set} selected>{setName(set)}</ui5-option>
			{/if}
		</ui5-select>
	{/if}
	{#if targets.length > 0}
		<ui5-select class="target-filter" accessible-name={t().runs.target} onchange={filterBy}>
			<ui5-option data-id="" selected={target === undefined || undefined}>
				{t().runs.allTargets}
			</ui5-option>
			{#each targets as l (l.id)}
				<ui5-option data-id={l.id} selected={target === l.id || undefined}>{l.title}</ui5-option>
			{/each}
		</ui5-select>
	{/if}
	<ui5-button icon="refresh" design="Transparent" onclick={refresh} tooltip={t().common.refresh}
	></ui5-button>
</div>

<!-- Outside the queue: a run that started meanwhile has left it, and the queue may be empty; and
	 for a run of the list started again. -->
{#if actionError}
	<ui5-message-strip design="Negative" onclose={() => (actionError = null)}>
		{actionError}
	</ui5-message-strip>
{/if}
{#if queue.length > 0}
	<section class="queue">
		<ui5-title level="H4">{t().runs.queue.title}</ui5-title>
		<ui5-table>
			<ui5-table-header-row slot="headerRow">
				<ui5-table-header-cell width="5rem">{t().runs.queue.place}</ui5-table-header-cell>
				<ui5-table-header-cell width="12rem">{t().runs.queue.queued}</ui5-table-header-cell>
				{#if anyBy}
					<ui5-table-header-cell width="10rem">{t().runs.queue.by}</ui5-table-header-cell>
				{/if}
				<ui5-table-header-cell min-width="160px">{t().runs.whatRan}</ui5-table-header-cell>
				<ui5-table-header-cell min-width="200px">{t().runs.queue.waitsFor}</ui5-table-header-cell>
				<ui5-table-header-cell width="14rem"></ui5-table-header-cell>
			</ui5-table-header-row>
			{#each queue as q (q.id)}
				<ui5-table-row>
					<ui5-table-cell>{q.place ?? '–'}</ui5-table-cell>
					<ui5-table-cell>{when(q.queuedAt, lang())}</ui5-table-cell>
					{#if anyBy}
						<ui5-table-cell>{q.by ?? ''}</ui5-table-cell>
					{/if}
					<ui5-table-cell class={[view.technical && 'mono']}>
						{#if view.technical}
							{q.files.length ? q.files.join(', ') : t().common.allTests}{q.grep
								? ` · grep ${q.grep}`
								: ''}
						{:else}
							{q.testSet ? t().runs.ofSet(q.testSet.name) : scopeLabel(q.files, lang())}
						{/if}
					</ui5-table-cell>
					<ui5-table-cell>{@render waitsFor(q)}</ui5-table-cell>
					<ui5-table-cell>
						{#if q.mayCancel}
							<ui5-button
								design="Transparent"
								icon={q.problem ? 'delete' : 'decline'}
								disabled={cancelling === q.id || undefined}
								onclick={() => cancel(q)}
							>
								{q.problem ? t().runs.queue.clear : t().runs.queue.cancel}
							</ui5-button>
						{/if}
					</ui5-table-cell>
				</ui5-table-row>
			{/each}
		</ui5-table>
	</section>
{/if}

{#if !runs.current || !list}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if set !== undefined && list.runs.length === 0}
	<ui5-illustrated-message name="NoSearchResults" title-text={t().runs.noneOfSet(setName(set))}
	></ui5-illustrated-message>
{:else if target !== undefined && list.runs.length === 0}
	<ui5-illustrated-message
		name="NoSearchResults"
		title-text={t().runs.noneOnTarget(targetTitle(target))}
	></ui5-illustrated-message>
{:else if runs.current.runs.length === 0 && queue.length === 0}
	<ui5-illustrated-message name="NoData" title-text={t().runs.nothingYet}>
		<span slot="subtitle"><Sentence text={t().runs.empty} parts={{ home, tests }} /></span>
	</ui5-illustrated-message>
{:else if list.runs.length > 0}
	<ui5-table>
		<ui5-table-header-row slot="headerRow">
			<ui5-table-header-cell width="16rem">{t().runs.run}</ui5-table-header-cell>
			<ui5-table-header-cell width="8rem">{t().common.result}</ui5-table-header-cell>
			{#if showTarget}
				<ui5-table-header-cell width="10rem">{t().runs.target}</ui5-table-header-cell>
			{/if}
			<ui5-table-header-cell width="16rem">{t().runs.tests}</ui5-table-header-cell>
			<ui5-table-header-cell width="7rem">{t().common.duration}</ui5-table-header-cell>
			<ui5-table-header-cell min-width="200px">{t().runs.whatRan}</ui5-table-header-cell>
			<ui5-table-header-cell width="14rem"></ui5-table-header-cell>
		</ui5-table-header-row>
		{#each list.runs as r (r.id)}
			{@render row(r)}
		{/each}
		{#each older as chunk, i (after[i])}
			{#each chunk.current ?? [] as r (r.id)}
				{@render row(r)}
			{/each}
		{/each}
	</ui5-table>
	{#if shown < list.total}
		<div class="more">
			<span class="muted">{t().runs.showing(shown, list.total)}</span>
			<ui5-button onclick={showOlder} disabled={loading || undefined}>
				{t().runs.older}
			</ui5-button>
		</div>
	{/if}
{/if}

<style>
	.target-filter {
		width: 12rem;
	}
	.queue {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-bottom: 1.5rem;
	}
	.problem {
		margin-top: 0.25rem;
		white-space: normal;
	}
	.more {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1rem;
		padding: 1rem;
	}
</style>
