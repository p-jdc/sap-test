<script lang="ts">
	import HistoryDots from '#lib/components/HistoryDots.svelte';
	import OpenReviews from '#lib/components/OpenReviews.svelte';
	import OpenWorkflows from '#lib/components/OpenWorkflows.svelte';
	import PreflightPanel from '#lib/components/PreflightPanel.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { flowHref, recorderHref, runHref, runsHref, testsHref } from '#lib/client/links.js';
	import { runAndOpen } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { kindLabel, when } from '#lib/shared/format.js';
	import { plainDuration } from '#lib/shared/handover.js';
	import { businessScope, isInternal } from '#lib/shared/internal.js';
	import { getEnvStatus, getSpecs } from '#lib/remote/specs.remote.js';
	import { getRuns, getStability } from '#lib/remote/runs.remote.js';
	import type { SettingName, SignInSystemInfo } from '#lib/shared/types.js';

	/** How often the list of runs is asked again while runs go or wait. */
	const REFRESH_MS = 5000;
	/** Optional browser settings (Settings, Technical details), not listed with the systems here. */
	const BROWSER_SETTINGS = new Set<SettingName>(['CHROMIUM_PATH', 'SAP_SELF_SIGNED_HOST']);

	const env = getEnvStatus();
	const specs = getSpecs();
	const runs = getRuns();
	const stab = getStability();

	let error = $state<string | null>(null);

	const lastRun = $derived(runs.current?.runs[0]);
	// The tests of the project's own tools are listed, counted and run with technical details only.
	const listed = $derived(
		(specs.current ?? []).filter((f) => view.technical || !isInternal(f.file))
	);
	const tests = $derived(listed.flatMap((f) => f.tests));
	const byKind = $derived(
		listed
			.flatMap((f) => f.tests.map((test) => kindLabel(test.surface, f.systemTitle, lang())))
			.reduce<Record<string, number>>((acc, label) => {
				// oxlint-disable-next-line secure-coding/detect-object-injection -- the value is a number, which cannot replace a prototype
				acc[label] = (acc[label] ?? 0) + 1;
				return acc;
			}, {})
	);
	// Findings on steps, plus findings on a whole file (an AI-generated test nobody has signed off).
	const issueCount = $derived(
		listed.reduce(
			(n, f) =>
				n +
				f.issues.length +
				f.tests.reduce((m, test) => m + test.issues.filter((i) => i.severity !== 'info').length, 0),
			0
		)
	);
	const target = $derived(stab.current?.target ?? 10);
	const stabRows = $derived(
		(stab.current?.rows ?? []).filter((r) => view.technical || !isInternal(r.file))
	);
	const stableCount = $derived(stabRows.filter((r) => r.streak >= target).length);
	/** What "Run all tests" runs: the business flows, without internal tests and the demo. */
	const scope = $derived(businessScope((specs.current ?? []).map((f) => f.file)));

	const has = (...names: SettingName[]) =>
		names.every((n) => env.current?.vars.find((v) => v.name === n)?.set);
	const toolsReady = $derived(!!env.current?.playwrightVersion);
	const systems = $derived(env.current?.systems ?? []);
	const ready = (s: SignInSystemInfo) => has(s.env.url, s.env.user, s.env.password);
	// Every system of sap-tests/systems.json that is not marked optional is set up.
	const sapReady = $derived(systems.every((s) => s.optional || ready(s)));
	const apiReady = $derived(has('SAP_API_URL', 'SAP_API_USERNAME', 'SAP_API_PASSWORD'));
	const hasRuns = $derived((runs.current?.runs.length ?? 0) > 0);
	// The first steps stay on the page until both are done; before the data is there, nothing shows.
	const gettingStarted = $derived(!!env.current && !!runs.current && !(hasRuns && sapReady));
	const active = $derived(runs.current?.active ?? []);
	const waiting = $derived((runs.current?.queue ?? []).filter((q) => q.place !== undefined).length);
	// The list of runs is no live stream: while runs go or wait, it is asked again now and then.
	$effect(() => {
		if (active.length === 0 && waiting === 0) return;
		const timer = setInterval(() => void runs.refresh(), REFRESH_MS);
		return () => {
			clearInterval(timer);
		};
	});

	async function run(files?: string[]) {
		error = await runAndOpen({ files });
	}
</script>

<div class="page-head">
	<ui5-title level="H2">{t().home.title}</ui5-title>
	<span class="spacer"></span>
	<ui5-button
		icon="play"
		design="Emphasized"
		onclick={() => run(scope)}
		disabled={scope.length === 0 || undefined}
		tooltip={t().home.runAllHint}
	>
		{t().home.runAll}
	</ui5-button>
	{#if view.technical}
		<ui5-button icon="play" onclick={() => run()} tooltip={t().home.runEverythingHint}>
			{t().home.runEverything}
		</ui5-button>
	{/if}
	<ui5-button icon="lab" onclick={() => run(['_demo'])}>
		{t().home.demo}
	</ui5-button>
</div>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if active.length > 0 || waiting > 0}
	<ui5-message-strip design="Information" hide-close-button>
		{#if active.length > 0}
			{t().home.running(active.length)}
			{#if active.length === 1}
				<a href={runHref(active[0] ?? '')}>{t().home.watch}</a>
			{:else}
				{#each active as id, i (id)}
					<a href={runHref(id)} class="run-link">{t().home.watchRun(i + 1)}</a>
				{/each}
			{/if}
		{/if}
		{#if waiting > 0}
			{t().home.waiting(waiting)} <a href={runsHref()}>{t().home.openQueue}</a>
		{/if}
	</ui5-message-strip>
{/if}

{#if env.current?.systemsError}
	<ui5-message-strip design="Negative" hide-close-button>
		{t().home.systemsError}
		<span class="mono">{env.current.systemsError}</span>
	</ui5-message-strip>
{/if}

{#if gettingStarted}
	<ui5-card class="start">
		<ui5-card-header
			slot="header"
			title-text={t().home.startTitle}
			subtitle-text={t().home.startSubtitle}
		></ui5-card-header>
		<ol class="steps">
			<li class:done={hasRuns}>
				<ui5-icon name={hasRuns ? 'accept' : 'lab'}></ui5-icon>
				<div>
					<strong>{t().home.demo}</strong>
					<span class="muted">{t().home.demoText}</span>
				</div>
				<ui5-button onclick={() => run(['_demo'])}>
					{hasRuns ? t().home.demoAgain : t().home.demo}
				</ui5-button>
			</li>
			<li class:done={sapReady}>
				<ui5-icon name={sapReady ? 'accept' : 'action-settings'}></ui5-icon>
				<div>
					<strong>{t().home.sapTitle}</strong>
					<span class="muted">{t().home.sapText}</span>
				</div>
				<SettingsLink
					label={sapReady ? t().home.change : t().home.openSettings}
					ask={sapReady ? '' : t().home.askConnect}
				/>
			</li>
			<li>
				<ui5-icon name="record"></ui5-icon>
				<div>
					<strong>{t().home.recordTitle}</strong>
					<span class="muted">{t().home.recordText}</span>
				</div>
				<a href={recorderHref()}>{t().home.record}</a>
			</li>
		</ol>
	</ui5-card>
{/if}

<OpenWorkflows />
<OpenReviews />

<div class="grid">
	<ui5-card>
		<ui5-card-header
			slot="header"
			title-text={t().home.setupTitle}
			subtitle-text={view.technical ? (env.current?.testsDir ?? '') : t().home.setupSubtitle}
		></ui5-card-header>
		<div class="card-body">
			{#if env.current}
				<div class="check">
					<span>{t().home.testTools}</span>
					<StatusTag
						status={toolsReady ? 'passed' : 'failed'}
						label={toolsReady ? t().home.ready : t().home.notInstalled}
					/>
				</div>
				{#each systems as system (system.id)}
					<div class="check">
						<span>
							{system.title}
							{#if system.optional}<span class="muted">{t().home.optional}</span>{/if}
						</span>
						<StatusTag
							status={ready(system) ? 'passed' : system.optional ? undefined : 'interrupted'}
							label={ready(system) ? t().home.ready : t().home.notSetUp}
						/>
					</div>
				{/each}
				<div class="check">
					<span>
						{kindLabel('api', undefined, lang())}
						<span class="muted">{t().home.optional}</span>
					</span>
					<StatusTag
						status={apiReady ? 'passed' : undefined}
						label={apiReady ? t().home.ready : t().home.notSetUp}
					/>
				</div>
				{#if !toolsReady}
					<span class="muted">{t().home.toolsMissing}</span>
				{/if}
				<SettingsLink
					label={sapReady ? t().home.changeConnection : t().home.setUpConnection}
					ask={sapReady ? '' : t().home.askConnection}
				/>
				{#if toolsReady}
					<PreflightPanel {systems} />
				{/if}
				{#if view.technical}
					<div class="row">
						<StatusTag
							status={env.current.playwrightVersion && env.current.sapPlugin ? 'passed' : 'failed'}
							label={env.current.playwrightVersion
								? t().home.playwright(env.current.playwrightVersion, !!env.current.sapPlugin)
								: t().home.playwrightMissing}
						/>
						<StatusTag
							status={env.current.recorderVersion ? 'passed' : 'interrupted'}
							label={env.current.recorderVersion
								? t().home.recorder(env.current.recorderVersion)
								: t().home.recorderMissing}
						/>
						<StatusTag
							status={env.current.node.warning ? 'interrupted' : 'passed'}
							label={t().home.node(env.current.node.version)}
						/>
						<StatusTag
							status={env.current.envFile ? 'passed' : 'interrupted'}
							label={env.current.envFile ? t().home.envFound : t().home.noEnv}
						/>
					</div>
					{#if env.current.node.warning}
						<ui5-message-strip design="Critical" hide-close-button>
							{env.current.node.warning}
						</ui5-message-strip>
					{/if}
					<div class="row">
						{#each env.current.vars.filter((v) => !BROWSER_SETTINGS.has(v.name)) as v (v.name)}
							<ui5-tag
								design={v.set ? 'Positive' : 'Neutral'}
								hide-state-icon={!v.set || undefined}
								class="mono"
							>
								{v.name}
							</ui5-tag>
						{/each}
					</div>
					<span class="muted">{t().home.settingsWhere}</span>
				{/if}
			{/if}
		</div>
	</ui5-card>

	<ui5-card>
		<ui5-card-header
			slot="header"
			title-text={t().home.yourTests}
			subtitle-text={view.technical
				? t().home.testsInFiles(tests.length, listed.length)
				: t().home.testCount(tests.length)}
		></ui5-card-header>
		<div class="card-body">
			<div class="row">
				{#each Object.entries(byKind) as [label, n] (label)}
					<ui5-tag hide-state-icon>{label}: {n}</ui5-tag>
				{/each}
			</div>
			<div class="row">
				<StatusTag
					status={issueCount ? 'interrupted' : 'passed'}
					label={t().home.warnings(issueCount)}
				/>
			</div>
			{#if issueCount}
				<span class="muted">{t().home.warningsText}</span>
			{/if}
			<a href={testsHref()}>{t().home.seeAll}</a>
		</div>
	</ui5-card>

	<ui5-card>
		<ui5-card-header
			slot="header"
			title-text={t().home.latestTitle}
			subtitle-text={lastRun ? when(lastRun.startedAt, lang()) : t().home.nothingYet}
		></ui5-card-header>
		<div class="card-body">
			{#if lastRun}
				<div class="row">
					<StatusTag status={lastRun.status} />
					<span>{t().common.counts(lastRun.stats)}</span>
				</div>
				<span class="muted">
					{lastRun.finishedAt
						? t().home.took(
								plainDuration(
									Date.parse(lastRun.finishedAt) - Date.parse(lastRun.startedAt),
									view.technical,
									t().common.underSecond,
									lang()
								)
							)
						: t().home.stillRunning}
				</span>
				{#if lastRun.stats.skipped && !sapReady}
					<span class="muted">{t().home.skippedNeedSap}</span>
				{/if}
				<a href={runHref(lastRun.id)}>{t().home.openResult}</a>
			{:else}
				<span class="muted">{t().home.startWithDemo}</span>
			{/if}
		</div>
	</ui5-card>
</div>

<ui5-panel
	header-text={t().home.reliability(stableCount, stabRows.length, target, view.technical)}
	fixed
>
	{#if stabRows.length}
		<p class="muted explain">{t().home.reliabilityText(target)}</p>
		<ui5-table>
			<ui5-table-header-row slot="headerRow">
				<ui5-table-header-cell min-width="240px">{t().common.test}</ui5-table-header-cell>
				<ui5-table-header-cell>{t().common.lastResult}</ui5-table-header-cell>
				<ui5-table-header-cell min-width="200px">{t().home.passesInARow}</ui5-table-header-cell>
				<ui5-table-header-cell>{t().home.history}</ui5-table-header-cell>
			</ui5-table-header-row>
			{#each stabRows as row (row.key)}
				<ui5-table-row>
					<ui5-table-cell>
						<div>
							<a href={flowHref(row.key)}>{row.title}</a>
							{#if view.technical}<div class="muted mono">{row.file}</div>{/if}
						</div>
					</ui5-table-cell>
					<ui5-table-cell><StatusTag status={row.lastStatus} /></ui5-table-cell>
					<ui5-table-cell>
						<ui5-progress-indicator
							value={Math.min(100, (row.streak / target) * 100)}
							display-value={t().home.streak(row.streak, target)}
							value-state={row.streak >= target
								? 'Positive'
								: row.lastStatus === 'passed'
									? 'None'
									: 'Negative'}
						></ui5-progress-indicator>
					</ui5-table-cell>
					<ui5-table-cell><HistoryDots history={row.history} /></ui5-table-cell>
				</ui5-table-row>
			{/each}
		</ui5-table>
	{:else}
		<p class="muted">{t().home.noneFinished}</p>
	{/if}
</ui5-panel>

<style>
	.run-link + .run-link {
		margin-left: 0.5rem;
	}
	.start {
		margin-bottom: 1rem;
	}
	.steps {
		list-style: none;
		margin: 0;
		padding: 0 1rem 0.5rem;
	}
	.steps li {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.625rem 0;
		border-top: 1px solid var(--sapList_BorderColor);
	}
	.steps li > div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}
	.steps ui5-icon {
		flex: none;
		width: 1.25rem;
		height: 1.25rem;
		color: var(--sapContent_IconColor);
	}
	.steps .done ui5-icon {
		color: var(--sapPositiveColor);
	}
	.steps ui5-button,
	.steps a {
		flex: none;
	}
	.check {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.explain {
		margin: 0 0 0.5rem;
	}
	@media (max-width: 600px) {
		.steps li {
			flex-wrap: wrap;
		}
		.steps li > div {
			flex-basis: calc(100% - 2rem);
		}
	}
</style>
