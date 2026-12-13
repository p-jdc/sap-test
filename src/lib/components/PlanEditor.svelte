<script lang="ts">
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t } from '#lib/client/view.svelte.js';
	import { getPlan, savePlan } from '#lib/remote/planner.remote.js';

	/**
	 * A plan of sap-tests/specs to read, and to correct right here: "Correct the plan" turns it
	 * into a text field, and saving replaces the file. A plan that changed since it was opened is
	 * not overwritten. `name` is the file name, e.g. cart.plan.md.
	 */
	let { name, open = true, mark }: { name: string; open?: boolean; mark?: string } = $props();

	const plan = $derived(getPlan(name));
	const current = $derived(plan.current ?? null);
	/** The text being corrected; null while the plan is only shown. */
	let draft = $state<string | null>(null);
	/** The hash of the plan the draft started from: what the save may replace. */
	let base = $state('');
	let saving = $state(false);
	let error = $state<string | null>(null);

	function edit() {
		if (!current) return;
		draft = current.text;
		base = current.hash;
		error = null;
	}
	async function save() {
		if (draft === null) return;
		saving = true;
		error = null;
		try {
			await savePlan({ name, text: draft, hash: base });
			draft = null;
		} catch (e) {
			error = errorMessage(e);
		} finally {
			saving = false;
		}
	}
</script>

{#if current}
	<details {open} data-plan-to-read={mark}>
		<summary class="mono">sap-tests/specs/{name}</summary>
		{#if draft === null}
			{#if current.html !== null}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- rendered on the server with raw HTML off and addresses checked (server/markdown.ts) -->
				<div class="plan markdown">{@html current.html}</div>
			{:else}
				<pre class="plan">{current.text}</pre>
			{/if}
			<div class="row">
				<ui5-button design="Transparent" icon="edit" onclick={edit}>
					{t().planEditor.correct}
				</ui5-button>
			</div>
		{:else}
			<ui5-textarea
				class="plan-field"
				value={draft}
				rows={20}
				maxlength={200000}
				accessible-name={t().planEditor.named(name)}
				oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
					(draft = e.currentTarget.value)}
			></ui5-textarea>
			<div class="row">
				<ui5-button design="Emphasized" disabled={saving || undefined} onclick={save}>
					{t().planEditor.save}
				</ui5-button>
				<ui5-button
					design="Transparent"
					disabled={saving || undefined}
					onclick={() => (draft = null)}
				>
					{t().common.cancel}
				</ui5-button>
			</div>
		{/if}
		{#if error}
			<ui5-message-strip design="Negative" onclose={() => (error = null)}>
				{error}
			</ui5-message-strip>
		{/if}
	</details>
{/if}

<style>
	details {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
	}
	.plan {
		margin: 0.5rem 0;
		padding: 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
		font-size: 0.8125rem;
		max-height: 40rem;
		overflow: auto;
	}
	pre.plan {
		white-space: pre-wrap;
		font-family: var(--sapContent_MonospaceFontFamily, monospace);
	}
	/* The rendered plan is {@html}: Svelte does not scope its elements, hence :global. */
	.markdown {
		font-family: var(--sapFontFamily);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}
	.markdown :global(:is(h1, h2, h3, h4)) {
		font-family: var(--sapFontHeaderFamily);
		margin: 1rem 0 0.5rem;
		line-height: 1.25;
	}
	.markdown :global(h1) {
		font-size: var(--sapFontHeader3Size);
		margin-top: 0;
	}
	.markdown :global(h2) {
		font-size: var(--sapFontHeader4Size);
	}
	.markdown :global(:is(h3, h4)) {
		font-size: var(--sapFontHeader5Size);
	}
	.markdown :global(:is(p, ul, ol, table, pre, blockquote)) {
		margin: 0 0 0.75rem;
	}
	.markdown :global(:is(ul, ol)) {
		padding-left: 1.5rem;
	}
	.markdown :global(li + li) {
		margin-top: 0.25rem;
	}
	.markdown :global(code) {
		font-family: var(--sapContent_MonospaceFontFamily, monospace);
		font-size: 0.75rem;
		padding: 0.0625rem 0.25rem;
		border-radius: 0.25rem;
		background: var(--sapField_ReadOnly_Background);
	}
	.markdown :global(pre) {
		padding: 0.5rem 0.75rem;
		border-radius: 0.25rem;
		background: var(--sapField_ReadOnly_Background);
		white-space: pre-wrap;
	}
	.markdown :global(pre code) {
		padding: 0;
		background: none;
	}
	.markdown :global(table) {
		border-collapse: collapse;
	}
	.markdown :global(:is(th, td)) {
		border: 1px solid var(--sapList_BorderColor);
		padding: 0.25rem 0.5rem;
		text-align: left;
		vertical-align: top;
	}
	.markdown :global(blockquote) {
		padding-left: 0.75rem;
		border-left: 0.25rem solid var(--sapGroup_ContentBorderColor);
		color: var(--sapContent_LabelColor);
	}
	.markdown :global(a[href]) {
		color: var(--sapLinkColor);
	}
	.markdown :global(img) {
		max-width: 100%;
	}
	.plan-field {
		width: 100%;
		margin: 0.5rem 0;
		font-family: var(--sapContent_MonospaceFontFamily, monospace);
	}
</style>
