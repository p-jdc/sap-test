<script lang="ts">
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import Sentence from '#lib/components/Sentence.svelte';
	import { locale } from '#lib/shared/i18n/lang.js';
	import { checkAiConnection, getAiStatus } from '#lib/remote/ai.remote.js';
	import { aiReady } from '#lib/shared/ai.js';
	import type { AiCheck } from '#lib/shared/types.js';

	let { admin }: { admin: boolean } = $props();

	const status = getAiStatus();
	const ready = $derived(status.current !== undefined && aiReady(status.current));

	let checking = $state(false);
	let result = $state<AiCheck | null>(null);

	async function check() {
		checking = true;
		result = null;
		try {
			result = await checkAiConnection();
		} catch (e) {
			result = { ok: false, error: errorMessage(e) };
		} finally {
			checking = false;
		}
	}

	// English as before, whatever the browser's own locale; other languages with their decimal sign.
	const seconds = (ms: number) =>
		t().format.seconds(
			lang() === 'en'
				? (ms / 1000).toFixed(1)
				: (ms / 1000).toLocaleString(locale(lang()), {
						minimumFractionDigits: 1,
						maximumFractionDigits: 1
					})
		);
</script>

<ui5-card>
	<ui5-card-header
		slot="header"
		title-text={t().aiProvider.title}
		subtitle-text={status.current?.where ?? t().aiProvider.off}
	></ui5-card-header>
	<div class="card-body ai">
		{#if status.current}
			{@const current = status.current}
			{#if current.problem}
				<ui5-message-strip design="Negative" hide-close-button>{current.problem}</ui5-message-strip>
			{/if}
			{#if current.provider === 'off'}
				<p>
					{#if view.technical}
						<Sentence text={t().aiProvider.offTechnical} />
					{:else}
						{t().aiProvider.offPlain}
					{/if}
				</p>
			{:else}
				<p>{t().aiProvider.model} <span class="mono">{current.model}</span></p>
				{#if current.provider === 'anthropic'}
					<ui5-message-strip design="Information" hide-close-button>
						{t().aiProvider.anthropic}
					</ui5-message-strip>
				{/if}
				{#if current.missing.length > 0}
					<ui5-message-strip design="Critical" hide-close-button>
						{t().aiProvider.missing} <span class="mono">{current.missing.join(', ')}</span>
					</ui5-message-strip>
				{/if}
				{#if admin}
					<div class="row">
						<ui5-button design="Default" disabled={!ready || checking || undefined} onclick={check}>
							{t().aiProvider.check}
						</ui5-button>
						<span class="muted">{t().aiProvider.checkHint}</span>
					</div>
				{/if}
				{#if result?.ok}
					<ui5-message-strip design="Positive" hide-close-button>
						{t().aiProvider.answered({
							model: result.model,
							reply: result.reply,
							seconds: seconds(result.ms),
							tokens: view.technical
								? { in: result.inputTokens ?? '?', out: result.outputTokens ?? '?' }
								: undefined
						})}
					</ui5-message-strip>
				{:else if result}
					<ui5-message-strip design="Negative" hide-close-button>
						{t().aiProvider.noAnswer(result.error)}
					</ui5-message-strip>
				{/if}
			{/if}
		{:else}
			<ui5-busy-indicator active size="S"></ui5-busy-indicator>
		{/if}
	</div>
</ui5-card>

<style>
	.ai p {
		margin: 0;
	}
	.ai .row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
</style>
