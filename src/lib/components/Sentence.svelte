<script lang="ts">
	import type { Snippet } from 'svelte';
	import { segments } from '#lib/shared/i18n/catalogue.js';

	/**
	 * A sentence from the catalogue with links or emphasis in it: `{settings}` in the text is where
	 * the snippet `parts.settings` goes. The sentence stays whole, so each language orders it its way.
	 */
	let { text, parts }: { text: string; parts: Record<string, Snippet> } = $props();
</script>

{#each segments(text) as piece, i (i)}{#if 'slot' in piece}{@render parts[
			piece.slot
		]?.()}{:else}{piece.text}{/if}{/each}
