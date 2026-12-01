<script lang="ts">
	import { errorMessage } from '#lib/client/run-actions.js';
	import { view } from '#lib/client/view.svelte.js';
	import { getAiSwitches, switchAi } from '#lib/remote/ai.remote.js';
	import type { AiSwitch } from '#lib/shared/types.js';

	let { admin }: { admin: boolean } = $props();

	const switches = getAiSwitches();

	const ASSISTANTS: { name: AiSwitch; title: string; what: string }[] = [
		{
			name: 'planner',
			title: 'Planner',
			what: 'Under "Record a test": clicks through an application on its own, with a test user\'s rights, and writes a test plan.'
		},
		{
			name: 'generator',
			title: 'Generator',
			what: 'Under "Record a test": walks through a plan in the application and writes its tests, which a person reads before they run.'
		},
		{
			name: 'healer',
			title: 'Healer',
			what: 'On a failed test of a run: looks for the cause and proposes a repair of the test, which a person reads before it runs.'
		}
	];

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
		title-text="AI assistants"
		subtitle-text="Off until an admin turns them on: they send what the SAP screens show to the AI provider. Turning one off stops what it is working on"
	></ui5-card-header>
	<div class="card-body assistants">
		{#if error}
			<ui5-message-strip design="Negative" onclose={() => (error = null)}>
				{error}
			</ui5-message-strip>
		{/if}
		{#if switches.current}
			{#each ASSISTANTS as assistant (assistant.name)}
				{@const state = switches.current[assistant.name]}
				<div class="assistant" data-assistant={assistant.name}>
					<ui5-switch
						accessible-name={assistant.title}
						checked={state.on || undefined}
						disabled={!admin || state.fixed || busy !== null || undefined}
						onchange={(e: Event) => turn(assistant.name, (e.target as HTMLInputElement).checked)}
					></ui5-switch>
					<div>
						<strong>{assistant.title}</strong>
						<p>{assistant.what}</p>
						{#if state.fixed}
							<p class="muted">
								{#if view.technical}
									Fixed {state.on ? 'on' : 'off'} by <span class="mono">{state.setting}</span>, set
									where the app is started.
								{:else}
									Set by the person who installed this app; it cannot be changed here.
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
