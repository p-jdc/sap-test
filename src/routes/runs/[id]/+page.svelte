<script lang="ts">
	import { page } from '$app/state';
	import HealerPanel from '#lib/components/HealerPanel.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import {
		flowHref,
		reportHref,
		runFileHref,
		runHref,
		runsHref,
		runSummaryHref,
		setHref,
		settingsHref,
		traceHref
	} from '#lib/client/links.js';
	import { errorMessage, runAndOpen } from '#lib/client/run-actions.js';
	import { lang, t as catalogue, view } from '#lib/client/view.svelte.js';
	import { failedEntries, MAX_RUN_FILES } from '#lib/shared/failed-again.js';
	import { failureOf } from '#lib/shared/failure-text.js';
	import { matchFlow } from '#lib/shared/flow-match.js';
	import { duration, isSignOut, kindLabel, scopeLabel, when } from '#lib/shared/format.js';
	import { didFail, plainDuration, problemReport, runTitle } from '#lib/shared/handover.js';
	import {
		getLandscapes,
		getRepeatLinks,
		getRun,
		getRuns,
		getRunTestSteps,
		getStability,
		nameRun,
		stopTestRun,
		watchRunLive
	} from '#lib/remote/runs.remote.js';
	import { getEnvStatus, getSpecs } from '#lib/remote/specs.remote.js';
	import { getTestSet, getTestSets } from '#lib/remote/test-sets.remote.js';
	import { needsSettings, skipContext, skipText, skipWhy } from '#lib/shared/skip-reason.js';
	import { RUN_NAME_MAX, RUN_NOTE_MAX, type RunStep, type RunTest } from '#lib/shared/types.js';

	const id = $derived(page.params.id ?? '');
	const runs = getRuns();
	const landscapes = getLandscapes();
	const isLive = $derived(runs.current?.active.includes(id) ?? false);
	const query = $derived(isLive ? watchRunLive({ id, log: true }) : getRun(id));
	const run = $derived(query.current);
	// The parsed tests name the failed step and its control; without them the error alone speaks.
	const specs = getSpecs();
	const specTests = $derived(specs.current?.flatMap((f) => f.tests) ?? []);
	/** The failed step of a test and why it failed, in words. */
	function failure(t: RunTest) {
		// A finished test of a live run has its steps left out; they are the ones stepsOf() fetches.
		const withSteps = t.stepsOmitted ? { ...t, steps: stepsOf(t) } : t;
		return failureOf(matchFlow(specTests, run?.tests ?? [], t.key).test, withSteps, lang());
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
			// A set's page and the list of sets show its last run.
			if (run?.testSet) {
				void getTestSet(run.testSet.id).refresh();
				void getTestSets().refresh();
			}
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
			// oxlint-disable-next-line secure-coding/detect-object-injection -- the key is Playwright's test id
			seen[t.testId] = t.steps;
			return t.steps;
		}
		const retry = t.retry ?? 0;
		// oxlint-disable-next-line secure-coding/detect-object-injection -- the key ends in :<retry>, never __proto__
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
		const target = run?.target ?? null;
		try {
			// A run of a test set runs the set again, as it is now; one deleted since, the same files.
			const set = run?.testSet && (await getTestSet(run.testSet.id)) ? run.testSet.id : undefined;
			error = await runAndOpen(set === undefined ? { files, target } : { set, target });
		} catch (e) {
			error = errorMessage(e);
		}
	}

	// "Run failed again": the tests that failed or timed out, not the sign-ins (failed-again.ts).
	const failedTests = $derived(run?.tests.filter((t) => !t.setup && didFail(t)) ?? []);
	const failedAgain = $derived(failedEntries(failedTests));
	async function rerunFailed() {
		error =
			failedAgain.length > MAX_RUN_FILES
				? catalogue().run.tooManyFailed(failedTests.length, MAX_RUN_FILES)
				: await runAndOpen({ files: failedAgain, target: run?.target ?? null, repeats: id });
	}
	/** The run whose failed tests this one ran again, and the runs that ran its failed tests again. */
	const links = $derived(getRepeatLinks(id));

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
		const text = problemReport(
			{
				run: label ?? run,
				test: t,
				why,
				step,
				system: spec ? kindLabel(spec.surface, spec.systemTitle, lang()) : undefined,
				link: `${location.origin}${runHref(id)}`
			},
			lang()
		);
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

{#snippet passedCount()}<b>{run?.stats.passed}</b>{/snippet}
{#snippet failedCount()}<b>{run?.stats.failed}</b>{/snippet}
{#snippet skippedCount()}<b>{run?.stats.skipped}</b>{/snippet}
{#snippet settings()}<a href={settingsHref()}>{catalogue().run.settings}</a>{/snippet}

{#if query.error}
	<ui5-illustrated-message name="NoSearchResults" title-text={catalogue().common.resultGone}>
		<span slot="subtitle"><a href={runsHref()}>{catalogue().common.seeAllResults}</a></span>
	</ui5-illustrated-message>
{:else if run}
	<div class="page-head">
		<div>
			<ui5-title level="H3">{runTitle(label ?? run, lang())}</ui5-title>
			{#if label?.name}<div class="muted">
					{catalogue().run.from(when(run.startedAt, lang()))}
				</div>{/if}
			{#if view.technical}
				<div class="muted mono">
					{run.files.length ? run.files.join(', ') : catalogue().common.allTests}
				</div>
				{#if run.source}
					<div class="muted mono" title={run.source.changed.join('\n') || undefined}>
						{catalogue().run.testsAt(run.source.commit.slice(0, 7), run.source.changed.length)}
					</div>
				{/if}
			{:else}
				<div class="muted">{scopeLabel(run.files, lang())}</div>
			{/if}
			{#if run.testSet}
				{@const set = run.testSet}
				<div class="muted">
					<a href={setHref(set.id)}>{catalogue().runs.ofSet(set.name)}</a>
				</div>
			{/if}
			{#if run.repeats && links.current}
				<div class="muted">
					{#if links.current.of}
						{@const of = links.current.of}
						{#snippet earlier()}<a href={runHref(of.id)}>{runTitle(of, lang())}</a>{/snippet}
						<Sentence text={catalogue().run.repeats} parts={{ run: earlier }} />
					{:else}
						{catalogue().run.repeatsGone}
					{/if}
				</div>
			{/if}
			{#if links.current?.in.length}
				{@const later = links.current.in}
				{#snippet laterRuns()}{#each later as r, i (r.id)}{i > 0 ? ', ' : ''}<a href={runHref(r.id)}
							>{runTitle(r, lang())}</a
						>{/each}{/snippet}
				<div class="muted">
					<Sentence text={catalogue().run.repeatedIn} parts={{ runs: laterRuns }} />
				</div>
			{/if}
		</div>
		<StatusTag status={run.status} />
		{#if run.target !== undefined}
			<ui5-tag design="Information" hide-state-icon title={catalogue().runs.target}>
				{landscapes.current?.find((l) => l.id === run.target)?.title ?? run.target}
			</ui5-tag>
		{/if}
		{#if !draft}
			<ui5-button
				icon="edit"
				design="Transparent"
				onclick={() => (draft = { name: label?.name ?? '', note: label?.note ?? '' })}
			>
				{catalogue().run.rename(!!label?.name)}
			</ui5-button>
		{/if}
		<span class="spacer"></span>
		{#if run.status === 'running'}
			<ui5-button icon="stop" design="Negative" onclick={stop}>{catalogue().run.stop}</ui5-button>
		{:else}
			<ui5-button icon="refresh" onclick={() => rerun(run.files)}>
				{catalogue().run.again}
			</ui5-button>
			{#if failedAgain.length > 0}
				<ui5-button icon="restart" onclick={rerunFailed}>
					{catalogue().run.failedAgain(failedTests.length)}
				</ui5-button>
			{/if}
			<ui5-button icon="print" onclick={() => window.open(runSummaryHref(id), '_blank')}>
				{catalogue().run.summary}
			</ui5-button>
			{#if run.hasReport}
				<ui5-button icon="document" onclick={() => window.open(reportHref(id), '_blank')}>
					{view.technical ? catalogue().run.playwrightReport : catalogue().run.fullReport}
				</ui5-button>
			{/if}
		{/if}
	</div>

	{#if draft}
		<ui5-card class="name-card">
			<div class="card-body pad">
				<ui5-label for="run-name" show-colon>{catalogue().run.name}</ui5-label>
				<ui5-input
					id="run-name"
					value={draft.name}
					maxlength={RUN_NAME_MAX}
					placeholder={catalogue().run.namePlaceholder}
					oninput={(e: Event) => {
						if (draft) draft.name = (e.target as HTMLInputElement).value;
					}}
				></ui5-input>
				<ui5-label for="run-note" show-colon>{catalogue().run.note}</ui5-label>
				<ui5-textarea
					id="run-note"
					value={draft.note}
					maxlength={RUN_NOTE_MAX}
					rows={2}
					placeholder={catalogue().run.notePlaceholder}
					oninput={(e: Event) => {
						if (draft) draft.note = (e.target as HTMLTextAreaElement).value;
					}}
				></ui5-textarea>
				<div class="row">
					<ui5-button design="Emphasized" onclick={saveName}>{catalogue().common.save}</ui5-button>
					<ui5-button design="Transparent" onclick={() => (draft = null)}>
						{catalogue().common.cancel}
					</ui5-button>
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
			{catalogue().run.detailsRemoved}
		</ui5-message-strip>
	{:else if run.artifactsRemoved}
		<ui5-message-strip design="Information" hide-close-button>
			{catalogue().run.artifactsRemoved}
		</ui5-message-strip>
	{/if}

	<div class="grid summary">
		<ui5-card>
			<div class="card-body pad">
				<span class="muted">{catalogue().run.progress}</span>
				<ui5-progress-indicator
					value={run.stats.total ? (done / run.stats.total) * 100 : 0}
					display-value={catalogue().run.progressValue(done, run.stats.total)}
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
				<span class="muted">{catalogue().common.result}</span>
				<span>
					<Sentence
						text={catalogue().common.countsMarked}
						parts={{ passed: passedCount, failed: failedCount, skipped: skippedCount }}
					/>
				</span>
			</div>
		</ui5-card>
		<ui5-card>
			<div class="card-body pad">
				<span class="muted">{catalogue().common.duration}</span>
				<span>
					{plainDuration(
						elapsed,
						view.technical,
						catalogue().common.underSecondCap,
						lang()
					)}{view.technical && run.exitCode !== undefined && run.exitCode !== null
						? catalogue().run.exit(run.exitCode)
						: ''}
				</span>
			</div>
		</ui5-card>
	</div>

	{#each run.tests as t (t.testId)}
		{@const texts = catalogue()}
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
					<span class="muted">{texts.run.expectedFailure(view.technical)}</span>
				{/if}
				{#if view.technical}<span class="muted mono where">{t.file}:{t.line}</span>{/if}
				<span class="spacer"></span>
				<span class="muted dur">{plainDuration(t.duration, view.technical, '', lang())}</span>
			</div>
			<div class="test-body">
				{#if isSignOut(t)}
					<span class="muted">{texts.run.signOutText}</span>
				{:else if t.setup}
					<span class="muted">{texts.run.signInText}</span>
				{/if}
				<div class="row">
					{#if !t.setup}<a href={flowHref(t.key, id)}>{texts.run.viewSteps}</a>{/if}
					{#if run.hasReport && t.status}
						<a
							href={reportHref(id, t.testId)}
							target="_blank"
							rel="noreferrer"
							title={view.technical ? texts.common.playwrightResultTitle : undefined}
						>
							{view.technical ? texts.common.playwrightResult : texts.run.inFullReport}
						</a>
					{/if}
					{#if tr}
						<a
							href={tr}
							target="_blank"
							rel="noreferrer"
							title={view.technical ? texts.run.traceTitle : undefined}
						>
							{view.technical ? texts.run.replayTechnical : texts.run.replay}
						</a>
					{/if}
					{#if !t.setup && !t.running && t.status && t.status !== 'passed' && t.status !== 'skipped'}
						<ui5-button
							design="Transparent"
							icon="play"
							onclick={() => rerun([`${t.file}:${t.line}`])}
						>
							{texts.run.runTestAgain}
						</ui5-button>
						<ui5-button design="Transparent" icon="quality-issue" onclick={() => reportProblem(t)}>
							{texts.run.reportProblem}
						</ui5-button>
					{/if}
				</div>
				{#if report?.testId === t.testId}
					<ui5-message-strip
						design={report.copied ? 'Positive' : 'Information'}
						onclose={() => (report = null)}
					>
						{report.copied ? texts.run.copied : texts.run.copyIt}
					</ui5-message-strip>
					<pre class="report">{report.text}</pre>
				{/if}
				{#if t.status === 'skipped' && !isSignOut(t)}
					{@const why = skipped(t)}
					<span class="muted skip">
						{t.setup && why.why === 'system'
							? texts.run.setupSkipped(why.system)
							: skipText(why, lang())}
						{#if needsSettings(why)}
							<SettingsLink label={texts.run.setItUp} ask={texts.run.askSetUp} />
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
						{texts.run.signOutFailed}
					</ui5-message-strip>
				{:else if t.error && t.setup}
					<ui5-message-strip design="Negative" hide-close-button>
						<Sentence
							text={texts.run.signInFailed(t.attachments.length > 0)}
							parts={{ settings }}
						/>
					</ui5-message-strip>
				{:else if t.error}
					{@const f = failure(t)}
					<ui5-message-strip design="Negative" hide-close-button>
						{#if f.why}
							<strong>{f.why}</strong>
						{:else}
							{texts.common.notFinished}
						{/if}
						{#if f.step}
							<div>{texts.common.stoppedAt(f.step)}</div>
						{/if}
						<div>{texts.run.whereStopped(t.attachments.length > 0)}</div>
					</ui5-message-strip>
					<details>
						<summary>{texts.common.showError}</summary>
						<pre class="log">{t.error.message}</pre>
					</details>
				{/if}
				{#if !t.setup && (t.status === 'failed' || t.status === 'timedOut') && run.status !== 'running'}
					<HealerPanel runId={id} testId={t.testId} runActive={!!runs.current?.active.length} />
				{/if}
				{#if b.length}
					<div class="timeline" aria-label={texts.run.timeline}>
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
									{bar.s.duration === undefined ? '…' : duration(bar.s.duration, lang())}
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
									<img src={runFileHref(id, a.path)} alt={texts.run.attachment(a.name, t.title)} />
								</a>
							{:else if a.contentType.startsWith('video/')}
								<!-- svelte-ignore a11y_media_has_caption -->
								<video src={runFileHref(id, a.path)} controls preload="metadata"></video>
							{:else if view.technical}
								<a href={runFileHref(id, a.path)} download>{texts.run.download(a.name)}</a>
							{/if}
						{/each}
					</div>
				{/if}
			</div>
		</ui5-panel>
	{/each}

	<ui5-panel
		header-text={catalogue().run.log}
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
