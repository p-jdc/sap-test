<script lang="ts">
	import { flowHref, recorderHref } from '#lib/client/links.js';
	import { view } from '#lib/client/view.svelte.js';
	import { planName, specFile } from '#lib/shared/imported.js';
	import { getSpecs } from '#lib/remote/specs.remote.js';

	/**
	 * What a person can do with a test that was just imported: look at its steps, and have them
	 * filled in. `spec` and `plan` are the files the import names, relative to sap-tests.
	 */
	let { spec, plan, write = false }: { spec: string; plan: string; write?: boolean } = $props();

	const specs = getSpecs();
	const key = $derived(specs.current?.find((f) => f.file === specFile(spec))?.tests[0]?.key);
</script>

<div class="next">
	{#if key}<a href={flowHref(key)}>View its steps</a>{/if}
	{#if write}
		<a href={recorderHref('write', planName(plan))}>Let the AI write the steps from this plan</a>
		<a href={recorderHref()}>Record the steps yourself</a>
	{/if}
</div>
{#if view.technical}
	<div class="muted mono">sap-tests/{spec}</div>
	<div class="muted mono">sap-tests/{plan}</div>
{/if}

<style>
	.next {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
	}
</style>
