<script lang="ts">
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t, view } from '#lib/client/view.svelte.js';
	import Sentence from '#lib/components/Sentence.svelte';
	import { getAiSwitches, switchAi } from '#lib/remote/ai.remote.js';
	import type { AiSwitch } from '#lib/shared/types.js';

	let { admin }: { admin: boolean } = $props();

	const switches = getAiSwitches();

	const ASSISTANTS: AiSwitch[] = ['planner', 'generator', 'healer'];

	let busy = $state<AiSwitch | null>(null);
	let error = $state<string | null>(null);

	async function turn(name: AiSwitch, on: boolean) {
		busy = name;
		error = null;
		try {
			await switchAi({ name, on });
		} catch (e) {
			error = errorMessage(e);
			// The switch shows what is saved, not what was clicked.
			await switches.refresh();
		} finally {
			busy = null;
		}
	}
</script>

<ui5-card>
	<ui5-card-header
		slot="header"
		title-text={t().aiAssistants.title}
		subtitle-text={t().aiAssistants.subtitle}
	></ui5-card-header>
	<div class="card-body assistants">
		{#if error}
			<ui5-message-strip design="Negative" onclose={() => (error = null)}>
				{error}
			</ui5-message-strip>
		{/if}
		{#if switches.current}
			{#each ASSISTANTS as name (name)}
				{@const state = switches.current[name]}
				{@const assistant = t().aiAssistants.assistant[name]}
				<div class="assistant" data-assistant={name}>
					<ui5-switch
						accessible-name={assistant.title}
						checked={state.on || undefined}
						disabled={!admin || state.fixed || busy !== null || undefined}
						onchange={(e: Event) => turn(name, (e.target as HTMLInputElement).checked)}
					></ui5-switch>
					<div>
						<strong>{assistant.title}</strong>
						<p>{assistant.what}</p>
						{#if state.fixed}
							<p class="muted">
								{#if view.technical}
									<Sentence text={t().aiAssistants.fixedTechnical(state.on, state.setting)} />
								{:else}
									{t().aiAssistants.fixedPlain}
								{/if}
							</p>
						{/if}
					</div>
				</div>
			{/each}
		{:else}
			<ui5-busy-indicator active size="S"></ui5-busy-indicator>
		{/if}
	</div>
</ui5-card>

<style>
	.assistant {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
	}
	.assistant p {
		margin: 0.125rem 0 0;
	}
</style>
