<script lang="ts">
	import { issueText } from '#lib/shared/i18n/finding.js';
	import '@xyflow/svelte/dist/style.css';
	import { Background, Controls, SvelteFlow, type Edge, type Node } from '@xyflow/svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import QualityHelp from '#lib/components/QualityHelp.svelte';
	import StepNode from '#lib/components/flow/StepNode.svelte';
	import TerminalNode from '#lib/components/flow/TerminalNode.svelte';
	import {
		flowHref,
		reportHref,
		runFileHref,
		runHref,
		runsHref,
		testsHref,
		traceHref
	} from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { runTarget } from '#lib/client/run-target.svelte.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { describeFailure, failureOf } from '#lib/shared/failure-text.js';
	import { matchFlow } from '#lib/shared/flow-match.js';
	import { overlaySteps } from '#lib/shared/flow-overlay.js';
	import { duration, kindLabel, LOCATOR_LABEL, statusLabel, when } from '#lib/shared/format.js';
	import { qualityLead, qualitySummary } from '#lib/shared/quality.js';
	import { plainDuration } from '#lib/shared/handover.js';
	import { describeStep } from '#lib/shared/step-text.js';
	import { getSpecSource, getSpecs } from '#lib/remote/specs.remote.js';
	import { getRun, getRuns, startTestRun, watchRunLive } from '#lib/remote/runs.remote.js';

	const nodeTypes = { step: StepNode, terminal: TerminalNode };
	const ROW = 104;
	/** Room below the failed step for the sentence that says why it failed. */
	const WHY = 52;

	const key = $derived(page.url.searchParams.get('key') ?? '');
	const specs = getSpecs();
	const runs = getRuns();

	const active = $derived(runs.current?.active ?? []);
	const runId = $derived(
		page.url.searchParams.get('run') ?? active[0] ?? runs.current?.runs[0]?.id ?? null
	);
	const live = $derived(runId !== null && active.includes(runId));
	// A key is `<spec file>::<title>`. The live view carries the steps of that file's tests only.
	const file = $derived(key.split('::')[0] ?? '');
	const runQuery = $derived(
		runId ? (live ? watchRunLive({ id: runId, file }) : getRun(runId)) : undefined
	);
	const run = $derived(runQuery?.current ?? null);
	// Also resolves a test with a generated title, whose key differs between spec and run.
	const flow = $derived(
		matchFlow(specs.current?.flatMap((f) => f.tests) ?? [], run?.tests ?? [], key)
	);
	const test = $derived(flow.test);
	/** Findings on the whole spec file, such as a missing reviewer; not tied to a step. */
	const specFile = $derived(specs.current?.find((f) => f.file === test?.file));
	const fileIssues = $derived(specFile?.issues ?? []);
	const quality = $derived(test ? qualitySummary(test.issues, lang()) : undefined);
	const kind = $derived(test ? kindLabel(test.surface, specFile?.systemTitle, lang()) : '');
	const runTest = $derived(flow.runTest);
	const source = $derived(test ? getSpecSource(test.file) : undefined);
	const overlay = $derived(test ? overlaySteps(test.steps, runTest) : {});
	/** The failed step and why it failed, in words. */
	const failure = $derived(test && runTest ? failureOf(test, runTest, lang()) : {});

	// The live stream ends with the run; refresh the run list so `active` clears and the picker updates.
	$effect(() => {
		if (live && run && run.status !== 'running') void runs.refresh();
	});

	let selectedId = $state<string | null>(null);
	const selected = $derived(test?.steps.find((s) => s.id === selectedId));
	const selectedOverlay = $derived(selected ? overlay[selected.id] : undefined);
	let error = $state<string | null>(null);

	let nodes = $state.raw<Node[]>([]);
	let edges = $state.raw<Edge[]>([]);

	$effect(() => {
		if (!test) return;
		const steps = test.steps;
		const end = runTest?.status ?? (runTest?.running ? 'running' : undefined);
		const why = view.technical ? undefined : failure.why;
		// The steps below the failed one move down by the room its sentence takes.
		const failedAt = why ? steps.findIndex((s) => s.id === failure.stepId) : -1;
		const y = (i: number) => (i + 1) * ROW + (failedAt >= 0 && i > failedAt ? WHY : 0);
		nodes = [
			{
				id: 'start',
				type: 'terminal',
				position: { x: 0, y: 0 },
				data: { label: test.title, sub: kind },
				draggable: false
			},
			...steps.map((step, i) => ({
				id: step.id,
				type: 'step',
				position: { x: 0, y: y(i) },
				data: { step, overlay: overlay[step.id], why: i === failedAt ? why : undefined },
				selected: step.id === selectedId,
				draggable: false
			})),
			{
				id: 'end',
				type: 'terminal',
				position: { x: 0, y: y(steps.length) },
				data: {
					label: t().flow.end(end ? statusLabel(end, lang()) : undefined),
					sub:
						runTest?.duration === undefined
							? undefined
							: plainDuration(runTest.duration, view.technical, '', lang()) || undefined,
					status: end
				},
				draggable: false
			}
		];
		const ids = ['start', ...steps.map((s) => s.id), 'end'];
		edges = ids.flatMap((src, i) => {
			const target = ids[i + 1];
			if (!target) return [];
			const status = src === 'start' ? (runTest ? 'passed' : undefined) : overlay[src]?.status;
			const next = target === 'end' ? undefined : overlay[target]?.status;
			const edge: Edge = {
				id: `${src}-${target}`,
				source: src,
				target,
				animated: next === 'running',
				style:
					status === 'passed'
						? 'stroke: var(--sapPositiveColor); stroke-width: 2px'
						: status === 'failed'
							? 'stroke: var(--sapNegativeColor); stroke-width: 2px'
							: 'stroke-dasharray: 4 4'
			};
			return [edge];
		});
	});

	const sourceLines = $derived(source?.current?.split('\n') ?? []);
	const highlight = $derived(
		selected
			? { from: selected.line, to: selected.endLine }
			: { from: test?.line ?? 0, to: test?.line ?? 0 }
	);
	let codeEl = $state<HTMLElement | null>(null);
	$effect(() => {
		const line = highlight.from;
		codeEl
			?.querySelector(`[data-line="${line}"]`)
			?.scrollIntoView({ block: 'center', behavior: 'smooth' });
	});

	async function runThis() {
		if (!test) return;
		try {
			const files = [`${test.file}:${test.line}`];
			const where = await runTarget(undefined, { files });
			if (!where) return;
			if ('refused' in where) {
				error = where.refused;
				return;
			}
			const started = await startTestRun({
				files,
				...where,
				headed: view.showBrowser
			});
			// A run that waits in the queue has no page yet: the Results page lists the queue.
			await goto(started.id === undefined ? runsHref() : flowHref(key, started.id), {
				replace: started.id !== undefined
			});
		} catch (e) {
			error = errorMessage(e);
		}
	}

	function pickRun(e: CustomEvent<{ selectedOption: HTMLElement }>) {
		void goto(flowHref(key, e.detail.selectedOption.dataset.id), { replace: true });
	}

	const screenshot = $derived(runTest?.attachments.find((a) => a.contentType.startsWith('image/')));
	const trace = $derived(runTest?.attachments.find((a) => a.name === 'trace'));
</script>

{#if specs.current && !test && (!runId || run || runQuery?.error)}
	<ui5-illustrated-message name="NoSearchResults" title-text={t().flow.gone}>
		<span slot="subtitle"><a href={testsHref()}>{t().flow.back}</a></span>
	</ui5-illustrated-message>
{:else if test}
	<div class="page-head">
		<div>
			<ui5-title level="H3">{test.dynamic && runTest ? runTest.title : test.title}</ui5-title>
			{#if view.technical}
				<div class="muted mono">{test.file}:{test.line}</div>
			{:else}
				<div class="muted">{t().flow.subtitle(!!runTest)}</div>
			{/if}
		</div>
		<ui5-tag hide-state-icon>{kind}</ui5-tag>
		{#if test.dynamic && view.technical}
			<ui5-tag hide-state-icon design="Information">{t().flow.generatedTitle}</ui5-tag>
		{/if}
		<span class="spacer"></span>
		<ui5-label for="run-picker" show-colon>{t().flow.showRun}</ui5-label>
		<ui5-select id="run-picker" onchange={pickRun} style="min-width: 260px">
			{#each runs.current?.runs ?? [] as r (r.id)}
				<ui5-option data-id={r.id} selected={r.id === runId || undefined}>
					{active.includes(r.id) ? `${t().flow.live} · ` : ''}{r.name ? `${r.name} · ` : ''}{when(
						r.startedAt,
						lang()
					)} · {statusLabel(r.status, lang())}
				</ui5-option>
			{/each}
			<!-- The list holds the newest runs only; a run opened from further back still shows. -->
			{#if run && !runs.current?.runs.some((r) => r.id === run.id)}
				<ui5-option data-id={run.id} selected>
					{run.name ? `${run.name} · ` : ''}{when(run.startedAt, lang())} · {statusLabel(
						run.status,
						lang()
					)}
				</ui5-option>
			{/if}
		</ui5-select>
		<ui5-button icon="play" design="Emphasized" onclick={runThis}>
			{t().flow.runThis}
		</ui5-button>
	</div>

	{#if error}
		<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
	{/if}
	{#if runTest?.detailsRemoved}
		<ui5-message-strip design="Information" hide-close-button>
			{t().flow.detailsRemoved}
		</ui5-message-strip>
	{/if}
	{#if run && !runTest}
		<ui5-message-strip design="Information" hide-close-button>
			{t().flow.notInRun}
		</ui5-message-strip>
	{/if}

	<div class="layout" class:plain={!view.technical}>
		<div class="canvas">
			<SvelteFlow
				bind:nodes
				bind:edges
				{nodeTypes}
				fitView
				fitViewOptions={{ maxZoom: 1, padding: 0.15 }}
				nodesDraggable={false}
				nodesConnectable={false}
				elementsSelectable
				minZoom={0.2}
				onnodeclick={({ node }) => (selectedId = node.type === 'step' ? node.id : null)}
				onpaneclick={() => (selectedId = null)}
			>
				<Background gap={20} />
				<Controls showLock={false} />
			</SvelteFlow>
		</div>

		<aside class="side">
			{#if runTest}
				<section>
					<div class="row">
						<StatusTag status={runTest.running ? 'running' : runTest.status} />
						<span class="muted">
							{plainDuration(runTest.duration, view.technical, '', lang())}{runTest.retry
								? t().flow.retry(runTest.retry)
								: ''}
						</span>
						{#if run}<a href={runHref(run.id)}>{t().flow.openRun}</a>{/if}
					</div>
					{#if runTest.error && view.technical}
						<pre class="log">{runTest.error.message}</pre>
					{:else if runTest.error}
						{#if failure.why}<strong class="why">{failure.why}</strong>{/if}
						<span>{t().flow.stoppedRed}</span>
						{#if screenshot && run}
							<a target="_blank" rel="noreferrer" href={runFileHref(run.id, screenshot.path)}>
								<img
									class="shot"
									src={runFileHref(run.id, screenshot.path)}
									alt={t().flow.screen}
								/>
							</a>
						{/if}
						<details>
							<summary>{t().common.showError}</summary>
							<pre class="log">{runTest.error.message}</pre>
						</details>
					{/if}
					{#if screenshot || trace || run?.hasReport}
						<div class="row">
							{#if run?.hasReport && runTest.status}
								<a
									target="_blank"
									rel="noreferrer"
									href={reportHref(run.id, runTest.testId)}
									title={t().common.playwrightResultTitle}
								>
									{t().common.playwrightResult}
								</a>
							{/if}
							{#if trace && run?.hasReport}
								<a target="_blank" rel="noreferrer" href={traceHref(run.id, trace.path)}>
									{t().flow.replay}
								</a>
							{/if}
							{#if screenshot && run}
								<a target="_blank" rel="noreferrer" href={runFileHref(run.id, screenshot.path)}>
									{t().flow.screenshot}
								</a>
							{/if}
						</div>
					{/if}
				</section>
			{/if}

			<section>
				{#if selected}
					<ui5-title level="H5" wrapping-type="Normal">
						{view.technical
							? selected.kind === 'group'
								? selected.value
								: selected.action
							: describeStep(selected, lang())}
					</ui5-title>
					{#if !view.technical}
						{#if selected.hook}
							<span class="muted">{t().flow.hookStep}</span>
						{/if}
						{#if selectedOverlay}
							<div class="row">
								<StatusTag
									status={selectedOverlay.status}
									label={selectedOverlay.status === 'skipped' ? t().flow.notReached : undefined}
								/>
								{#if selectedOverlay.duration !== undefined && plainDuration(selectedOverlay.duration, view.technical)}
									<span class="muted">
										{t().flow.tookStep(
											plainDuration(selectedOverlay.duration, view.technical, '', lang())
										)}
									</span>
								{/if}
							</div>
						{:else}
							<span class="muted">{t().flow.runToSee}</span>
						{/if}
						{#if selectedOverlay?.status === 'failed'}
							{@const why =
								selected.id === failure.stepId
									? failure.why
									: describeFailure(selectedOverlay.error, selected, lang())}
							{#if why}<span>{why}</span>{/if}
						{/if}
					{/if}
					<dl class:hidden={!view.technical}>
						<dt>{t().flow.kind}</dt>
						<dd>{selected.kind}{selected.hook ? ' (beforeEach)' : ''}</dd>
						{#if selected.locator}
							<dt>{t().flow.locator}</dt>
							<dd>
								<span class="mono">{selected.locator.display}</span><br />
								<span class="muted">
									{LOCATOR_LABEL[selected.locator.kind]}{selected.locator.helper
										? t().flow.via(selected.locator.helper)
										: ''}
								</span>
							</dd>
						{/if}
						{#if selected.value !== undefined}
							<dt>{t().flow.value}</dt>
							<dd class="mono">{selected.value}</dd>
						{/if}
						<dt>{t().flow.lines}</dt>
						<dd>
							{selected.line}{selected.endLine !== selected.line ? `–${selected.endLine}` : ''}
						</dd>
						{#if selectedOverlay}
							<dt>{t().common.result}</dt>
							<dd>
								<StatusTag status={selectedOverlay.status} />
								{duration(selectedOverlay.duration, lang())}
							</dd>
							{#if selectedOverlay.calls.length}
								<dt>{t().flow.calls}</dt>
								<dd>
									<ul class="calls">
										{#each selectedOverlay.calls as c, i (i)}<li class="mono">{c}</li>{/each}
									</ul>
								</dd>
							{/if}
						{/if}
					</dl>
					{#each selected.issues as issue, i (i)}
						<ui5-message-strip
							design={issue.severity === 'error'
								? 'Negative'
								: issue.severity === 'warning'
									? 'Critical'
									: 'Information'}
							hide-close-button
						>
							{#if view.technical}
								<strong>{issue.rule}</strong>: {issueText(issue, lang())}
							{:else}
								<strong>{qualityLead(issue.severity, lang())}:</strong>
								{issueText(issue, lang())}
							{/if}
						</ui5-message-strip>
					{/each}
				{:else}
					<span class="muted">
						{view.technical ? t().flow.clickTechnical : t().flow.click}
					</span>
					{#each fileIssues as issue (issue.rule + issue.line)}
						<ui5-message-strip design="Critical" hide-close-button>
							{view.technical ? t().common.line(issue.line) : ''}{issueText(issue, lang())}
						</ui5-message-strip>
					{/each}
					{#if quality}
						<ui5-message-strip
							design={quality.worst === 'error'
								? 'Negative'
								: quality.worst === 'warning'
									? 'Critical'
									: 'Information'}
							hide-close-button
						>
							{t().flow.quality(quality.counts, quality.what)}
							<QualityHelp />
						</ui5-message-strip>
					{/if}
				{/if}
			</section>

			{#if view.technical}
				<section class="code" bind:this={codeEl}>
					{#each sourceLines as text, i (i)}
						{@const n = i + 1}
						<div class="line" class:hl={n >= highlight.from && n <= highlight.to} data-line={n}>
							<span class="no">{n}</span><span class="txt">{text || ' '}</span>
						</div>
					{/each}
				</section>
			{/if}
		</aside>
	</div>
{/if}

<style>
	.layout {
		display: grid;
		/* The flow is one 300px column; the source next to it is what needs the width. */
		grid-template-columns: minmax(360px, 1fr) minmax(420px, 1fr);
		gap: 1rem;
		height: calc(100vh - 11rem);
		min-height: 480px;
	}
	/* Without the source there is little next to the steps, so they get the room. */
	.layout.plain {
		grid-template-columns: minmax(360px, 1fr) minmax(280px, 26rem);
	}
	.hidden {
		display: none;
	}
	.why {
		overflow-wrap: anywhere;
	}
	.shot {
		display: block;
		max-width: 100%;
		max-height: 14rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
		margin-bottom: 0.5rem;
	}
	.canvas {
		border: 1px solid var(--sapGroup_ContentBorderColor, #d9d9d9);
		border-radius: 0.75rem;
		overflow: hidden;
		background: var(--sapGroup_ContentBackground, #fff);
		/* Svelte Flow brings its own light and dark colours; keep its canvas on the theme's surface. */
		--xy-background-color: var(--sapGroup_ContentBackground);
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-height: 0;
	}
	.side section {
		background: var(--sapGroup_ContentBackground, #fff);
		border: 1px solid var(--sapGroup_ContentBorderColor, #d9d9d9);
		border-radius: 0.75rem;
		padding: 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	/* The error must not push the step details and the source out of the panel. */
	.side pre.log {
		max-height: 11rem;
	}
	.side ui5-message-strip {
		margin-bottom: 0;
	}
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.25rem 0.75rem;
		margin: 0;
		font-size: 0.8125rem;
	}
	dt {
		color: var(--sapContent_LabelColor);
	}
	dd {
		margin: 0;
		word-break: break-word;
	}
	.calls {
		margin: 0;
		padding-left: 1rem;
	}
	.code {
		flex: 1;
		min-height: 160px;
		overflow: auto;
		font-family: var(--sapContent_MonospaceFontFamily, ui-monospace, monospace);
		font-size: 0.75rem;
		tab-size: 2;
		gap: 0 !important;
		padding: 0.5rem 0 !important;
	}
	.line {
		display: flex;
		white-space: pre;
	}
	.line.hl {
		background: color-mix(in srgb, var(--sapSelectedColor, #0064d9) 14%, transparent);
	}
	.no {
		width: 2.5rem;
		flex: none;
		text-align: right;
		padding-right: 0.75rem;
		color: var(--sapContent_LabelColor);
		user-select: none;
	}
	@media (max-width: 1000px) {
		.layout,
		.layout.plain {
			grid-template-columns: minmax(0, 1fr);
			height: auto;
		}
		.canvas {
			height: 70vh;
		}
		.code {
			max-height: 60vh;
		}
	}
</style>
