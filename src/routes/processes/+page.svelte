<script lang="ts">
	import '@xyflow/svelte/dist/style.css';
	import { Background, Controls, SvelteFlow, type Edge, type Node } from '@xyflow/svelte';
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import LaneNode from '#lib/components/process/LaneNode.svelte';
	import ProcessNode from '#lib/components/process/ProcessNode.svelte';
	import { flowHref, processesHref, recorderHref, signavioHref } from '#lib/client/links.js';
	import { errorMessage, runAndOpen } from '#lib/client/run-actions.js';
	import { getRuns } from '#lib/remote/runs.remote.js';
	import { view } from '#lib/client/view.svelte.js';
	import {
		getImportedProcess,
		getImportedProcesses,
		getProcessPlan,
		getSignavioCoverage,
		writePlanOfProcess
	} from '#lib/remote/signavio.remote.js';
	import { getSpecs } from '#lib/remote/specs.remote.js';
	import { when } from '#lib/shared/format.js';
	import { planName } from '#lib/shared/imported.js';
	import { isInternal } from '#lib/shared/internal.js';
	import { processPaths } from '#lib/shared/process-paths.js';
	import {
		coverageTally,
		testsOfProcess,
		layoutProcess,
		stepState,
		type StepState
	} from '#lib/shared/process-view.js';
	import {
		STEP_KIND_LABEL,
		stepFacts,
		stepTitle,
		type LinkedTest,
		type ProcessPlanResult
	} from '#lib/shared/signavio.js';

	const nodeTypes = { step: ProcessNode, lane: LaneNode };

	const imported = getImportedProcesses();
	const coverage = getSignavioCoverage();
	const specs = getSpecs();

	// The process on show: the one the address names, or the first imported one.
	const chosen = $derived(page.url.searchParams.get('process'));
	const current = $derived(
		imported.current?.find((p) => p.model.id === chosen) ?? imported.current?.[0]
	);
	const detail = $derived(current ? getImportedProcess(current.model.id) : undefined);
	const outline = $derived(detail?.current?.outline);
	const covered = $derived(current ? coverage.current?.processes[current.model.id] : undefined);
	const testsByStep = $derived(new Map((covered?.steps ?? []).map((s) => [s.step, s.tests])));
	const layout = $derived(outline ? layoutProcess(outline) : undefined);

	let selectedId = $state<string | null>(null);
	const selected = $derived(outline?.steps.find((s) => s.id === selectedId));
	const selectedTests = $derived(selected ? (testsByStep.get(selected.id) ?? []) : []);

	let nodes = $state.raw<Node[]>([]);
	let edges = $state.raw<Edge[]>([]);

	// Svelte Flow keeps the nodes it draws as bound state, so they are set from the layout here.
	$effect(() => {
		if (!outline || !layout) {
			nodes = [];
			edges = [];
			return;
		}
		const placed = new Map(layout.steps.map((s) => [s.id, s]));
		nodes = [
			...layout.lanes.map((lane, index) => ({
				id: `lane:${index}`,
				type: 'lane',
				position: { x: 0, y: lane.y },
				data: { name: lane.name, width: layout.width, height: lane.height },
				draggable: false,
				selectable: false,
				focusable: false,
				zIndex: -1
			})),
			...outline.steps.map((step) => ({
				id: step.id,
				type: 'step',
				position: { x: placed.get(step.id)?.x ?? 0, y: placed.get(step.id)?.y ?? 0 },
				data: {
					step,
					title: stepTitle(step),
					state: stepState(step, testsByStep.get(step.id) ?? []),
					tests: testsByStep.get(step.id)?.length ?? 0
				},
				// Kept when the drawing is built again; a change of selection does not build it again.
				selected: step.id === untrack(() => selectedId),
				draggable: false
			}))
		];
		edges = outline.steps.flatMap((step) =>
			step.next
				.filter(({ to }) => placed.has(to))
				// Two connections between the same steps (two conditions) are two lines.
				.map(({ to, label }, index) => ({
					id: `${step.id}>${to}#${index}`,
					source: step.id,
					target: to,
					type: 'smoothstep',
					label
				}))
		);
	});

	// The plan written from the process on show, and how many scenarios its diagram gives.
	const plan = $derived(current ? getProcessPlan(current.model.id) : undefined);
	const scenarios = $derived(outline ? processPaths(outline).paths.length : 0);
	let writing = $state(false);
	let written = $state.raw<{ model: string; result?: ProcessPlanResult; error?: string }>();

	async function writePlan(model: string, replace: boolean) {
		if (
			replace &&
			!confirm(
				'Write the plan again from the diagram? What was added to it by hand or by the planner is lost.'
			)
		)
			return;
		writing = true;
		try {
			written = { model, result: await writePlanOfProcess({ model, replace }) };
		} catch (e) {
			written = { model, error: errorMessage(e) };
		} finally {
			writing = false;
		}
	}

	// Running the tests linked to the process on show, or to the step selected in it. The server
	// reads the links again when the run starts.
	const runs = getRuns();
	const running = $derived(!!runs.current?.active);
	const processTests = $derived(testsOfProcess(covered).length);
	let runError = $state<string | null>(null);
	async function run(model: string, step?: string) {
		runError = await runAndOpen({ process: step === undefined ? { model } : { model, step } });
	}

	function show(model: string) {
		runError = null;
		selectedId = null;
		void goto(processesHref(model));
	}

	const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

	const STATE_TEXT: Record<StepState, string> = {
		passed: 'Every test linked to this step passed in its latest run.',
		failed: 'A test linked to this step did not pass in its latest run.',
		open: 'A test linked to this step has not run yet.',
		gap: 'No test is linked to this task.',
		plain: 'No test is linked to this step.'
	};

	// The tests that name no process, so that none disappears from the picture.
	const unlinked = $derived(
		(specs.current ?? [])
			.filter((f) => view.technical || !isInternal(f.file))
			.flatMap((f) => f.tests)
			.filter((t) => !t.covers || t.covers.length === 0)
	);
</script>

{#snippet testLine(test: LinkedTest)}
	<li>
		<ui5-link href={flowHref(test.key)} tooltip={test.file}>{test.title}</ui5-link>
		<StatusTag status={test.status} />
	</li>
{/snippet}

<div class="page-head">
	<ui5-title level="H2">Processes</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		The processes imported from Signavio, drawn by the app from their steps and connections (not
		with the positions of Signavio's editor). A step shows the tests whose annotation of type
		"signavio" names its BPMN ID, with each test's latest result. The line to copy for a step is on
		the <a href={signavioHref()}>Processes from Signavio</a> page.
	{:else}
		Which steps of a process have a test, and how those tests went last time. The processes come
		from <a href={signavioHref()}>Signavio</a>; a task marked "No test" is a gap.
	{/if}
</ui5-message-strip>

{#if imported.error}
	<ui5-message-strip design="Negative" hide-close-button>
		{errorMessage(imported.error)}
	</ui5-message-strip>
{:else if !imported.current}
	<ui5-busy-indicator active></ui5-busy-indicator>
{:else if imported.current.length === 0}
	<ui5-illustrated-message
		name="NoData"
		title-text="No process imported yet"
		subtitle-text="Import the processes you test from Signavio; they show up here with their steps."
	>
		<ui5-button design="Emphasized" onclick={() => goto(signavioHref())}>
			Open Processes from Signavio
		</ui5-button>
	</ui5-illustrated-message>
{:else}
	<ui5-card class="block">
		<div class="card-body">
			<ui5-table accessible-name="Imported processes">
				<ui5-table-header-row slot="headerRow">
					<ui5-table-header-cell min-width="16rem">Process</ui5-table-header-cell>
					<ui5-table-header-cell min-width="12rem">Tasks with a test</ui5-table-header-cell>
					<ui5-table-header-cell min-width="12rem">Latest results</ui5-table-header-cell>
					<ui5-table-header-cell min-width="10rem">Imported</ui5-table-header-cell>
				</ui5-table-header-row>
				{#each imported.current as stored (stored.model.id)}
					{@const tests = coverage.current?.processes[stored.model.id]}
					{@const results = coverageTally(tests)}
					<ui5-table-row>
						<ui5-table-cell>
							<ui5-button
								design={stored.model.id === current?.model.id ? 'Emphasized' : 'Default'}
								accessible-name="Show {stored.model.name}"
								onclick={() => show(stored.model.id)}
							>
								{stored.model.name}
							</ui5-button>
						</ui5-table-cell>
						<ui5-table-cell>
							<div>
								{tests?.tasks ?? 0} of {stored.tasks}
								{#if stored.tasks > (tests?.tasks ?? 0)}
									<ui5-tag design="Critical">
										{count(stored.tasks - (tests?.tasks ?? 0), 'gap', 'gaps')}
									</ui5-tag>
								{/if}
							</div>
						</ui5-table-cell>
						<ui5-table-cell>
							{#if results.tests === 0}
								<span class="muted">No test linked</span>
							{:else if results.failed > 0}
								<ui5-tag design="Negative">
									{count(results.failed, 'test', 'tests')} failed
								</ui5-tag>
							{:else if results.open > 0}
								<ui5-tag design="Information">
									{count(results.open, 'test', 'tests')} not run yet
								</ui5-tag>
							{:else}
								<ui5-tag design="Positive">All passed</ui5-tag>
							{/if}
						</ui5-table-cell>
						<ui5-table-cell>
							Revision {stored.model.revision ?? '–'}, {when(stored.importedAt)}
						</ui5-table-cell>
					</ui5-table-row>
				{/each}
			</ui5-table>
		</div>
	</ui5-card>

	{#if current}
		<div class="row legend" aria-label="What the colours mean">
			<ui5-title level="H4">{current.model.name}</ui5-title>
			<ui5-tag design="Positive">Passed</ui5-tag>
			<ui5-tag design="Negative">Failed</ui5-tag>
			<ui5-tag design="Information">Not run yet</ui5-tag>
			<ui5-tag design="Critical">No test</ui5-tag>
			<ui5-link href={current.model.link} target="_blank">Open in Signavio</ui5-link>
			<ui5-button
				design="Emphasized"
				icon="play"
				disabled={running || processTests === 0 || undefined}
				tooltip={processTests === 0
					? 'No test is linked to this process yet'
					: 'Runs every test linked to this process or to one of its steps'}
				onclick={() => run(current.model.id)}
			>
				Run its {count(processTests, 'test', 'tests')}
			</ui5-button>
		</div>
		{#if runError}
			<ui5-message-strip design="Negative" onclose={() => (runError = null)}>
				{runError}
			</ui5-message-strip>
		{/if}

		<div class="row plan">
			{#if plan?.current}
				<span>
					Plan: <span class="mono">sap-tests/{plan.current}</span>
				</span>
				<ui5-link href={recorderHref('plan', planName(plan.current))}>
					Let the planner complete this plan
				</ui5-link>
				<ui5-link href={recorderHref('write', planName(plan.current))}>
					Write tests from this plan
				</ui5-link>
				<ui5-button
					design="Transparent"
					disabled={writing || !outline || undefined}
					tooltip="For admins: replaces the plan with one written from the diagram as it is imported now"
					onclick={() => writePlan(current.model.id, true)}
				>
					Write plan again
				</ui5-button>
			{:else}
				<ui5-button
					disabled={writing || !outline || !plan || plan.current === undefined || undefined}
					onclick={() => writePlan(current.model.id, false)}
				>
					Write plan
				</ui5-button>
				<span class="muted">
					A plan to start from in sap-tests/specs: {count(scenarios, 'scenario', 'scenarios')}, one
					per path through the diagram, with the tasks as steps. Screens, data and expected results
					are added by exploring the system.
				</span>
			{/if}
		</div>
		{#if written?.model === current.model.id}
			{#if written.error}
				<ui5-message-strip design="Negative" hide-close-button>{written.error}</ui5-message-strip>
			{:else if written.result}
				<ui5-message-strip
					design={written.result.outcome === 'kept' ? 'Critical' : 'Positive'}
					hide-close-button
				>
					{#if written.result.outcome === 'kept'}
						The plan is there already and was kept: sap-tests/{written.result.file}.
					{:else}
						{written.result.outcome === 'replaced' ? 'Replaced' : 'Wrote'}
						sap-tests/{written.result.file} with {count(
							written.result.scenarios,
							'scenario',
							'scenarios'
						)}. Its steps are the diagram's tasks: read it and add what the system shows before
						tests are written from it.
					{/if}
				</ui5-message-strip>
			{/if}
		{/if}

		{#if detail?.error}
			<ui5-message-strip design="Negative" hide-close-button>
				{errorMessage(detail.error)}
			</ui5-message-strip>
		{:else}
			<div class="layout" style:--canvas="{Math.max(layout ? layout.height + 140 : 0, 340)}px">
				<div class="canvas">
					{#key current.model.id}
						<SvelteFlow
							bind:nodes
							bind:edges
							{nodeTypes}
							fitView
							fitViewOptions={{ maxZoom: 1, padding: 0.1 }}
							nodesDraggable={false}
							nodesConnectable={false}
							elementsSelectable
							minZoom={0.1}
							onselectionchange={({ nodes: chosenNodes }) =>
								(selectedId = chosenNodes.find((n) => n.type === 'step')?.id ?? null)}
						>
							<Background gap={20} />
							<Controls showLock={false} />
						</SvelteFlow>
					{/key}
				</div>

				<aside class="side">
					<section>
						{#if selected}
							<ui5-title level="H5">{stepTitle(selected)}</ui5-title>
							<span class="muted">
								{STEP_KIND_LABEL[selected.kind]}{selected.lane ? ` · ${selected.lane}` : ''}
							</span>
							{#if view.technical}<span class="muted mono">{selected.id}</span>{/if}
							{#if selected.details}
								{@const facts = stepFacts(selected.details)}
								{#if selected.details.documentation}
									<p class="described">{selected.details.documentation}</p>
								{/if}
								{#if facts.length > 0}
									<dl class="facts">
										{#each facts as fact, index (index)}
											<dt class={{ mono: fact.technical }}>{fact.label}</dt>
											<dd>{fact.value}</dd>
										{/each}
									</dl>
								{/if}
							{/if}
							<p>{STATE_TEXT[stepState(selected, selectedTests)]}</p>
							{#if selectedTests.length > 0}
								<ul class="tests">
									{#each selectedTests as test (`${test.key}:${test.line}`)}
										{@render testLine(test)}
									{/each}
								</ul>
								<ui5-button
									icon="play"
									disabled={running || undefined}
									onclick={() => run(current.model.id, selected.id)}
								>
									Run {selectedTests.length === 1 ? 'this test' : 'these tests'}
								</ui5-button>
							{:else}
								<span class="muted">
									To link a test, copy the step's line on the
									<a href={signavioHref()}>Processes from Signavio</a> page into the test.
								</span>
							{/if}
						{:else}
							<ui5-title level="H5">Steps</ui5-title>
							<span class="muted">
								Select a step to see its tests.
								{count(current.tasks, 'task', 'tasks')}, {covered?.tasks ?? 0} with a test.
							</span>
						{/if}
					</section>
					{#if covered && covered.whole.length > 0}
						<section>
							<ui5-title level="H5">Tests for the process as a whole</ui5-title>
							<ul class="tests">
								{#each covered.whole as test (`${test.key}:${test.line}`)}
									{@render testLine(test)}
								{/each}
							</ul>
						</section>
					{/if}
					{#if covered && covered.lost.length > 0}
						<section>
							<ui5-title level="H5">Links to steps the process does not have</ui5-title>
							<ul class="tests">
								{#each covered.lost.flatMap((l) => l.tests) as test, index (index)}
									{@render testLine(test)}
								{/each}
							</ul>
						</section>
					{/if}
				</aside>
			</div>
		{/if}
	{/if}
{/if}

{#if coverage.current && coverage.current.elsewhere.length > 0}
	<ui5-message-strip design="Critical" hide-close-button>
		Tests are linked to a process that is not imported, so they show on no drawing:
		<ul class="tests">
			{#each coverage.current.elsewhere.flatMap((e) => e.tests) as test, index (index)}
				{@render testLine(test)}
			{/each}
		</ul>
		Import the process on the<a href={signavioHref()}>Processes from Signavio</a> page, or correct the
		link in the test.
	</ui5-message-strip>
{/if}

{#if specs.current && unlinked.length > 0}
	<ui5-panel
		class="block"
		collapsed
		header-text="{count(unlinked.length, 'test names', 'tests name')} no process"
	>
		<ul class="tests">
			{#each unlinked as test (`${test.key}:${test.line}`)}
				<li>
					<ui5-link href={flowHref(test.key)} tooltip={test.file}>
						{test.titlePath.join(' › ')}
					</ui5-link>
					<span class="muted">{test.file}</span>
				</li>
			{/each}
		</ul>
	</ui5-panel>
{/if}

<style>
	.block {
		margin-bottom: 1rem;
	}
	.legend {
		margin: 0.5rem 0;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(360px, 1fr) minmax(260px, 24rem);
		gap: 1rem;
		/* As high as the diagram needs at full size, and never more than the window leaves. */
		height: min(var(--canvas), calc(100vh - 12rem));
		min-height: 340px;
		margin-bottom: 1rem;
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
		overflow: auto;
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
	.side p {
		margin: 0;
	}
	/* What people wrote in Signavio: their line breaks are kept. */
	.described {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.facts {
		margin: 0;
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.25rem 0.75rem;
	}
	.facts dt {
		color: var(--sapContent_LabelColor);
	}
	.facts dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.tests {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}
	.tests li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
	}
	@media (max-width: 900px) {
		.layout {
			grid-template-columns: 1fr;
			height: auto;
		}
		.canvas {
			height: 60vh;
		}
	}
</style>
