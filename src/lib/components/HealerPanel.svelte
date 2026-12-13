<script lang="ts">
	import { goto } from '$app/navigation';
	import Markdown from '#lib/components/Markdown.svelte';
	import { runHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { duration } from '#lib/shared/format.js';
	import {
		discardHealerRepair,
		getHealer,
		getHealing,
		runRepairedTest,
		startHealer,
		stopHealer
	} from '#lib/remote/healer.remote.js';
	import { askForReview } from '#lib/remote/review.remote.js';
	import { askedText } from '#lib/shared/review-text.js';
	import { stepChangeText } from '#lib/shared/step-changes.js';

	/**
	 * The healer for one failed test of a finished run: a button that starts it, what it is doing,
	 * and its report with the changes it made, which stay in the working tree for review. With
	 * `run`, the repair is run by the page that shows the panel (a workflow), which stays open;
	 * without it the panel runs it and opens the new run.
	 */
	let {
		runId,
		testId,
		runActive,
		run
	}: {
		runId: string;
		testId: string;
		runActive: boolean;
		run?: () => Promise<unknown>;
	} = $props();

	const healer = getHealer();
	const healing = $derived(getHealing({ id: runId, testId }));
	const heal = $derived(healing.current);
	const working = $derived(heal?.status === 'running');
	/** Busy elsewhere: on another test, or a run is going. */
	const busy = $derived(
		runActive ||
			(!!healer.current?.active &&
				(healer.current.active.runId !== runId || healer.current.active.testId !== testId))
	);
	/** Files of this repair that nobody has read: they run nowhere until it is run or discarded. */
	const unread = $derived(heal?.unreviewed ?? []);
	/** Why the healer cannot start: off or not set up, or a repair elsewhere is not read yet. */
	const startProblem = $derived(healer.current?.problem ?? healer.current?.unread ?? null);
	let error = $state<string | null>(null);
	/** The healer works on another test: asked again until it is done, so the button frees up. */
	const elsewhere = $derived(!!healer.current?.active && !working && busy && !runActive);
	$effect(() => {
		if (!elsewhere) return;
		const timer = setInterval(() => {
			void healer.refresh();
		}, 5000);
		return () => {
			clearInterval(timer);
		};
	});

	$effect(() => {
		if (!working) return;
		const timer = setInterval(() => {
			void healing.refresh();
		}, 2000);
		return () => {
			clearInterval(timer);
			// It has just finished: the button elsewhere may start again.
			void healer.refresh();
		};
	});

	async function start() {
		error = null;
		try {
			await startHealer({ id: runId, testId });
		} catch (e) {
			error = errorMessage(e);
		}
	}
	async function stop() {
		try {
			await stopHealer({ id: runId, testId });
		} catch (e) {
			error = errorMessage(e);
		}
	}
	async function discard() {
		try {
			await discardHealerRepair({ id: runId, testId });
			void healer.refresh();
		} catch (e) {
			error = errorMessage(e);
		}
	}
	async function ask() {
		error = null;
		try {
			await askForReview({ runId, testId });
			await healing.refresh();
		} catch (e) {
			error = errorMessage(e);
		}
	}
	async function runRepaired() {
		error = null;
		try {
			if (run) {
				await run();
				return;
			}
			const { id } = await runRepairedTest({ id: runId, testId });
			await goto(runHref(id));
		} catch (e) {
			error = errorMessage(e);
			void healer.refresh();
		}
	}

	const elapsed = $derived(
		heal ? Date.parse(heal.finishedAt ?? new Date().toISOString()) - Date.parse(heal.startedAt) : 0
	);
</script>

<!-- Off, the healer shows only what it did before it was turned off. -->
{#if healer.current?.on || heal}
	<div class="healer">
		{#if !heal}
			<div class="row">
				<ui5-button
					design="Transparent"
					icon="stethoscope"
					onclick={start}
					disabled={!!startProblem || busy || undefined}
					title={startProblem ?? (busy ? t().healer.busy : t().healer.what)}
				>
					{t().healer.diagnose}
				</ui5-button>
				{#if startProblem}
					<span class="muted">{startProblem}</span>
				{/if}
			</div>
		{/if}

		{#if error}
			<ui5-message-strip design="Negative" onclose={() => (error = null)}>
				{error}
			</ui5-message-strip>
		{/if}

		{#if heal}
			<div class="head">
				<ui5-title level="H6">{t().healer.title}</ui5-title>
				{#if working}
					<ui5-busy-indicator active size="S"></ui5-busy-indicator>
					<span class="muted">{t().ai.working(duration(elapsed, lang()))}</span>
					<span class="spacer"></span>
					<ui5-button design="Transparent" icon="stop" onclick={stop}>
						{t().healer.stop}
					</ui5-button>
				{:else}
					<span class="muted">
						{t().ai.after(t().ai.status[heal.status], duration(elapsed, lang()), heal.costUsd)}
					</span>
				{/if}
			</div>

			{#if heal.error}
				<ui5-message-strip design="Negative" hide-close-button>{heal.error}</ui5-message-strip>
			{/if}

			{#if heal.report}
				<div class="report"><Markdown html={heal.reportHtml} text={heal.report} /></div>
			{/if}

			{#if heal.changes.length}
				{#if heal.discarded}
					<ui5-message-strip design="Information" hide-close-button>
						{heal.discardKept?.length
							? t().healer.discardedExcept(heal.discardKept.join(', '))
							: t().healer.discarded}
					</ui5-message-strip>
				{:else if !working && unread.length}
					<ui5-message-strip design="Critical" hide-close-button>
						{view.technical ? t().healer.unreadTechnical : t().healer.unreadPlain}
					</ui5-message-strip>
					{#if heal.asked}
						<ui5-message-strip design="Information" hide-close-button data-review-asked>
							{askedText(heal.asked, lang())}
							{#if !view.technical}{t().healer.codeReaderOpens}{/if}
						</ui5-message-strip>
					{/if}
				{:else if !working}
					<ui5-message-strip design="Critical" hide-close-button>
						{#if view.technical}
							{t().healer.signed(heal.reviewedBy)}
							{t().healer.notCommitted(heal.changes.length)}
						{:else}
							{t().healer.notFinal(heal.reviewedBy)}
						{/if}
					</ui5-message-strip>
				{/if}
				{#if heal.changedSteps?.length || heal.stepChanges?.length}
					<div class="step-changes" data-step-changes>
						<span>{t().healer.stepChanges}</span>
						<ul>
							{#if heal.changedSteps?.length}
								{#each heal.changedSteps as change, n (n)}<li>
										{stepChangeText(change, lang())}
									</li>{/each}
							{:else}
								<!-- A repair saved before the steps were kept as data: in English. -->
								{#each heal.stepChanges ?? [] as line, n (n)}<li>{line}</li>{/each}
							{/if}
						</ul>
					</div>
				{/if}
				{#if view.technical}
					{#each heal.changes as change (change.file)}
						<details open={!heal.discarded || undefined}>
							<summary class="mono">{change.file}</summary>
							<pre class="diff">{#each change.diff.split('\n') as line, n (n)}<span
										class={[line.startsWith('+') && 'add', line.startsWith('-') && 'del']}
										>{line}</span
									>{/each}</pre>
						</details>
					{/each}
				{/if}
				{#if !working && !heal.discarded}
					<div class="row">
						{#if unread.length && view.technical}
							<ui5-button design="Emphasized" icon="media-play" onclick={runRepaired}>
								{t().healer.runRepaired}
							</ui5-button>
						{/if}
						{#if unread.length && !heal.asked}
							<ui5-button
								design={view.technical ? 'Transparent' : 'Emphasized'}
								icon="paper-plane"
								onclick={ask}
							>
								{t().ai.askReview}
							</ui5-button>
						{/if}
						<ui5-button design="Transparent" icon="undo" onclick={discard}>
							{t().healer.discardRepair}
						</ui5-button>
					</div>
				{/if}
			{/if}

			{#if heal.activity.length}
				<details open={working || undefined}>
					<summary>{t().healer.did(heal.activity.length)}</summary>
					<ol class="activity">
						{#each heal.activity as line, n (n)}<li>{line}</li>{/each}
					</ol>
				</details>
			{/if}

			{#if !working}
				<div class="row">
					<ui5-button
						design="Transparent"
						icon="stethoscope"
						onclick={start}
						disabled={!!startProblem || busy || undefined}
						title={unread.length ? t().healer.readFirst : undefined}
					>
						{t().healer.again}
					</ui5-button>
				</div>
			{/if}
		{/if}
	</div>
{/if}

<style>
	.healer {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.row,
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.spacer {
		flex: 1;
	}
	.report {
		margin: 0;
		padding: 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
		font-size: var(--sapFontSize);
	}
	.diff {
		margin: 0;
		padding: 0.5rem;
		overflow-x: auto;
		font-size: 0.75rem;
		background: var(--sapList_HeaderBackground);
		border-radius: 0.5rem;
	}
	/* One line each; an empty line keeps its height. */
	.diff span {
		display: block;
		min-height: 1lh;
	}
	.diff .add {
		color: var(--sapPositiveTextColor, var(--sapPositiveColor));
	}
	.diff .del {
		color: var(--sapNegativeTextColor, var(--sapNegativeColor));
	}
	.activity {
		margin: 0;
		padding-left: 1.5rem;
		font-size: 0.8125rem;
	}
	.step-changes ul {
		margin: 0.25rem 0 0;
		padding-left: 1.5rem;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
	}
</style>
