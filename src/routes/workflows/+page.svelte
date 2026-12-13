<script lang="ts">
	import { goto } from '$app/navigation';
	import PlanEditor from '#lib/components/PlanEditor.svelte';
	import Sentence from '#lib/components/Sentence.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { octaneHref, processesHref, uftHref, workflowHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { when } from '#lib/shared/format.js';
	import { getPlan, getPlanner } from '#lib/remote/planner.remote.js';
	import { getEnvStatus } from '#lib/remote/specs.remote.js';
	import { getWorkflows, startWorkflowFrom } from '#lib/remote/workflow.remote.js';
	import {
		sourceOfPlan,
		WORKFLOW_SOURCES,
		workflowTitle,
		workflowWait,
		type WorkflowSource,
		type WorkflowStep
	} from '#lib/shared/workflow.js';

	/**
	 * The workflows, and the form that starts one: choose where the test case comes from (an
	 * address, a description, or a plan an import wrote), and the planner starts on it.
	 */
	const workflows = getWorkflows();
	const planner = getPlanner();
	const env = getEnvStatus();

	/** Without sign-in: an application anyone can open, given by its address. */
	const NO_SIGN_IN = '';
	const systems = $derived(env.current?.systems ?? []);

	let source = $state<WorkflowSource>('address');
	let system = $state(NO_SIGN_IN);
	let address = $state('');
	let goal = $state('');
	let error = $state<string | null>(null);
	let starting = $state(false);

	const fromPlan = $derived(source !== 'address' && source !== 'description');
	/** The plans of the chosen source, by the name their import gave them. */
	const plans = $derived(
		fromPlan ? (planner.current?.plans ?? []).filter((name) => sourceOfPlan(name) === source) : []
	);
	let chosenPlan = $state<string | null>(null);
	const plan = $derived(
		chosenPlan !== null && plans.includes(chosenPlan) ? chosenPlan : (plans[0] ?? '')
	);
	// The plan as it is now, to read here: what counts as read is this text, by its hash.
	const toRead = $derived(plan ? getPlan(plan) : null);
	const planRead = $derived(toRead?.current ?? null);
	let readHash = $state<string | null>(null);
	const readPlan = $derived(readHash !== null && readHash === planRead?.hash);

	const on = $derived(planner.current?.on);
	const problem = $derived(planner.current?.problem);
	const busy = $derived(!!planner.current?.wait);
	const somewhere = $derived(system !== NO_SIGN_IN || !!address.trim());
	const ready = $derived.by(() => {
		if (source === 'address') return !!address.trim();
		if (source === 'description') return somewhere && !!goal.trim();
		return somewhere && readPlan;
	});

	function onSource(e: CustomEvent<{ selectedOption: HTMLElement }>) {
		const chosen = WORKFLOW_SOURCES.find((one) => one === e.detail.selectedOption.dataset.value);
		source = chosen ?? 'address';
		readHash = null;
	}

	// The list and the start button, while a planner works: the step of a workflow changes when
	// it ends.
	const waiting = $derived(
		busy ||
			(workflows.current ?? []).some(
				(one) => one.step === 'planning' || one.step === 'queued' || one.step === 'testing'
			)
	);
	$effect(() => {
		if (!waiting) return;
		const timer = setInterval(() => {
			void workflows.refresh();
			void planner.refresh();
		}, 3000);
		return () => {
			clearInterval(timer);
		};
	});

	async function start() {
		error = null;
		starting = true;
		try {
			const application = {
				...(system === NO_SIGN_IN ? {} : { system }),
				...(address.trim() ? { address: address.trim() } : {}),
				goal
			};
			const { id } = await startWorkflowFrom(
				source === 'address' || source === 'description'
					? { source, ...application }
					: { source: 'plan', ...application, plan, read: true, hash: readHash ?? '' }
			);
			await goto(workflowHref(id));
		} catch (e) {
			error = errorMessage(e);
			// The plan as it is now, to read again: it may have been replaced since.
			await toRead?.refresh();
		} finally {
			starting = false;
		}
	}

	const DESIGN: Record<WorkflowStep, string> = {
		queued: 'Information',
		planning: 'Information',
		review: 'Critical',
		unstarted: 'Critical',
		stopped: 'Negative',
		approved: 'Critical',
		writing: 'Information',
		reading: 'Critical',
		recording: 'Critical',
		testing: 'Information',
		repair: 'Negative',
		done: 'Positive',
		cancelled: 'Neutral'
	};
</script>

<div class="page-head">
	<ui5-title level="H2">{t().workflows.title}</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{t().workflows.intro}
	{#if view.technical}<Sentence text={t().workflows.introTechnical} />{/if}
</ui5-message-strip>

{#if problem}
	<ui5-message-strip design="Critical" hide-close-button>
		{problem}
		{#if !on}<SettingsLink ask={t().planner.askAdmin} />{/if}
	</ui5-message-strip>
{/if}

<ui5-card
	class="form-card"
	data-assistant-state={planner.current ? (on ? 'on' : 'off') : 'loading'}
>
	<ui5-card-header slot="header" title-text={t().workflows.start}></ui5-card-header>
	<div class="form">
		<ui5-label for="workflow-source" show-colon>{t().workflows.source}</ui5-label>
		<ui5-select id="workflow-source" onchange={onSource}>
			{#each WORKFLOW_SOURCES as one (one)}
				<ui5-option data-value={one} selected={source === one || undefined}>
					{t().workflows.sources[one]}
				</ui5-option>
			{/each}
		</ui5-select>

		{#if fromPlan}
			<ui5-label for="workflow-plan" show-colon required>{t().planner.plan}</ui5-label>
			{#if plans.length > 0}
				<ui5-select
					id="workflow-plan"
					onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
						chosenPlan = e.detail.selectedOption.dataset.value ?? null;
						readHash = null;
					}}
				>
					{#each plans as name (name)}
						<ui5-option data-value={name} selected={plan === name || undefined}>{name}</ui5-option>
					{/each}
				</ui5-select>
			{:else}
				<span class="muted" data-no-plans>
					{#if source === 'octane'}
						{t().workflows.noPlans.octane}
						<a href={octaneHref()}>{t().workflows.bringIn.octane}</a>
					{:else if source === 'uft'}
						{t().workflows.noPlans.uft}
						<a href={uftHref()}>{t().workflows.bringIn.uft}</a>
					{:else if source === 'signavio'}
						{t().workflows.noPlans.signavio}
						<a href={processesHref()}>{t().workflows.bringIn.signavio}</a>
					{:else}
						{t().workflows.noPlans.plan}
					{/if}
				</span>
			{/if}
		{/if}

		<ui5-label for="workflow-system" show-colon>{t().planner.application}</ui5-label>
		<ui5-select
			id="workflow-system"
			onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
				(system = e.detail.selectedOption.dataset.value ?? NO_SIGN_IN)}
		>
			<ui5-option data-value={NO_SIGN_IN} selected={system === NO_SIGN_IN || undefined}>
				{t().planner.noSignIn}
			</ui5-option>
			{#each systems as s (s.id)}
				<ui5-option data-value={s.id} selected={system === s.id || undefined}>
					{t().planner.signedIn(s.title)}
				</ui5-option>
			{/each}
		</ui5-select>

		<ui5-label
			for="workflow-address"
			show-colon
			required={source === 'address' || system === NO_SIGN_IN || undefined}
		>
			{t().planner.address}
		</ui5-label>
		<ui5-input
			id="workflow-address"
			value={address}
			placeholder={source === 'address' || system === NO_SIGN_IN
				? 'https://…'
				: t().planner.addressOptional}
			oninput={(e: Event & { currentTarget: HTMLInputElement }) =>
				(address = e.currentTarget.value)}
		></ui5-input>

		<ui5-label for="workflow-goal" show-colon required={source === 'description' || undefined}>
			{#if source === 'description'}
				{t().planner.process}
			{:else if fromPlan}
				{t().planner.notes}
			{:else}
				{t().workflows.goal}
			{/if}
		</ui5-label>
		<ui5-textarea
			id="workflow-goal"
			value={goal}
			rows={source === 'description' ? 4 : 2}
			maxlength={4000}
			placeholder={source === 'description'
				? t().planner.processPlaceholder
				: fromPlan
					? t().planner.notesPlaceholder
					: t().workflows.goalPlaceholder}
			oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
				(goal = e.currentTarget.value)}
		></ui5-textarea>

		{#if source === 'address' && !goal.trim()}
			<span></span>
			<span class="muted">{t().workflows.fromAddress}</span>
		{/if}

		{#if fromPlan && planRead}
			<span></span>
			<div class="to-read">
				{#if planRead.imported}
					<ui5-message-strip design="Critical" hide-close-button>
						{t().planner.imported}
					</ui5-message-strip>
				{/if}
				<PlanEditor name={plan} mark={plan} />
			</div>
			<span></span>
			<ui5-checkbox
				text={t().planner.readToComplete}
				checked={readPlan || undefined}
				onchange={(e: Event) =>
					(readHash = (e.target as HTMLInputElement).checked ? planRead.hash : null)}
			></ui5-checkbox>
		{/if}

		<span></span>
		<div class="row">
			<ui5-button
				design="Emphasized"
				icon="ai"
				onclick={start}
				disabled={!ready || starting || !!problem || undefined}
			>
				{t().workflows.begin}
			</ui5-button>
			{#if busy}<span class="muted">{t().workflows.willQueue}</span>{/if}
		</div>
	</div>
</ui5-card>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}

{#if !workflows.current}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if workflows.current.length === 0}
	<ui5-illustrated-message name="NoData" title-text={t().workflows.none}>
		<span slot="subtitle">{t().workflows.noneHint}</span>
	</ui5-illustrated-message>
{:else}
	<ui5-table>
		<ui5-table-header-row slot="headerRow">
			<ui5-table-header-cell min-width="200px">{t().workflows.what}</ui5-table-header-cell>
			<ui5-table-header-cell width="9rem">{t().workflows.source}</ui5-table-header-cell>
			<ui5-table-header-cell width="14rem">{t().workflows.stands}</ui5-table-header-cell>
			<ui5-table-header-cell width="14rem">{t().workflows.started}</ui5-table-header-cell>
		</ui5-table-header-row>
		{#each workflows.current as one (one.id)}
			{@const wait = workflowWait(one)}
			<ui5-table-row data-workflow={one.id}>
				<ui5-table-cell>
					<a href={workflowHref(one.id)}>{workflowTitle(one)}</a>
				</ui5-table-cell>
				<ui5-table-cell>{t().workflows.sourceShort[one.source]}</ui5-table-cell>
				<ui5-table-cell>
					<div>
						<ui5-tag design={DESIGN[one.step]} hide-state-icon>
							{t().workflows.step[one.step]}
						</ui5-tag>
						{#if wait}<div class="muted" data-wait={wait}>{t().workflows.waits[wait]}</div>{/if}
					</div>
				</ui5-table-cell>
				<ui5-table-cell>
					<div>
						{when(one.createdAt, lang())}
						{#if one.createdBy}<div class="muted">{one.createdBy}</div>{/if}
					</div>
				</ui5-table-cell>
			</ui5-table-row>
		{/each}
	</ui5-table>
{/if}

<style>
	.form-card {
		max-width: 60rem;
		margin: 1rem 0;
	}
	.form {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: 0.75rem 1rem;
		align-items: center;
		padding: 1rem;
	}
	.form ui5-input,
	.form ui5-textarea {
		width: 100%;
	}
	.form ui5-select {
		justify-self: start;
		min-width: 16rem;
	}
	.to-read {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 0;
	}
	@media (max-width: 600px) {
		.form {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.25rem;
		}
	}
</style>
