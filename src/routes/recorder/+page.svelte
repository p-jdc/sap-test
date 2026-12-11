<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import PlannerPanel from '#lib/components/PlannerPanel.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { flowHref, recorderHref, settingsHref, testsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t, view } from '#lib/client/view.svelte.js';
	import { specName } from '#lib/shared/format.js';
	import { nextName } from '#lib/shared/recording.js';
	import { getEnvStatus, getSpecs } from '#lib/remote/specs.remote.js';
	import { getRecorder, startRecorder, stopRecorder } from '#lib/remote/recorder.remote.js';

	/**
	 * Three ways to a new test: record it yourself, have the AI planner write a plan first, or have
	 * the AI generator write tests from a plan.
	 */
	const way = $derived.by(() => {
		const chosen = page.url.searchParams.get('way');
		return chosen === 'plan' || chosen === 'write' ? chosen : 'record';
	});
	function onWay(e: CustomEvent<{ selectedItems: HTMLElement[] }>) {
		const chosen = e.detail.selectedItems[0]?.dataset.value;
		void goto(recorderHref(chosen === 'plan' || chosen === 'write' ? chosen : null), {
			replaceState: true
		});
	}

	const rec = getRecorder();
	const env = getEnvStatus();

	// Every folder a system records into (sap-tests/systems.json), the systems needed to get started
	// first.
	const targets = $derived(
		(env.current?.systems ?? [])
			.toSorted((a, b) => Number(!!a.optional) - Number(!!b.optional))
			.flatMap((system) =>
				system.record.map((target) => {
					const kind = target.recorder === 'web' ? '' : ` · ${t().recorder.kinds[target.recorder]}`;
					// Two folders with the same recorder are told apart by the folder.
					const shared =
						system.record.filter((other) => other.recorder === target.recorder).length > 1;
					return {
						system,
						target,
						label: `${system.title}${kind}${shared ? ` (tests/${target.folder})` : ''}`,
						shared
					};
				})
			)
	);
	let chosen = $state<string | null>(null);
	const current = $derived(targets.find((option) => option.target.folder === chosen) ?? targets[0]);

	let name = $state('');
	let url = $state('');
	let noLogin = $state(false);
	let error = $state<string | null>(null);

	const recording = $derived(rec.current?.status === 'recording');
	// The new test, once the list of tests has it: "Your test is saved" then opens its steps.
	const specs = getSpecs();
	const saved = $derived(rec.current?.status === 'saved' ? rec.current.file : undefined);
	$effect(() => {
		if (saved) void specs.refresh();
	});
	const savedKey = $derived(
		saved ? specs.current?.find((f) => f.file === saved)?.tests[0]?.key : undefined
	);
	$effect(() => {
		if (!recording) return;
		const timer = setInterval(() => void rec.refresh(), 1000);
		return () => clearInterval(timer);
	});

	const has = (n: string) => env.current?.vars.find((v) => v.name === n)?.set ?? false;
	// Only the UI5 recorder can skip the login; it then needs nothing but a page to open.
	const canSkipLogin = $derived(!!current?.target.noLoginFolder);
	const withoutLogin = $derived(canSkipLogin && noLogin);
	// The recorder signs in itself, with the system's stored credentials.
	const signsIn = $derived(!!current && current.target.recorder !== 'web' && !withoutLogin);
	const ready = $derived(
		!!current &&
			(signsIn
				? has(current.system.env.url) &&
					has(current.system.env.user) &&
					has(current.system.env.password)
				: has(current.system.env.url) || !!url.trim())
	);

	/** The name of the last recording: what was typed, else the saved file's. */
	const lastName = $derived(name.trim() || (saved ? specName(saved) : ''));
	// The folder of the recording that was saved, and the next name no test file in it has.
	const savedFolder = $derived(saved?.slice(0, saved.lastIndexOf('/')));
	const againName = $derived(
		nextName(
			lastName,
			(slug) => specs.current?.some((f) => f.file === `${savedFolder}/${slug}.spec.ts`) ?? false
		)
	);
	/** Records once more under the next free name; a saved test is never overwritten. */
	async function again() {
		const folder = savedFolder;
		name = againName;
		const same = targets.find(
			(option) => option.target.folder === folder || option.target.noLoginFolder === folder
		);
		if (same) {
			chosen = same.target.folder;
			noLogin = same.target.noLoginFolder === folder;
		}
		await start();
	}

	async function start() {
		if (!current) return;
		error = null;
		try {
			await startRecorder({
				folder: current.target.folder,
				name,
				url: url.trim(),
				noLogin: withoutLogin
			});
		} catch (e) {
			error = errorMessage(e);
		}
	}

	/** Stopping is refused for a recording someone else started. */
	async function stop() {
		error = null;
		try {
			await stopRecorder();
		} catch (e) {
			error = errorMessage(e);
		}
	}
</script>

{#snippet settings()}<a href={settingsHref()}>{t().recorder.settings}</a>{/snippet}
{#snippet stepsLink()}{#if savedKey}<a href={flowHref(savedKey)}>
			{t().recorder.stepsLink}
		</a>{/if}{/snippet}
{#snippet testsLink()}<a href={testsHref(saved ? { q: specName(saved) } : {})}>
		{t().recorder.testsLink}
	</a>{/snippet}

<div class="page-head">
	<ui5-title level="H2">{t().recorder.title(way)}</ui5-title>
	<ui5-segmented-button onselection-change={onWay} accessible-name={t().recorder.how}>
		<ui5-segmented-button-item data-value="record" selected={way === 'record' || undefined}>
			{t().recorder.wayRecord}
		</ui5-segmented-button-item>
		<ui5-segmented-button-item data-value="plan" selected={way === 'plan' || undefined}>
			{t().recorder.wayPlan}
		</ui5-segmented-button-item>
		<ui5-segmented-button-item data-value="write" selected={way === 'write' || undefined}>
			{t().recorder.wayWrite}
		</ui5-segmented-button-item>
	</ui5-segmented-button>
</div>

{#if way !== 'record'}
	{#key way}
		<PlannerPanel
			kind={way}
			plan={page.url.searchParams.get('plan')}
			session={page.url.searchParams.get('session')}
		/>
	{/key}
{:else}
	<ui5-message-strip design="Information" hide-close-button>
		{#if view.technical}
			<Sentence text={t().recorder.technical} parts={{ settings }} />
		{:else}
			{t().recorder.intro}
			<ol class="how">
				{#each t().recorder.steps as step, n (n)}<li>{step}</li>{/each}
			</ol>
		{/if}
	</ui5-message-strip>
	{#if !recording}
		<ui5-message-strip design="Critical" hide-close-button class="check-first">
			<strong>{t().recorder.checkFirstTitle}</strong>
			{t().recorder.checkFirst}
			{t().recorder.howToCheck[current?.target.recorder ?? 'ui5']}
		</ui5-message-strip>
	{/if}

	<ui5-card class="form-card">
		<div class="form">
			<ui5-label for="target" show-colon>{t().recorder.system}</ui5-label>
			<ui5-select
				id="target"
				onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
					(chosen = e.detail.selectedOption.dataset.value ?? null)}
			>
				{#each targets as option (option.target.folder)}
					<ui5-option
						data-value={option.target.folder}
						selected={option.target.folder === current?.target.folder || undefined}
					>
						{option.label}{view.technical && !option.shared
							? ` (tests/${option.target.folder})`
							: ''}
					</ui5-option>
				{/each}
			</ui5-select>

			<ui5-label for="name" required show-colon>{t().recorder.name}</ui5-label>
			<ui5-input
				id="name"
				value={name}
				placeholder={t().recorder.namePlaceholder}
				oninput={(e: Event) => (name = (e.target as HTMLInputElement).value)}
			></ui5-input>

			{#if canSkipLogin}
				<ui5-label for="nologin" show-colon>{t().recorder.withoutLogin}</ui5-label>
				<div class="row">
					<ui5-switch
						id="nologin"
						checked={noLogin || undefined}
						onchange={(e: Event) => (noLogin = (e.target as HTMLInputElement).checked)}
					></ui5-switch>
					<span class="muted">{t().recorder.withoutLoginHint}</span>
				</div>
			{/if}

			<ui5-label for="url" show-colon>{t().recorder.startPage}</ui5-label>
			<ui5-input
				id="url"
				value={url}
				placeholder={withoutLogin
					? t().recorder.pageToRecord
					: view.technical
						? t().recorder.defaultsTo(current?.system.env.url, signsIn)
						: t().recorder.usualStart}
				oninput={(e: Event) => (url = (e.target as HTMLInputElement).value)}
			></ui5-input>

			<span></span>
			<div class="row">
				{#if recording}
					<ui5-button icon="stop" design="Negative" onclick={stop}>
						{t().recorder.stop}
					</ui5-button>
				{:else}
					<ui5-button
						icon="record"
						design="Emphasized"
						onclick={start}
						disabled={!name.trim() || !ready || undefined}
					>
						{t().recorder.start}
					</ui5-button>
				{/if}
				{#if !ready && env.current}
					<span class="muted">
						{#if withoutLogin}
							{t().recorder.enterStartPage}
						{:else}
							{t().recorder.notSetUp}
							<SettingsLink />
						{/if}
					</span>
				{:else if !name.trim() && !recording}
					<span class="muted">{t().recorder.nameFirst}</span>
				{/if}
			</div>
		</div>
	</ui5-card>

	{#if error}
		<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
	{/if}

	{#if rec.current && rec.current.status !== 'idle'}
		{@const status = rec.current.status}
		{#if status === 'recording'}
			<ui5-message-strip design="Information" hide-close-button>
				{t().recorder.recording}
				{t().recorder.howToCheck[rec.current.recorder ?? 'ui5']}
			</ui5-message-strip>
		{:else if status === 'saved'}
			<ui5-message-strip design="Positive" hide-close-button>
				{t().recorder.saved}
				{#if savedKey}
					<Sentence text={t().recorder.openSteps} parts={{ steps: stepsLink }} />
				{:else}
					<Sentence text={t().recorder.findIt} parts={{ tests: testsLink }} />
				{/if}
				{#if view.technical}{t().recorder.cleanUp}{/if}
			</ui5-message-strip>
			{#if rec.current.checks === 0}
				<ui5-message-strip design="Critical" hide-close-button class="no-check">
					<strong>{t().recorder.noCheckTitle}</strong>
					{t().recorder.noCheck}
					{t().recorder.howToCheck[rec.current.recorder ?? 'ui5']}
					<div class="row again">
						<ui5-button icon="record" design="Emphasized" onclick={again}>
							{t().recorder.again}
						</ui5-button>
						<span class="muted">{t().recorder.againAs(againName)}</span>
					</div>
				</ui5-message-strip>
			{:else if rec.current.checks !== undefined}
				<span class="muted checks">
					{t().recorder.checks(rec.current.checks)}
				</span>
			{/if}
		{:else}
			<ui5-message-strip design="Negative" hide-close-button>
				{t().recorder.notSaved}
			</ui5-message-strip>
		{/if}
		{#if view.technical || status === 'error'}
			<ui5-panel
				header-text={t().recorder.log(view.technical ? rec.current.file : undefined)}
				collapsed={!view.technical || undefined}
			>
				<pre class="log">{rec.current.log.join('\n')}</pre>
			</ui5-panel>
		{/if}
	{/if}
{/if}

<style>
	.form-card {
		max-width: 44rem;
		margin-bottom: 1rem;
	}
	.form {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.75rem 1rem;
		align-items: center;
		padding: 1rem;
	}
	.form ui5-input {
		width: 100%;
	}
	.how {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
	}
	.again {
		margin-top: 0.5rem;
	}
	.form ui5-select {
		justify-self: start;
		min-width: 16rem;
	}
	@media (max-width: 600px) {
		.form {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.25rem;
		}
		.form > :nth-child(even) {
			margin-bottom: 0.5rem;
		}
	}
</style>
