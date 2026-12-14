<script lang="ts">
	// Asks before a run on a protected target (systems.json, `targets`): the question comes from
	// runTarget (run-target.svelte.ts), which waits for the answer. Closing it any other way declines.
	import { confirming } from '#lib/client/run-target.svelte.js';
	import { t } from '#lib/client/view.svelte.js';

	const asked = $derived(confirming.asked);
</script>

<ui5-dialog
	open={asked !== null || undefined}
	header-text={t().runTarget.confirmTitle}
	state="Critical"
	onclose={() => confirming.asked?.answer(false)}
>
	{#if asked}
		<p>{t().runTarget.confirmText(asked.title)}</p>
	{/if}
	<div slot="footer" class="footer">
		<ui5-button design="Emphasized" onclick={() => confirming.asked?.answer(true)}>
			{t().runTarget.confirm}
		</ui5-button>
		<ui5-button design="Transparent" onclick={() => confirming.asked?.answer(false)}>
			{t().runTarget.cancel}
		</ui5-button>
	</div>
</ui5-dialog>

<style>
	p {
		max-width: 32rem;
		margin: 0;
	}
	.footer {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		width: 100%;
		padding: 0.25rem 0;
	}
</style>
