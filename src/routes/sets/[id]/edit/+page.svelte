<script lang="ts">
	import { page } from '$app/state';
	import TestSetEditor from '#lib/components/TestSetEditor.svelte';
	import { setsHref } from '#lib/client/links.js';
	import { t } from '#lib/client/view.svelte.js';
	import { getTestSet } from '#lib/remote/test-sets.remote.js';

	const id = $derived(page.params.id ?? '');
	const found = $derived(getTestSet(id));
</script>

{#if found.current === undefined && !found.error}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if !found.current}
	<ui5-message-strip design="Negative" hide-close-button>
		{t().sets.gone} <a href={setsHref()}>{t().sets.all}</a>
	</ui5-message-strip>
{:else}
	{@const set = found.current.set}
	<div class="page-head">
		<ui5-title level="H2">{t().sets.editor.editTitle(set.name)}</ui5-title>
	</div>
	<!-- A new form for another set: the editor takes its set once. -->
	{#key set.id}
		<TestSetEditor initial={set} />
	{/key}
{/if}
