<script lang="ts">
	import { page } from '$app/state';
	import HealerPanel from '#lib/components/HealerPanel.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import {
		flowHref,
		reportHref,
		runFileHref,
		runHref,
		runsHref,
		runSummaryHref,
		settingsHref,
		traceHref
	} from '#lib/client/links.js';
	import { errorMessage, runAndOpen } from '#lib/client/run-actions.js';
	import { view } from '#lib/client/view.svelte.js';
	import { failureOf } from '#lib/shared/failure-text.js';
	import { matchFlow } from '#lib/shared/flow-match.js';
	import { duration, isSignOut, kindLabel, scopeLabel, when } from '#lib/shared/format.js';
	import { plainDuration, problemReport, runTitle } from '#lib/shared/handover.js';
	import {
		getRun,
		getRuns,
		getRunTestSteps,
		getStability,
		nameRun,
		stopTestRun,
		watchRunLive
	} from '#lib/remote/runs.remote.js';
	import { getEnvStatus, getSpecs } from '#lib/remote/specs.remote.js';
	import { needsSettings, skipContext, skipText, skipWhy } from '#lib/shared/skip-reason.js';
	import { RUN_NAME_MAX, RUN_NOTE_MAX, type RunStep, type RunTest } from '#lib/shared/types.js';

	const id = $derived(page.params.id ?? '');
	const runs = getRuns();
	const isLive = $derived(runs.current?.active === id);
	const query = $derived(isLive ? watchRunLive({ id, log: true }) : getRun(id));
	const run = $derived(query.current);
	// The parsed tests name the failed step and its control; without them the error alone speaks.
	const specs = getSpecs();
	const specTests = $derived(specs.current?.flatMap((f) => f.tests) ?? []);
	/** The failed step of a test and why it failed, in words. */
	function failure(t: RunTest) {
		// A finished test of a live run has its steps left out; they are the ones stepsOf() fetches.
		const withSteps = t.stepsOmitted ? { ...t, steps: stepsOf(t) } : t;
		return failureOf(matchFlow(specTests, run?.tests ?? [], t.key).test, withSteps);
	}
	// Why a skipped test did not run: what the test said, a failed sign-in, or its system's settings.
	const env = getEnvStatus();
	const skipped = (t: RunTest) =>
		skipWhy(t, skipContext(t.file, { specs: specs.current, env: env.current, tests: run?.tests }));
	/** The last action's error; cleared when the page moves to another run. */
	let error = $derived.by<string | null>(() => {
		void id;
		return null;
	});

	// When a live run ends, refresh the lists that depend on it.
	let wasRunning = false;
	$effect(() => {
		const running = run?.status === 'running';
		if (wasRunning && !running) {
			void runs.refresh();
			void getStability().refresh();
		}
		wasRunning = running;
	});

	let logEl = $state<HTMLElement | null>(null);
	$effect(() => {
		void run?.log.length;
		if (logEl && run?.status === 'running') logEl.scrollTop = logEl.scrollHeight;
	});

	const elapsed = $derived(
		run ? (run.finishedAt ? Date.parse(run.finishedAt) : Date.now()) - Date.parse(run.startedAt) : 0
	);
	const done = $derived(run ? run.tests.filter((t) => t.status).length : 0);

	// A live snapshot leaves out the steps of finished tests; they are fetched once per test (and
	// again after a retry). Until they arrive, the steps last seen while the test ran are shown, so
	// the timeline does not blink.
	const seen: Record<string, RunStep[] | undefined> = {};
	const fetched: Record<string, ReturnType<typeof getRunTestSteps> | undefined> = {};
	function stepsOf(t: RunTest): RunStep[] {
		if (!t.stepsOmitted) {
			seen[t.testId] = t.steps;
			return t.steps;
		}
		const retry = t.retry ?? 0;
		const steps = (fetched[`${t.testId}:${retry}`] ??= getRunTestSteps({
			id,
			testId: t.testId,
			retry
		}));
		return steps.current ?? seen[t.testId] ?? [];
	}
	function topSteps(t: RunTest): RunStep[] {
		return stepsOf(t).filter((s) => !s.parentId);
	}
	function bars(t: RunTest) {
		const steps = topSteps(t);
		const first = steps[0];
		if (!first) return [];
		const t0 = Date.parse(first.startTime);
		const end = Math.max(...steps.map((s) => Date.parse(s.startTime) + (s.duration ?? 0)), t0 + 1);
		const total = end - t0;
		return steps.map((s) => {
			const left = Math.min(99.4, ((Date.parse(s.startTime) - t0) / total) * 100);
			const raw = ((s.duration ?? Date.now() - Date.parse(s.startTime)) / total) * 100;
			return { s, left, width: Math.min(100 - left, Math.max(0.6, raw)) };
		});
	}
	function traceUrl(t: RunTest) {
		const trace = t.attachments.find((a) => a.name === 'trace');
		if (!trace || !run?.hasReport) return null;
		return traceHref(id, trace.path);
	}

	async function stop() {
		try {
			await stopTestRun(id);
		} catch (e) {
			error = errorMessage(e);
		}
	}
	async function rerun(files: string[]) {
		error = await runAndOpen({ files });
	}

	// A running run's snapshots do not carry the name; the list of runs does.
	const label = $derived(
		run?.status === 'running' ? (runs.current?.runs.find((r) => r.id === id) ?? run) : run
	);
	/** The name and note being typed; null while they are only shown. Another run starts shown. */
	let draft = $derived.by<{ name: string; note: string } | null>(() => {
		void id;
		return null;
	});
	async function saveName() {
		if (!draft) return;
		try {
			await nameRun({ id, ...draft });
			draft = null;
		} catch (e) {
			error = errorMessage(e);
		}
	}

	/** The text of "Report a problem" for one test, and whether it reached the clipboard. */
	let report = $derived.by<{ testId: string; text: string; copied: boolean } | null>(() => {
		void id;
		return null;
	});
	async function reportProblem(t: RunTest) {
		if (!run) return;
		const spec = specs.current?.find((f) => f.file === t.file);
		const { why, step } = failure(t);
		const text = problemReport({
			run: label ?? run,
			test: t,
			why,
			step,
			system: spec ? kindLabel(spec.surface, spec.systemTitle) : undefined,
			link: `${location.origin}${runHref(id)}`
		});
		let copied = true;
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			// No clipboard without HTTPS, or without permission: the text is shown to copy by hand.
			copied = false;
		}
		report = { testId: t.testId, text, copied };
	}
</script>

{#if query.error}
	<ui5-illustrated-message name="NoSearchResults" title-text="This result no longer exists">
		<span slot="subtitle"><a href={runsHref()}>See all results</a></span>
	</ui5-illustrated-message>
{:else if run}
	<div class="page-head">
		<div>
			<ui5-title level="H3">{runTitle(label ?? run)}</ui5-title>
			{#if label?.name}<div class="muted">Run from {when(run.startedAt)}</div>{/if}
			{#if view.technical}
				<div class="muted mono">{run.files.length ? run.files.join(', ') : 'all tests'}</div>
			{:else}
				<div class="muted">{scopeLabel(run.files)}</div>
			{/if}
		</div>
		<StatusTag status={run.status} />
		{#if !draft}
			<ui5-button
				icon="edit"
				design="Transparent"
				onclick={() => (draft = { name: label?.name ?? '', note: label?.note ?? '' })}
			>
				{label?.name ? 'Change the name' : 'Name this run'}
			</ui5-button>
		{/if}
		<span class="spacer"></span>
		{#if run.status === 'running'}
			<ui5-button icon="stop" design="Negative" onclick={stop}>Stop</ui5-button>
		{:else}
			<ui5-button
				icon="refresh"
				onclick={() => rerun(run.files)}
				disabled={!!runs.current?.active || undefined}
			>
				Run again
			</ui5-button>
			<ui5-button icon="print" onclick={() => window.open(runSummaryHref(id), '_blank')}>
				Summary to print
			</ui5-button>
			{#if run.hasReport}
				<ui5-button icon="document" onclick={() => window.open(reportHref(id), '_blank')}>
					{view.technical ? 'Playwright report' : 'Full report'}
				</ui5-button>
			{/if}
		{/if}
	</div>

	{#if draft}
		<ui5-card class="name-card">
			<div class="card-body pad">
				<ui5-label for="run-name" show-colon>Name</ui5-label>
				<ui5-input
					id="run-name"
					value={draft.name}
					maxlength={RUN_NAME_MAX}
					placeholder="For example: Regression before the December transport"
					oninput={(e: Event) => {
						if (draft) draft.name = (e.target as HTMLInputElement).value;
					}}
				></ui5-input>
				<ui5-label for="run-note" show-colon>Note</ui5-label>
				<ui5-textarea
					id="run-note"
					value={draft.note}
					maxlength={RUN_NOTE_MAX}
					rows={2}
					placeholder="What the person you hand this to should know"
					oninput={(e: Event) => {
						if (draft) draft.note = (e.target as HTMLTextAreaElement).value;
					}}
				></ui5-textarea>
				<div class="row">
					<ui5-button design="Emphasized" onclick={saveName}>Save</ui5-button>
					<ui5-button design="Transparent" onclick={() => (draft = null)}>Cancel</ui5-button>
				</div>
			</div>
		</ui5-card>
	{:else if label?.note}
		<p class="note">{label.note}</p>
	{/if}

	{#if error}
		<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
	{/if}
	{#if run.tests.some((t) => t.detailsRemoved)}
		<ui5-message-strip design="Information" hide-close-button>
			This run is older, so the steps and error messages of its tests were removed to save space.
			Which tests passed and failed is kept.
		</ui5-message-strip>
	{:else if run.artifactsRemoved}
		<ui5-message-strip design="Information" hide-close-button>
			The report, screenshots, videos and traces of this run were removed to save space. Its results
			are kept.
		</ui5-message-strip>
	{/if}

	<div class="grid summary">
		<ui5-card>
			<div class="card-body pad">
				<span class="muted">Progress</span>
				<ui5-progress-indicator
					value={run.stats.total ? (done / run.stats.total) * 100 : 0}
					display-value="{done} of {run.stats.total} tests"
					value-state={run.stats.failed
						? 'Negative'
						: run.status === 'passed'
							? 'Positive'
							: 'Information'}
				></ui5-progress-indicator>
			</div>
		</ui5-card>
		<ui5-card>
			<div class="card-body pad">
				<span class="muted">Result</span>
				<span>
					<b>{run.stats.passed}</b> passed · <b>{run.stats.failed}</b> failed ·
					<b>{run.stats.skipped}</b> skipped
				</span>
			</div>
		</ui5-card>
		<ui5-card>
			<div class="card-body pad">
				<span class="muted">Duration</span>
				<span>
					{plainDuration(elapsed, view.technical, 'Under a second')}{view.technical &&
					run.exitCode !== undefined &&
					run.exitCode !== null
						? ` · exit ${run.exitCode}`
						: ''}
				</span>
			</div>
		</ui5-card>
	</div>

	{#each run.tests as t (t.testId)}
		{@const b = view.technical ? bars(t) : []}
		{@const tr = traceUrl(t)}
		<ui5-panel
			collapsed={t.status === 'passed' || (t.status === 'skipped' && isSignOut(t)) || undefined}
			class="test-panel"
		>
			<div slot="header" class="test-head">
				<StatusTag status={t.running ? 'running' : t.status} />
				<span class="title">{t.title}</span>
				{#if t.expectedFailure}
					<span class="muted">
						failed as expected{view.technical ? ' (test.fail)' : ''}
					</span>
				{/if}
				{#if view.technical}<span class="muted mono where">{t.file}:{t.line}</span>{/if}
				<span class="spacer"></span>
				<span class="muted dur">{plainDuration(t.duration, view.technical)}</span>
			</div>
			<div class="test-body">
				{#if isSignOut(t)}
					<span class="muted">
						Ends the SAP session the tests of this run used and deletes the saved session, so
						nothing a failed test recorded can be used to sign in.
					</span>
				{:else if t.setup}
					<span class="muted">
						Signs in once for the tests of this run, which start signed in. It runs without a trace
						or video, so the password stays out of the run's records.
					</span>
				{/if}
				<div class="row">
					{#if !t.setup}<a href={flowHref(t.key, id)}>View the steps</a>{/if}
					{#if run.hasReport && t.status}
						<a
							href={reportHref(id, t.testId)}
							target="_blank"
							rel="noreferrer"
							title={view.technical ? "This test case in Playwright's HTML report" : undefined}
						>
							{view.technical ? 'Playwright result' : 'This test in the full report'}
						</a>
					{/if}
					{#if tr}
						<a
							href={tr}
							target="_blank"
							rel="noreferrer"
							title={view.technical ? 'Opens the Playwright trace viewer' : undefined}
						>
							{view.technical ? 'Replay step by step (trace viewer)' : 'Replay the test'}
						</a>
					{/if}
					{#if !t.setup && !t.running && t.status && t.status !== 'passed' && t.status !== 'skipped'}
						<ui5-button
							design="Transparent"
							icon="play"
							onclick={() => rerun([`${t.file}:${t.line}`])}
						>
							Run this test again
						</ui5-button>
						<ui5-button design="Transparent" icon="quality-issue" onclick={() => reportProblem(t)}>
							Report a problem
						</ui5-button>
					{/if}
				</div>
				{#if report?.testId === t.testId}
					<ui5-message-strip
						design={report.copied ? 'Positive' : 'Information'}
						onclose={() => (report = null)}
					>
						{report.copied
							? 'The text below is copied. Paste it into a ticket or a message to the developer.'
							: 'Copy the text below into a ticket or a message to the developer.'}
					</ui5-message-strip>
					<pre class="report">{report.text}</pre>
				{/if}
				{#if t.status === 'skipped' && !isSignOut(t)}
					{@const why = skipped(t)}
					<span class="muted skip">
						{t.setup && why.why === 'system'
							? `Signing in was left out because the connection to ${why.system} is not set up; the tests that need it were skipped too.`
							: skipText(why)}
						{#if needsSettings(why)}
							<SettingsLink
								label="Set it up in Settings"
								ask="An admin of this app can set it up in Settings."
							/>
						{/if}
						{#if view.technical && t.skip?.reason && why.why !== 'other'}
							<span class="mono">({t.skip.reason})</span>
						{/if}
					</span>
				{/if}
				{#if t.error && view.technical}
					<pre class="log">{t.error.message}</pre>
				{:else if t.error && isSignOut(t)}
					<ui5-message-strip design="Critical" hide-close-button>
						Signing out did not finish. The tests ran and their results stand; the SAP session ends
						by the system's own time limit.
					</ui5-message-strip>
				{:else if t.error && t.setup}
					<ui5-message-strip design="Negative" hide-close-button>
						Signing in failed, so the tests that need it did not run. Check the user and password in
						<a href={settingsHref()}>Settings</a>{t.attachments.length
							? '; the picture below shows the screen at that moment'
							: ''}.
					</ui5-message-strip>
				{:else if t.error}
					{@const f = failure(t)}
					<ui5-message-strip design="Negative" hide-close-button>
						{#if f.why}
							<strong>{f.why}</strong>
						{:else}
							This test did not finish successfully.
						{/if}
						{#if f.step}
							<div>It stopped at this step: {f.step}</div>
						{/if}
						<div>
							“View the steps” shows where it stopped{t.attachments.length
								? ', and the picture below shows the screen at that moment'
								: ''}.
						</div>
					</ui5-message-strip>
					<details>
						<summary>Show the error message</summary>
						<pre class="log">{t.error.message}</pre>
					</details>
				{/if}
				{#if !t.setup && (t.status === 'failed' || t.status === 'timedOut') && run.status !== 'running'}
					<HealerPanel runId={id} testId={t.testId} runActive={!!runs.current?.active} />
				{/if}
				{#if b.length}
					<div class="timeline" aria-label="Step timeline">
						{#each b as bar (bar.s.stepId)}
							<div class="tl-row">
								<span class="tl-label mono" title={bar.s.title}>{bar.s.title}</span>
								<span class="tl-track">
									<span
										class="tl-bar"
										class:err={!!bar.s.error}
										class:open={bar.s.duration === undefined}
										style="left: {bar.left}%; width: {bar.width}%"
									></span>
								</span>
								<span class="tl-dur muted">
									{bar.s.duration === undefined ? '…' : duration(bar.s.duration)}
								</span>
							</div>
						{/each}
					</div>
				{/if}
				{#if t.attachments.length}
					<div class="attachments">
						{#each t.attachments as a (a.path)}
							{#if a.contentType.startsWith('image/')}
								<a href={runFileHref(id, a.path)} target="_blank" rel="noreferrer">
									<img src={runFileHref(id, a.path)} alt="{a.name} of {t.title}" />
								</a>
							{:else if a.contentType.startsWith('video/')}
								<!-- svelte-ignore a11y_media_has_caption -->
								<video src={runFileHref(id, a.path)} controls preload="metadata"></video>
							{:else if view.technical}
								<a href={runFileHref(id, a.path)} download>Download {a.name}</a>
							{/if}
						{/each}
					</div>
				{/if}
			</div>
		</ui5-panel>
	{/each}

	<ui5-panel
		header-text="Technical log"
		collapsed={!(view.technical && run.status === 'running') || undefined}
	>
		<pre class="log" bind:this={logEl}>{run.log.join('\n')}</pre>
	</ui5-panel>
{:else}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{/if}

<style>
	.summary {
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
	}
	.pad {
		padding: 0.75rem 1rem;
	}
	.test-panel {
		margin-bottom: 0.5rem;
	}
	.name-card {
		margin-bottom: 1rem;
	}
	.name-card ui5-input,
	.name-card ui5-textarea {
		width: min(40rem, 100%);
	}
	.note {
		margin: 0 0 1rem;
		white-space: pre-wrap;
	}
	.report {
		margin: 0;
		padding: 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
		background: var(--sapGroup_ContentBackground);
		white-space: pre-wrap;
		font-family: inherit;
		user-select: all;
	}
	.test-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		min-width: 0;
	}
	.test-head .title {
		font-weight: 600;
	}
	/* The file path is the first thing to give way when the header runs out of room. */
	.test-head .where {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.test-head .dur {
		flex: none;
	}
	.spacer {
		flex: 1;
	}
	.test-body ui5-message-strip {
		margin-bottom: 0;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
		margin-bottom: 0.5rem;
	}
	.test-body {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.timeline {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.tl-row {
		display: grid;
		grid-template-columns: minmax(100px, 34%) 1fr 70px;
		gap: 0.5rem;
		align-items: center;
		font-size: 0.75rem;
	}
	.tl-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tl-track {
		position: relative;
		overflow: hidden;
		height: 12px;
		background: var(--sapNeutralBackground, var(--sapList_HeaderBackground));
		border-radius: 3px;
	}
	.tl-bar {
		position: absolute;
		top: 0;
		bottom: 0;
		background: var(--sapPositiveColor);
		border-radius: 3px;
	}
	.tl-bar.err {
		background: var(--sapNegativeColor);
	}
	.tl-bar.open {
		background: var(--sapInformativeColor);
	}
	.tl-dur {
		text-align: right;
	}
	.attachments {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
		align-items: flex-start;
	}
	.attachments img,
	.attachments video {
		max-width: min(420px, 100%);
		max-height: 260px;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
	}
</style>
