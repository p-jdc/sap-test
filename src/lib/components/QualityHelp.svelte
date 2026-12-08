<script lang="ts">
	import { QUALITY_INTRO, QUALITY_LEVELS, QUALITY_NONE } from '#lib/shared/quality.js';

	/**
	 * A small help button that says what the quality check is and what each of its levels asks of
	 * the person looking at it.
	 */
	const uid = $props.id();
	let open = $state(false);
</script>

<ui5-button
	id="{uid}-opener"
	design="Transparent"
	icon="sys-help"
	tooltip="What the quality check means"
	accessible-name="What the quality check means"
	onclick={(e: Event) => {
		e.stopPropagation();
		open = !open;
	}}
></ui5-button>
<ui5-popover
	opener="{uid}-opener"
	{open}
	header-text="Quality check"
	placement="Bottom"
	onclose={() => (open = false)}
>
	<div class="help">
		<p>{QUALITY_INTRO}</p>
		<dl>
			{#each QUALITY_LEVELS as l (l.level)}
				<dt><ui5-tag design={l.design}>{l.label}</ui5-tag></dt>
				<dd>{l.what}</dd>
			{/each}
			<dt><ui5-tag design="Positive">No issues</ui5-tag></dt>
			<dd>{QUALITY_NONE}</dd>
		</dl>
	</div>
</ui5-popover>

<style>
	.help {
		max-width: 26rem;
	}
	.help p {
		margin: 0 0 0.75rem;
	}
	dl {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.5rem 0.75rem;
		margin: 0;
	}
	dd {
		margin: 0;
	}
</style>
