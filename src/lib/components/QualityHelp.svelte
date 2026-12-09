<script lang="ts">
	import { lang, t } from '#lib/client/view.svelte.js';
	import { qualityLevels } from '#lib/shared/quality.js';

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
	tooltip={t().quality.help}
	accessible-name={t().quality.help}
	onclick={(e: Event) => {
		e.stopPropagation();
		open = !open;
	}}
></ui5-button>
<ui5-popover
	opener="{uid}-opener"
	{open}
	header-text={t().quality.title}
	placement="Bottom"
	onclose={() => (open = false)}
>
	<div class="help">
		<p>{t().quality.intro}</p>
		<dl>
			{#each qualityLevels(lang()) as l (l.level)}
				<dt><ui5-tag design={l.design}>{l.label}</ui5-tag></dt>
				<dd>{l.what}</dd>
			{/each}
			<dt><ui5-tag design="Positive">{t().quality.noIssues}</ui5-tag></dt>
			<dd>{t().quality.none}</dd>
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
