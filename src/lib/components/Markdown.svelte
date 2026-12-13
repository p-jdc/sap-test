<script lang="ts">
	/**
	 * Markdown the server rendered (server/markdown.ts: raw HTML off, link and image addresses
	 * checked), with the app's typography. Where the server could not render it (`html` null),
	 * the text is shown as it is.
	 */
	let { html, text }: { html: string | null; text: string } = $props();
</script>

{#if html !== null}
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- rendered on the server with raw HTML off and addresses checked (server/markdown.ts) -->
	<div class="markdown">{@html html}</div>
{:else}
	<p class="text">{text}</p>
{/if}

<style>
	.text {
		margin: 0;
		white-space: pre-wrap;
	}
	/* The HTML is put in with {@html}: Svelte does not scope its elements, hence :global. */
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
	/* The box around it has its own padding. */
	.markdown > :global(:last-child) {
		margin-bottom: 0;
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
</style>
