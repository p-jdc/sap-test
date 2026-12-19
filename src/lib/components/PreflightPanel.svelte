<script lang="ts">
	// The environment preflight on the home page (#148): whether each system is ready for the tests
	// on the landscape chosen in the top bar, and what is missing, in the page's language.
	import StatusTag from '#lib/components/StatusTag.svelte';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { chosenLandscape } from '#lib/client/run-target.svelte.js';
	import { lang, t } from '#lib/client/view.svelte.js';
	import { getPreflight, runPreflight } from '#lib/remote/preflight.remote.js';
	import { getLandscapes } from '#lib/remote/runs.remote.js';
	import { kindLabel, when } from '#lib/shared/format.js';
	import type { SignInSystemInfo } from '#lib/shared/types.js';
	import {
		API_GROUP,
		type PreflightCheck
	} from '../../../sap-tests/sap-plugin/preflight-problems.ts';

	let { systems }: { systems: SignInSystemInfo[] } = $props();

	const landscapes = getLandscapes();
	const target = $derived(chosenLandscape(landscapes.current ?? [])?.id);
	const last = $derived(getPreflight(target));

	let checking = $state(false);
	let error = $state<string | null>(null);

	const result = $derived(last.current);
	const report = $derived(result && 'report' in result ? result.report : undefined);
	const problems = $derived(
		(report?.groups ?? []).reduce((n, g) => n + g.checks.filter((c) => c.problem).length, 0)
	);

	const groupTitle = (id: string) =>
		id === API_GROUP
			? kindLabel('api', undefined, lang())
			: (systems.find((s) => s.id === id)?.title ?? id);

	function what(check: PreflightCheck): string {
		const say = t().home.checkWhat;
		switch (check.kind) {
			case 'service':
				return say.service(check.name);
			case 'user':
				return say.user(check.name);
			case 'testData':
				return say.testData(check.name);
			case 'order':
				return say.order;
		}
	}

	async function checkNow() {
		checking = true;
		error = null;
		try {
			await runPreflight(target);
		} catch (e) {
			error = errorMessage(e);
		} finally {
			checking = false;
		}
	}
</script>

<div class="preflight">
	<div class="check">
		<ui5-button
			icon="stethoscope"
			onclick={checkNow}
			disabled={checking || undefined}
			tooltip={t().home.checkHint}
		>
			{checking ? t().home.checking : t().home.checkSystems}
		</ui5-button>
		{#if report}
			<StatusTag
				status={problems ? 'failed' : 'passed'}
				label={problems ? t().home.checkProblems(problems) : t().home.checkReady}
			/>
		{/if}
	</div>
	{#if error}
		<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
	{/if}
	{#if result && 'failed' in result}
		<ui5-message-strip design="Critical" hide-close-button>
			{t().home.checkFailed[result.failed]}
		</ui5-message-strip>
	{:else if report}
		<span class="muted">{t().home.checkedAt(when(report.checkedAt, lang()))}</span>
		{#if report.groups.length === 0}
			<span class="muted">{t().home.checkNothing}</span>
		{/if}
		{#each report.groups.filter((g) => g.checks.some((c) => c.problem)) as group (group.id)}
			<div class="group">
				<strong>{groupTitle(group.id)}</strong>
				<ul>
					{#each group.checks.filter((c) => c.problem) as item (`${item.kind}:${item.name}`)}
						<li>
							{what(item)}: {item.problem ? t().preflight[item.problem] : ''}
							{#if item.status}{t().home.checkStatus(item.status)}{/if}
						</li>
					{/each}
				</ul>
			</div>
		{/each}
	{/if}
</div>

<style>
	.preflight {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--sapList_BorderColor);
	}
	.check {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.group ul {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
	}
</style>
