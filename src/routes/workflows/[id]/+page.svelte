<script lang="ts">
	import { page } from '$app/state';
	import GeneratedReview from '#lib/components/GeneratedReview.svelte';
	import HealerPanel from '#lib/components/HealerPanel.svelte';
	import Markdown from '#lib/components/Markdown.svelte';
	import PlanEditor from '#lib/components/PlanEditor.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import StatusTag from '#lib/components/StatusTag.svelte';
	import { recorderHref, runHref, workflowsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t } from '#lib/client/view.svelte.js';
	import { duration, when } from '#lib/shared/format.js';
	import { getPlan, getPlanner, getPlanning, stopPlanner } from '#lib/remote/planner.remote.js';
	import { getRuns } from '#lib/remote/runs.remote.js';
	import { getEnvStatus } from '#lib/remote/specs.remote.js';
	import {
		approveWorkflowPlan,
		cancelWorkflowNow,
		finishWorkflowAsItIs,
		finishWorkflowRecording,
		getWorkflow,
		getWorkflowTestData,
		leaveWorkflowQueue,
		recordWorkflowTests,
		runWorkflowRepair,
		runWorkflowTestAgain,
		runWorkflowTests,
		sendWorkflowBack,
		writeWorkflowTests
	} from '#lib/remote/workflow.remote.js';
	import type { PlannerState } from '#lib/shared/types.js';
	import { workflowTitle } from '#lib/shared/workflow.js';

	/**
	 * One workflow: its steps, what the planner does or did, the approval of its plan, and its
	 * tests. The person reads the plan here, corrects it, approves it, or sends it back with a
	 * comment; then they let the generator write the tests, which they read here too, or record
	 * them. Where the run of the tests failed, the healer looks at a failed test here, and its
	 * repair is read and run here.
	 */
	const id = $derived(page.params.id ?? '');
	const found = $derived(getWorkflow(id));
	const workflow = $derived(found.current);
	const env = getEnvStatus();

	const planning = $derived(workflow?.session ? getPlanning(workflow.session) : null);
	const session = $derived(planning?.current?.state);
	const working = $derived(workflow?.step === 'planning');

	// The generator's session, once it writes the tests of the approved plan.
	const generating = $derived(
		workflow?.tests?.session ? getPlanning(workflow.tests.session) : null
	);
	const written = $derived(generating?.current?.state);
	const writing = $derived(workflow?.step === 'writing');
	/** The planner or the generator starts for it when its turn has come. */
	const queued = $derived(workflow?.step === 'queued');
	const planner = getPlanner();
	const generator = $derived(planner.current?.generator);
	/** The run of the tests, while it is going: its result is read again until it has ended. */
	const running = $derived(
		workflow?.tests?.run?.status === 'running' ||
			(workflow?.tests?.failed ?? []).some((test) => test.repair?.status === 'running')
	);
	/** The tests that failed in the run, while the workflow waits for their repair. */
	const failed = $derived(workflow?.step === 'repair' ? (workflow.tests?.failed ?? []) : []);
	const runs = getRuns();

	// The plan as it is now: what a person approves or sends back is this text, by its hash.
	const toRead = $derived(workflow?.plan ? getPlan(workflow.plan) : null);
	const plan = $derived(toRead?.current ?? null);
	/** No plan to read, as the server said: not a plan that is still being fetched. */
	const noPlan = $derived(!workflow?.plan || toRead?.current === null);
	let readHash = $state<string | null>(null);
	const readPlan = $derived(readHash !== null && readHash === plan?.hash);

	// Between the approval and the tests: the test data the plan names, and what of it is there.
	// While the person records, the generator can still be asked: the same holds there.
	const choosing = $derived(
		(workflow?.step === 'approved' || workflow?.step === 'recording') &&
			workflow.approved?.current === true
	);
	const data = $derived(choosing ? getWorkflowTestData(id) : null);
	const testData = $derived(data?.current ?? null);
	const DATA_DESIGN = {
		there: 'Positive',
		missing: 'Negative',
		wrong: 'Negative',
		unknown: 'Critical',
		lookup: 'Information'
	} as const;

	let note = $state('');
	let error = $state<string | null>(null);
	let acting = $state(false);

	const system = $derived(
		env.current?.systems.find((s) => s.id === workflow?.system)?.title ?? workflow?.system
	);
	const application = $derived([system, workflow?.address].filter(Boolean).join(' · '));

	/** The four steps, and which of them is done or the one to act on. */
	const steps = $derived.by(() => {
		const step = workflow?.step;
		const approved =
			step === 'approved' ||
			step === 'writing' ||
			step === 'reading' ||
			step === 'recording' ||
			step === 'testing' ||
			step === 'repair' ||
			step === 'done' ||
			// The generator waits for its turn: the plan is approved.
			(step === 'queued' && workflow?.queued?.kind === 'write');
		const waits =
			step === 'testing' || step === 'repair' || (approved && workflow?.approved?.current);
		const tests = step === 'done' ? 'done' : waits ? 'now' : 'later';
		return [
			{ name: t().workflows.steps.source, state: 'done' },
			{ name: t().workflows.steps.plan, state: approved || step === 'review' ? 'done' : 'now' },
			{
				name: t().workflows.steps.approval,
				state: approved ? 'done' : step === 'review' ? 'now' : 'later'
			},
			{ name: t().workflows.steps.tests, state: step === 'done' ? 'done' : tests }
		];
	});

	// While the planner or the generator works or waits for its turn, or the tests run: what it
	// does, and the step once it has ended. The plan is read again then, because the planner has
	// replaced it.
	$effect(() => {
		if (!working && !writing && !running && !queued) return;
		const watched = { found, planning, generating, toRead };
		const timer = setInterval(() => {
			void watched.found.refresh();
			void watched.planning?.refresh();
			void watched.generating?.refresh();
		}, 2000);
		return () => {
			clearInterval(timer);
			void watched.planning?.refresh();
			void watched.generating?.refresh();
			void watched.toRead?.refresh();
			void planner.refresh();
			// A run that has ended no longer keeps the healer's buttons busy.
			void runs.refresh();
		};
	});

	const elapsed = (state: PlannerState) =>
		Date.parse(state.finishedAt ?? new Date().toISOString()) - Date.parse(state.startedAt);

	/** One decision of the person; what the page shows is read again whatever came of it. */
	async function act(decide: () => Promise<unknown>) {
		error = null;
		acting = true;
		try {
			await decide();
			readHash = null;
		} catch (e) {
			error = errorMessage(e);
			// A refusal may be about test data that has changed since the page read it.
			await Promise.all([found.refresh(), toRead?.refresh(), data?.refresh()]);
		} finally {
			acting = false;
		}
	}
	const approve = () => act(() => approveWorkflowPlan({ id, read: true, hash: readHash ?? '' }));
	const sendBack = () =>
		act(async () => {
			await sendWorkflowBack({ id, note, ...(plan ? { hash: plan.hash } : {}) });
			note = '';
		});
	const cancel = () => act(() => cancelWorkflowNow(id));
	const leave = () => act(() => leaveWorkflowQueue(id));
	const stop = (which: string) => act(() => stopPlanner(which));
	const write = () => act(() => writeWorkflowTests(id));
	const record = () => act(() => recordWorkflowTests(id));
	const finish = () => act(() => finishWorkflowRecording(id));
	const close = () => act(() => finishWorkflowAsItIs(id));
	const again = (testId: string) => act(() => runWorkflowTestAgain({ id, testId }));
	/**
	 * Whether the plan can still be approved or sent back: not while its tests are written or wait
	 * to be read, or done.
	 */
	const deciding = $derived(
		workflow?.step !== 'cancelled' &&
			workflow?.step !== 'queued' &&
			workflow?.step !== 'writing' &&
			workflow?.step !== 'reading' &&
			workflow?.step !== 'testing' &&
			workflow?.step !== 'repair' &&
			workflow?.step !== 'done'
	);

	/** What the person told the planner, each time they sent the plan back. */
	const sentBack = $derived((workflow?.rounds ?? []).filter((round) => round.note));
</script>

<div class="page-head">
	<ui5-title level="H2">{workflow ? workflowTitle(workflow) : t().workflows.title}</ui5-title>
	<span class="spacer"></span>
	<a href={workflowsHref()}>{t().workflows.all}</a>
</div>

{#snippet testDataBlock()}
	{#if testData && (testData.needs.length > 0 || testData.catalog)}
		<div class="test-data" data-ready={testData.ready}>
			<ui5-title level="H5" size="H5">{t().workflows.testData.title}</ui5-title>
			<ul>
				{#each testData.needs as need (need.key)}
					<li>
						<code>{need.key}</code>
						{#if need.known}
							<ui5-tag design={DATA_DESIGN[need.values]}>
								{t().workflows.testData[need.values]}
							</ui5-tag>
						{:else}
							<ui5-tag design="Negative">{t().workflows.testData.proposed}</ui5-tag>
						{/if}
						{#if need.description}<span class="muted">{need.description}</span>{/if}
					</li>
				{/each}
			</ul>
			{#if testData.catalog}
				<ui5-message-strip design="Negative" hide-close-button data-catalog={testData.catalog}>
					{testData.catalog === 'broken'
						? t().workflows.testData.catalogBroken
						: t().workflows.testData.catalogUnavailable}
				</ui5-message-strip>
			{:else if testData.ready}
				<ui5-message-strip design="Positive" hide-close-button>
					{t().workflows.testData.ready}
				</ui5-message-strip>
			{:else}
				<ui5-message-strip design="Critical" hide-close-button>
					{t().workflows.testData.gaps}
					{#if testData.file === 'none'}
						{workflow?.system
							? t().workflows.testData.noFile
							: t().workflows.testData.noFileNoSystem}
					{:else}
						{testData.own ? t().workflows.testData.ownFile : t().workflows.testData.sharedFile}
					{/if}
					{#if testData.file === 'unreadable'}{t().workflows.testData.unreadable}{/if}
					{#if testData.file === 'invalid'}{t().workflows.testData.invalid}{/if}
					{#if testData.needs.some((need) => need.known && need.values !== 'there' && need.values !== 'lookup')}
						{t().workflows.testData.howValues}
					{/if}
					{#if testData.needs.some((need) => !need.known)}
						{t().workflows.testData.howKey}
					{/if}
				</ui5-message-strip>
			{/if}
			<div class="row">
				<ui5-button disabled={acting || undefined} onclick={() => data?.refresh()}>
					{t().workflows.testData.again}
				</ui5-button>
			</div>
		</div>
	{/if}
{/snippet}

{#snippet sessionView(
	state: PlannerState,
	reportHtml: string | null,
	live: boolean,
	byGenerator: boolean
)}
	<div class="row">
		{#if live}
			<ui5-busy-indicator active size="S"></ui5-busy-indicator>
			<span class="muted">{t().ai.working(duration(elapsed(state), lang()))}</span>
			<span class="spacer"></span>
			<ui5-button
				design="Transparent"
				icon="stop"
				disabled={acting || undefined}
				onclick={() => stop(state.id)}
			>
				{t().planner.stop(byGenerator)}
			</ui5-button>
		{:else}
			<span class="muted">
				{t().ai.after(t().ai.status[state.status], duration(elapsed(state), lang()), state.costUsd)}
			</span>
		{/if}
	</div>
	{#if live}
		<span class="muted">
			{byGenerator ? t().workflows.writingNow : t().workflows.planningNow}
		</span>
	{/if}
	{#if state.error}
		<ui5-message-strip design="Negative" hide-close-button>{state.error}</ui5-message-strip>
	{/if}
	{#if state.report}
		<div class="report"><Markdown html={reportHtml} text={state.report} /></div>
	{/if}
	{#if state.activity.length}
		<details open={live || undefined}>
			<summary>{t().planner.did(byGenerator, state.activity.length)}</summary>
			<ol class="activity">
				{#each state.activity as line, n (n)}<li>{line}</li>{/each}
			</ol>
		</details>
	{/if}
{/snippet}

{#if found.current === undefined}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if !workflow}
	<ui5-message-strip design="Critical" hide-close-button>
		{t().workflows.notFound}
	</ui5-message-strip>
{:else}
	<ol class="steps" data-step={workflow.step}>
		{#each steps as step (step.name)}
			<li class={step.state} aria-current={step.state === 'now' ? 'step' : undefined}>
				{step.name}
			</li>
		{/each}
	</ol>

	{#if error}
		<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
	{/if}
	{#if queued && workflow.queued}
		<ui5-message-strip design="Information" hide-close-button data-queued={workflow.queued.ahead}>
			{t().workflows.queuedNow(workflow.queued.kind === 'write', workflow.queued.ahead)}
		</ui5-message-strip>
		<div class="row">
			<ui5-button disabled={acting || undefined} onclick={leave}>
				{t().workflows.leaveQueue}
			</ui5-button>
		</div>
	{:else if workflow.problem}
		<ui5-message-strip design="Negative" hide-close-button data-queue-problem>
			{t().workflows.notStarted(workflow.problem)}
		</ui5-message-strip>
	{/if}

	<ui5-card class="part">
		<ui5-card-header
			slot="header"
			title-text={t().workflows.steps.source}
			subtitle-text={t().workflows.sources[workflow.source]}
		></ui5-card-header>
		<div class="card-body">
			{#if application}
				<div><span class="muted">{t().workflows.application}:</span> {application}</div>
			{/if}
			{#if workflow.goal}<p class="text">{workflow.goal}</p>{/if}
			<span class="muted">
				{t().workflows.startedBy(when(workflow.createdAt, lang()), workflow.createdBy)}
			</span>
		</div>
	</ui5-card>

	<ui5-card class="part">
		<ui5-card-header slot="header" title-text={t().workflows.steps.plan}></ui5-card-header>
		<div class="card-body">
			{#if session}{@render sessionView(
					session,
					planning?.current?.reportHtml ?? null,
					working,
					false
				)}{/if}
			{#if sentBack.length > 0}
				<div>
					<strong>{t().workflows.sentBack}</strong>
					<ul class="rounds">
						{#each sentBack as round (round.session)}
							<li>
								<span class="muted">{t().workflows.round(when(round.at, lang()), round.by)}</span>
								<p class="text">{round.note}</p>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			{#if (workflow.step === 'stopped' || workflow.step === 'unstarted') && noPlan}
				<ui5-message-strip design="Critical" hide-close-button>
					{workflow.step === 'unstarted' ? t().workflows.unstarted : t().workflows.stoppedNoPlan}
				</ui5-message-strip>
				<ui5-textarea
					value={note}
					rows={2}
					maxlength={4000}
					accessible-name={t().workflows.hint}
					placeholder={t().workflows.hint}
					oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
						(note = e.currentTarget.value)}
				></ui5-textarea>
				<div class="row">
					<ui5-button
						design="Emphasized"
						icon="ai"
						disabled={acting || undefined}
						onclick={sendBack}
					>
						{workflow.step === 'unstarted' ? t().workflows.startFirst : t().workflows.startAgain}
					</ui5-button>
				</div>
			{/if}
		</div>
	</ui5-card>

	{#if workflow.plan && plan && !working}
		<ui5-card class="part" data-approval>
			<ui5-card-header slot="header" title-text={t().workflows.steps.approval}></ui5-card-header>
			<div class="card-body">
				{#if workflow.step === 'stopped'}
					<ui5-message-strip design="Critical" hide-close-button>
						{t().workflows.stoppedPlan}
					</ui5-message-strip>
				{:else if workflow.approved}
					<ui5-message-strip
						design={workflow.approved.current ? 'Positive' : 'Critical'}
						hide-close-button
					>
						{t().workflows.approvedBy(when(workflow.approved.at, lang()), workflow.approved.by)}
						{#if !workflow.approved.current}{t().workflows.changedSince}{/if}
					</ui5-message-strip>
				{:else if workflow.step === 'review'}
					<ui5-message-strip design="Information" hide-close-button>
						{t().workflows.toApprove}
					</ui5-message-strip>
				{/if}

				<PlanEditor name={workflow.plan} mark={workflow.plan} />

				{#if deciding}
					{#if !workflow.approved?.current}
						<div class="row">
							<ui5-checkbox
								text={t().workflows.readTick}
								checked={readPlan || undefined}
								onchange={(e: Event) =>
									(readHash = (e.target as HTMLInputElement).checked ? plan.hash : null)}
							></ui5-checkbox>
							<ui5-button
								design="Emphasized"
								icon="accept"
								disabled={!readPlan || acting || undefined}
								onclick={approve}
							>
								{t().workflows.approve}
							</ui5-button>
						</div>
					{/if}
					<ui5-label for="workflow-change" show-colon>{t().workflows.change}</ui5-label>
					<ui5-textarea
						id="workflow-change"
						value={note}
						rows={2}
						maxlength={4000}
						placeholder={t().workflows.changePlaceholder}
						oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
							(note = e.currentTarget.value)}
					></ui5-textarea>
					<div class="row">
						<ui5-button icon="ai" disabled={!note.trim() || acting || undefined} onclick={sendBack}>
							{t().workflows.sendBack}
						</ui5-button>
						<span class="muted">{t().workflows.sendBackHint}</span>
					</div>
				{/if}
			</div>
		</ui5-card>
	{/if}

	{#if workflow.plan && !queued && (workflow.step === 'cancelled' ? workflow.tests?.session : workflow.tests || (workflow.step === 'approved' && workflow.approved?.current))}
		<ui5-card class="part" data-tests={workflow.step}>
			<ui5-card-header slot="header" title-text={t().workflows.steps.tests}></ui5-card-header>
			<div class="card-body">
				{#if workflow.step === 'approved'}
					{#if workflow.tests?.ended}
						<ui5-message-strip design="Critical" hide-close-button>
							{workflow.tests.ended === 'discarded'
								? t().workflows.endedDiscarded
								: t().workflows.endedNothing}
						</ui5-message-strip>
						{#if written}{@render sessionView(
								written,
								generating?.current?.reportHtml ?? null,
								false,
								true
							)}{/if}
					{/if}
					{#if !workflow.approved?.current}
						<span class="muted">{t().workflows.changedSince}</span>
					{:else}
						{@render testDataBlock()}
						<span>{t().workflows.nextHint}</span>
						{#if generator?.problem}
							<ui5-message-strip design="Critical" hide-close-button>
								{generator.problem}
								{#if !generator.on}<SettingsLink ask={t().planner.askAdmin} />{/if}
							</ui5-message-strip>
						{/if}
						<div class="row">
							<ui5-button
								design="Emphasized"
								icon="ai"
								disabled={acting || !!generator?.problem || testData?.ready === false || undefined}
								onclick={write}
							>
								{t().workflows.write}
							</ui5-button>
							<ui5-button disabled={acting || undefined} onclick={record}>
								{t().workflows.record}
							</ui5-button>
						</div>
					{/if}
				{:else if workflow.step === 'writing'}
					{#if written}{@render sessionView(
							written,
							generating?.current?.reportHtml ?? null,
							true,
							true
						)}{/if}
				{:else if workflow.step === 'reading' && workflow.tests?.session}
					<ui5-message-strip design="Information" hide-close-button>
						{t().workflows.toRead}
					</ui5-message-strip>
					{#if written}{@render sessionView(
							written,
							generating?.current?.reportHtml ?? null,
							false,
							true
						)}{/if}
					<GeneratedReview
						id={workflow.tests.session}
						run={(read) => runWorkflowTests({ id, read })}
						onsettled={() => found.refresh()}
					/>
				{:else if workflow.step === 'recording'}
					<span>{t().workflows.recordingNow}</span>
					<div class="row links">
						<a href={recorderHref()}>{t().workflows.openRecorder}</a>
					</div>
					{@render testDataBlock()}
					<div class="row">
						<ui5-button
							design="Emphasized"
							icon="accept"
							disabled={acting || undefined}
							onclick={finish}
						>
							{t().workflows.recorded}
						</ui5-button>
						<ui5-button
							icon="ai"
							disabled={acting || !!generator?.problem || testData?.ready === false || undefined}
							onclick={write}
						>
							{t().workflows.writeInstead}
						</ui5-button>
					</div>
				{:else if workflow.step === 'repair' && workflow.tests?.run}
					<ui5-message-strip design="Critical" hide-close-button>
						{t().workflows.repairNow}
					</ui5-message-strip>
					<div class="row" data-run={workflow.tests.run.status}>
						<a href={runHref(workflow.tests.run.id)}>{t().workflows.theRun}</a>
						<StatusTag status={workflow.tests.run.status} />
					</div>
					<strong>{t().workflows.failedTests}</strong>
					<ul class="rounds">
						{#each failed as test (test.testId)}
							<li data-failed={test.testId} data-settled={test.settled}>
								<div class="row">
									<span>{test.title}</span>
									{#if test.repair}
										<a href={runHref(test.repair.run)}>{t().workflows.repairRun}</a>
										<StatusTag status={test.repair.status} />
									{/if}
								</div>
								{#if test.settled}
									<span class="muted">{t().workflows.repairPassed}</span>
								{:else if test.repair?.status === 'running'}
									<span class="muted">{t().workflows.repairRunning}</span>
								{:else}
									<HealerPanel
										runId={test.at.run}
										testId={test.at.testId}
										runActive={!!runs.current?.active.length}
										run={async () => {
											await runWorkflowRepair({ id, testId: test.testId });
										}}
									/>
									<div class="row">
										<ui5-button
											design="Transparent"
											icon="refresh"
											disabled={acting || !!runs.current?.active.length || undefined}
											onclick={() => again(test.testId)}
										>
											{t().workflows.runAgain}
										</ui5-button>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
					<div class="row">
						<ui5-button disabled={acting || undefined} onclick={close}>
							{t().workflows.finishAsItIs}
						</ui5-button>
					</div>
				{:else if workflow.step === 'testing' && workflow.tests?.run}
					<ui5-message-strip design="Information" hide-close-button>
						{t().workflows.testingNow}
					</ui5-message-strip>
					<div class="row" data-run={workflow.tests.run.status}>
						<a href={runHref(workflow.tests.run.id)}>{t().workflows.theRun}</a>
						<StatusTag status={workflow.tests.run.status} />
					</div>
				{:else if workflow.step === 'done' && workflow.finished}
					<ui5-message-strip design="Positive" hide-close-button>
						{t().workflows.finishedBy(when(workflow.finished.at, lang()), workflow.finished.by)}
						{#if workflow.tests?.way === 'record'}
							{t().workflows.doneRecorded}
						{:else if workflow.tests?.run}
							{t().workflows.doneRun}
						{:else}
							{t().workflows.doneKept}
						{/if}
					</ui5-message-strip>
					{#if workflow.tests?.run}
						<div class="row" data-run={workflow.tests.run.status}>
							<a href={runHref(workflow.tests.run.id)}>{t().workflows.theRun}</a>
							<StatusTag status={workflow.tests.run.status} />
						</div>
						{#if workflow.closed}
							<span class="muted" data-closed>
								{t().workflows.closedBy(when(workflow.closed.at, lang()), workflow.closed.by)}
							</span>
						{/if}
						{#if workflow.tests.failed?.every((test) => test.settled)}
							<span class="muted" data-repaired>{t().workflows.allRepaired}</span>
						{:else if workflow.tests.run.status === 'failed'}
							<span class="muted">{t().workflows.runFailed}</span>
						{/if}
					{/if}
					{#if workflow.tests?.session}<GeneratedReview id={workflow.tests.session} />{/if}
				{:else if workflow.step === 'cancelled' && workflow.tests?.session}
					<!-- Tests the generator wrote stay to be read or discarded, whatever became of the workflow. -->
					<GeneratedReview id={workflow.tests.session} onsettled={() => found.refresh()} />
				{/if}
			</div>
		</ui5-card>
	{/if}

	{#if workflow.step === 'cancelled'}
		<ui5-message-strip design="Information" hide-close-button>
			{t().workflows.wasCancelled}
		</ui5-message-strip>
	{:else if workflow.step !== 'done' && workflow.step !== 'repair' && workflow.step !== 'testing'}
		<div class="row">
			<ui5-button design="Negative" disabled={acting || undefined} onclick={cancel}>
				{t().workflows.cancel}
			</ui5-button>
		</div>
	{/if}
{/if}

<style>
	.test-data {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.test-data ul {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.test-data li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.25rem 0.5rem;
	}
	.steps {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 0 0 1rem;
		padding: 0;
		list-style: none;
		counter-reset: step;
	}
	.steps li {
		counter-increment: step;
		padding: 0.25rem 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 1rem;
		color: var(--sapContent_LabelColor);
	}
	.steps li::before {
		content: counter(step) '. ';
	}
	.steps li.done {
		border-color: var(--sapPositiveColor);
		color: var(--sapTextColor);
	}
	.steps li.now {
		border-color: var(--sapInformativeColor);
		color: var(--sapTextColor);
		font-weight: bold;
	}
	.part {
		max-width: 60rem;
		margin-bottom: 1rem;
	}
	.part .card-body {
		padding-top: 0.5rem;
	}
	.part ui5-textarea {
		width: 100%;
	}
	.spacer {
		flex: 1;
	}
	.text {
		margin: 0;
		white-space: pre-wrap;
	}
	.report {
		margin: 0;
		padding: 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
		font-size: var(--sapFontSize);
	}
	.activity {
		margin: 0;
		padding-left: 1.5rem;
		font-size: 0.8125rem;
	}
	.rounds {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
	}
	.links {
		gap: 0.25rem 1.5rem;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
	}
</style>
