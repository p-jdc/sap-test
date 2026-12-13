<script lang="ts">
	import { goto } from '$app/navigation';
	import { runHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import {
		discardGeneratedTests,
		getPlanning,
		keepGeneratedTests,
		runGeneratedTests
	} from '#lib/remote/planner.remote.js';
	import { askForReview } from '#lib/remote/review.remote.js';
	import { askedText } from '#lib/shared/review-text.js';
	import { describeStep } from '#lib/shared/step-text.js';
	import type { GeneratorRuns } from '#lib/shared/types.js';

	/** The tests a person read, each with the hash of the code the page showed them. */
	type Read = Record<string, string>;

	/**
	 * The tests a generator session wrote, for a person to read: each test's steps as sentences,
	 * with "Technical details" its code, and what they do with them: run, keep, ask someone who
	 * reads code, or discard. `id` is the session. `run` starts the run of the tests that were read
	 * and gives its id (the session's own command unless a workflow passes its own); `onsettled`
	 * is told once the tests were kept or discarded.
	 */
	let {
		id,
		run = (read: Read) => runGeneratedTests({ id, read }),
		onsettled
	}: {
		id: string;
		run?: (read: Read) => Promise<{ id: string }>;
		onsettled?: () => unknown;
	} = $props();

	const planning = $derived(getPlanning(id));
	const session = $derived(planning.current?.state);
	let error = $state<string | null>(null);

	// The tests a generator session wrote, and what a person does with them after reading.
	const tests = $derived(planning.current?.tests ?? []);
	const unread = $derived(tests.filter((one) => one.unread && one.code !== null));
	let reviewing = $state(false);
	let notice = $state<string | null>(null);

	async function review(action: 'run' | 'keep' | 'discard') {
		if (!session) return;
		reviewing = true;
		error = null;
		notice = null;
		try {
			// What counts as read is the code this page shows, by its hash.
			const read = Object.fromEntries(
				tests.flatMap((one) => (one.hash ? [[one.file, one.hash]] : []))
			);
			if (action === 'run') {
				const started = await run(read);
				await goto(runHref(started.id));
				return;
			}
			if (action === 'keep') await keepGeneratedTests({ id: session.id, read });
			else {
				const { kept } = await discardGeneratedTests(session.id);
				if (kept.length > 0) notice = t().planner.kept(kept.join(', '));
			}
			await onsettled?.();
		} catch (e) {
			error = errorMessage(e);
			// The tests as they are now, to read again.
			await planning.refresh();
		} finally {
			reviewing = false;
		}
	}
	/** Whether a test that passed failed with its last expected value changed (can-fail.ts). */
	function canFailText(ran: GeneratorRuns) {
		if (ran.canFail === undefined) return '';
		return ran.canFail ? t().planner.canFail : t().planner.checksNothing(ran.canFailLine);
	}
	/** What the generator's own runs of a test showed, beside its file name. */
	function ranText(ran: GeneratorRuns | undefined) {
		if (ran === undefined) return '';
		if (ran.changed) return t().planner.rewritten;
		return t().planner.ran(ran.last, ran.runs) + canFailText(ran);
	}
	/** Who asked for a review of the tests while they are unread. */
	const asked = $derived(planning.current?.asked ?? null);
	async function ask() {
		if (!session) return;
		reviewing = true;
		error = null;
		try {
			await askForReview({ runId: session.id, testId: 'generated' });
			await planning.refresh();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			reviewing = false;
		}
	}
</script>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if notice}
	<ui5-message-strip design="Information" onclose={() => (notice = null)}>
		{notice}
	</ui5-message-strip>
{/if}
{#if session && tests.length > 0}
	{#if unread.length > 0}
		<ui5-message-strip design="Critical" hide-close-button>
			{view.technical
				? t().planner.unreadTechnical(unread.length)
				: t().planner.unreadPlain(unread.length)}
		</ui5-message-strip>
		{#if asked}
			<ui5-message-strip design="Information" hide-close-button data-review-asked>
				{askedText(asked, lang())}
				{#if !view.technical}{t().planner.codeReaderOpens}{/if}
			</ui5-message-strip>
		{/if}
		<div class="row">
			{#if view.technical}
				<ui5-button
					design="Emphasized"
					disabled={reviewing || undefined}
					onclick={() => review('run')}
				>
					{t().planner.readRun(unread.length)}
				</ui5-button>
				<ui5-button disabled={reviewing || undefined} onclick={() => review('keep')}>
					{t().planner.readKeep(unread.length)}
				</ui5-button>
			{/if}
			{#if !asked}
				<ui5-button
					design={view.technical ? 'Default' : 'Emphasized'}
					icon="paper-plane"
					disabled={reviewing || undefined}
					onclick={ask}
				>
					{t().ai.askReview}
				</ui5-button>
			{/if}
			<ui5-button
				design="Negative"
				disabled={reviewing || undefined}
				onclick={() => review('discard')}
			>
				{t().ai.discard}
			</ui5-button>
		</div>
	{:else if session.review}
		<ui5-message-strip design="Information" hide-close-button>
			{t().planner.reviewed(session.review, session.reviewedBy)}
		</ui5-message-strip>
	{/if}
	{#each tests as test (test.file)}
		<details open={test.unread || undefined} data-test={test.file}>
			<summary class={[view.technical && 'mono']}>
				{view.technical
					? test.file
					: (test.steps?.map((one) => one.title).join(', ') ??
						test.file.split('/').pop())}{test.code === null
					? t().planner.removed
					: test.unread
						? t().planner.notRead
						: ''}{view.technical ? ranText(test.ran) : ''}
			</summary>
			{#each test.steps ?? [] as described, n (n)}
				<div class="steps" data-steps>
					{#if (test.steps?.length ?? 0) > 1}<strong>{described.title}</strong>{/if}
					<ol>
						{#each described.steps as step, m (m)}<li>{describeStep(step, lang())}</li>{/each}
					</ol>
				</div>
			{/each}
			{#if test.code !== null && view.technical}<pre class="plan">{test.code}</pre>{/if}
		</details>
	{/each}
{/if}

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.plan {
		white-space: pre-wrap;
		margin: 0;
		padding: 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
		font-family: var(--sapContent_MonospaceFontFamily, monospace);
		font-size: 0.8125rem;
		max-height: 40rem;
		overflow: auto;
	}
	.steps {
		margin: 0.5rem 0;
	}
	.steps ol {
		margin: 0.25rem 0 0;
		padding-left: 1.5rem;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
	}
</style>
