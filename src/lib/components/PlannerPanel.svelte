<script lang="ts">
	import { goto } from '$app/navigation';
	import PlanEditor from '#lib/components/PlanEditor.svelte';
	import SettingsLink from '#lib/components/SettingsLink.svelte';
	import { recorderHref, runHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { view } from '#lib/client/view.svelte.js';
	import { duration, when } from '#lib/shared/format.js';
	import {
		discardGeneratedTests,
		getPlan,
		getPlanner,
		getPlanning,
		keepGeneratedTests,
		runGeneratedTests,
		startGenerator,
		startPlanner,
		stopPlanner
	} from '#lib/remote/planner.remote.js';
	import { askForReview } from '#lib/remote/review.remote.js';
	import { getEnvStatus } from '#lib/remote/specs.remote.js';
	import { askedText } from '#lib/shared/review-text.js';
	import type { GeneratorRuns } from '#lib/shared/types.js';

	/**
	 * `plan`, the planner: describe a business process, and the AI explores the application in a
	 * browser of its own and writes a test plan to sap-tests/specs for a person to review. It writes
	 * no code. `write`, the generator: it walks through a plan a person has read and writes its
	 * tests, which run only after a person has read them too. `plan` preselects a plan: for the
	 * generator the one to write from, for the planner one to start from and complete. `session`
	 * shows that session first (a review waiting on Home links to it).
	 */
	let {
		kind,
		plan: wanted = null,
		session: wantedSession = null
	}: { kind: 'plan' | 'write'; plan?: string | null; session?: string | null } = $props();
	const writing = $derived(kind === 'write');
	const who = $derived(writing ? 'generator' : 'planner');

	const planner = getPlanner();
	const env = getEnvStatus();

	/** Without sign-in: an application anyone can open, given by its address. */
	const NO_SIGN_IN = '';
	const systems = $derived(env.current?.systems ?? []);
	let system = $state(NO_SIGN_IN);
	let address = $state('');
	let flow = $state('');
	let error = $state<string | null>(null);

	// A plan of sap-tests/specs: the one the generator writes from, with the scenarios of it, or
	// one the planner starts from. Either way the person has read it.
	const plans = $derived(planner.current?.plans ?? []);
	/** For the planner: no plan, it starts from the description alone. */
	const NO_PLAN = '';
	let chosenPlan = $state<string | null>(null);
	const plan = $derived.by(() => {
		if (chosenPlan !== null && (plans.includes(chosenPlan) || (!writing && chosenPlan === NO_PLAN)))
			return chosenPlan;
		if (wanted && plans.includes(wanted)) return wanted;
		return writing ? (plans[0] ?? '') : NO_PLAN;
	});
	let scenarios = $state('');
	// The plan as it is now, to read here: what counts as read is this text, by its hash.
	const toRead = $derived(plan ? getPlan(plan) : null);
	const planRead = $derived(toRead?.current ?? null);
	/** The hash of the plan text the person ticked as read; another text is not read. */
	let readHash = $state<string | null>(null);
	const readPlan = $derived(readHash !== null && readHash === planRead?.hash);

	/** The sessions of this assistant; the list holds the planner's and the generator's. */
	const sessions = $derived(
		(planner.current?.sessions ?? []).filter((s) => (s.kind ?? 'plan') === kind)
	);
	const problem = $derived(writing ? planner.current?.generator.problem : planner.current?.problem);
	const on = $derived(writing ? planner.current?.generator.on : planner.current?.on);

	/** The session shown: the one picked, else the one at work, else the newest. */
	let picked = $state<string | null>(null);
	const shown = $derived(
		picked ??
			sessions.find((s) => s.id === wantedSession)?.id ??
			sessions.find((s) => s.id === planner.current?.active)?.id ??
			sessions[0]?.id ??
			null
	);
	const planning = $derived(shown ? getPlanning(shown) : null);
	const session = $derived(planning?.current?.state);
	const working = $derived(session?.status === 'running');
	const busy = $derived(!!planner.current?.active);
	const ready = $derived(
		(plan ? readPlan : !writing && !!flow.trim()) && (system !== NO_SIGN_IN || !!address.trim())
	);
	/** Which assistant holds the one session there can be. */
	const busyWho = $derived(
		(planner.current?.sessions ?? []).find((s) => s.id === planner.current?.active)?.kind ===
			'write'
			? 'generator'
			: 'planner'
	);

	// The session shown, while it works.
	$effect(() => {
		if (!working || !planning) return;
		const watched = planning;
		const t = setInterval(() => {
			void watched.refresh();
		}, 2000);
		return () => {
			clearInterval(t);
			void planner.refresh();
		};
	});
	// The start button and the list, while any session works: also one that is not shown.
	$effect(() => {
		if (!busy) return;
		const t = setInterval(() => {
			void planner.refresh();
		}, 3000);
		return () => {
			clearInterval(t);
		};
	});

	async function start() {
		error = null;
		try {
			const where = {
				...(system === NO_SIGN_IN ? {} : { system }),
				...(address.trim() ? { address: address.trim() } : {})
			};
			const { id } = writing
				? await startGenerator({
						...where,
						plan,
						...(scenarios.trim() ? { scenarios: scenarios.trim() } : {}),
						read: true,
						hash: readHash ?? ''
					})
				: await startPlanner({
						...where,
						flow,
						...(plan ? { from: { plan, read: true as const, hash: readHash ?? '' } } : {})
					});
			picked = id;
			readHash = null;
		} catch (e) {
			error = errorMessage(e);
			// The plan as it is now, to read again: it may have been replaced since.
			await toRead?.refresh();
		}
	}
	async function stop() {
		if (!session) return;
		try {
			await stopPlanner(session.id);
		} catch (e) {
			error = errorMessage(e);
		}
	}

	// The tests a generator session wrote, and what a person does with them after reading.
	const tests = $derived(planning?.current?.tests ?? []);
	const unread = $derived(tests.filter((t) => t.unread && t.code !== null));
	let reviewing = $state(false);
	let notice = $state<string | null>(null);

	async function review(action: 'run' | 'keep' | 'discard') {
		if (!session) return;
		reviewing = true;
		error = null;
		notice = null;
		try {
			// What counts as read is the code this page shows, by its hash.
			const read = Object.fromEntries(tests.flatMap((t) => (t.hash ? [[t.file, t.hash]] : [])));
			if (action === 'run') {
				const { id } = await runGeneratedTests({ id: session.id, read });
				await goto(runHref(id));
			} else if (action === 'keep') await keepGeneratedTests({ id: session.id, read });
			else {
				const { kept } = await discardGeneratedTests(session.id);
				if (kept.length > 0)
					notice = `Kept, because changed since the generator wrote it: ${kept.join(', ')}`;
			}
		} catch (e) {
			error = errorMessage(e);
			// The tests as they are now, to read again.
			await planning?.refresh();
		} finally {
			reviewing = false;
		}
	}
	/** Whether a test that passed failed with its last expected value changed (can-fail.ts). */
	function canFailText(ran: GeneratorRuns) {
		if (ran.canFail === undefined) return '';
		return ran.canFail
			? ', and failed when its last expected value was changed'
			: `, but it passed with the expected value in line ${ran.canFailLine} changed too: that assertion checks nothing`;
	}
	/** What the generator's own runs of a test showed, beside its file name. */
	function ranText(ran: GeneratorRuns | undefined) {
		if (ran === undefined) return '';
		if (ran.changed) return ' · written again after the generator ran it: this code has not run';
		const runs = ran.runs > 1 ? ` (${ran.runs} runs)` : '';
		return ` · ${ran.last ?? 'not finished'} in the generator's own run${runs}${canFailText(ran)}`;
	}
	/** What became of the tests once they were read, and who read them, with sign-in on. */
	function reviewText(outcome: 'run' | 'kept' | 'discarded', by: string | undefined) {
		if (outcome === 'discarded') return 'These tests were discarded.';
		const reader = by ?? 'You';
		return outcome === 'run'
			? `${reader} read these tests and ran them.`
			: `${reader} read these tests and kept them.`;
	}
	/** Who asked for a review of the tests while they are unread. */
	const asked = $derived(planning?.current?.asked ?? null);
	async function ask() {
		if (!session) return;
		reviewing = true;
		error = null;
		try {
			await askForReview({ runId: session.id, testId: 'generated' });
			await planning?.refresh();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			reviewing = false;
		}
	}

	const elapsed = $derived(
		session
			? Date.parse(session.finishedAt ?? new Date().toISOString()) - Date.parse(session.startedAt)
			: 0
	);
	const statusText = {
		running: 'working',
		finished: 'finished',
		failed: 'did not finish',
		stopped: 'stopped'
	};
</script>

{#snippet planToRead(confirmation: string)}
	{#if planRead}
		<span></span>
		<div class="to-read">
			{#if planRead.imported}
				<ui5-message-strip design="Critical" hide-close-button>
					This plan was imported (from Octane, UFT or Signavio): its text is what the source held,
					not what a planner session or you wrote. Read it for lines that are no test steps.
				</ui5-message-strip>
			{/if}
			<PlanEditor name={plan} mark={plan} />
		</div>
	{/if}

	<span></span>
	<ui5-checkbox
		text={confirmation}
		checked={readPlan || undefined}
		disabled={!planRead || undefined}
		onchange={(e: Event) =>
			(readHash = (e.target as HTMLInputElement).checked ? (planRead?.hash ?? null) : null)}
	></ui5-checkbox>
{/snippet}

<ui5-message-strip design="Information" hide-close-button>
	{#if writing}
		Choose a plan you have read and corrected, and the AI generator walks through its scenarios in
		the application, in a browser of its own, and writes one test for each. Where the app can keep a
		test inside a boundary of the operating system (on macOS, for an application without sign-in),
		the generator runs each test there and corrects it, and the app checks that a test which passed
		fails when its last expected value is changed; elsewhere nothing runs. Either way someone who
		reads test code reads them first, and until then they do not run in this app.
		{#if view.technical}
			The generator is the agent of
			<span class="mono">.claude/agents/playwright-test-generator.md</span>; its tests go to
			<span class="mono">sap-tests/tests</span>.
		{/if}
	{:else}
		Describe a business process, and the AI planner clicks through the application in a browser of
		its own and writes a test plan: the scenarios, their steps and what to check. It writes no test
		code. You read the plan and correct it before a test is written from it. It can also start from
		a plan that is there, for example one written from a Signavio process, and complete it.
		{#if view.technical}
			The planner is the agent of
			<span class="mono">.claude/agents/playwright-test-planner.md</span>; its plans go to
			<span class="mono">sap-tests/specs</span>.
		{/if}
	{/if}
</ui5-message-strip>

{#if problem}
	<ui5-message-strip design="Critical" hide-close-button>
		{problem}
		{#if !on}<SettingsLink ask="Ask an admin to turn it on." />{/if}
	</ui5-message-strip>
{/if}

<!-- Whether the assistant is on, once the server has said so: before that the page looks the same
either way, and the e2e test waits for this before it checks that no "off" message shows. -->
<ui5-card
	class="form-card"
	data-assistant-state={planner.current ? (on ? 'on' : 'off') : 'loading'}
>
	<div class="form">
		{#if writing}
			<ui5-label for="write-plan" show-colon required>Plan</ui5-label>
			{#if plans.length > 0}
				<ui5-select
					id="write-plan"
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
				<span class="muted">
					There is no plan in sap-tests/specs yet.
					<a href={recorderHref('plan')}>Let the AI plan one</a>
				</span>
			{/if}
		{:else if plans.length > 0}
			<ui5-label for="plan-from" show-colon>Start from</ui5-label>
			<ui5-select
				id="plan-from"
				onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
					chosenPlan = e.detail.selectedOption.dataset.value ?? NO_PLAN;
					readHash = null;
				}}
			>
				<ui5-option data-value={NO_PLAN} selected={plan === NO_PLAN || undefined}>
					A description of the business process
				</ui5-option>
				{#each plans as name (name)}
					<ui5-option data-value={name} selected={plan === name || undefined}>
						The plan {name}
					</ui5-option>
				{/each}
			</ui5-select>
		{/if}

		<ui5-label for="plan-system" show-colon>Application</ui5-label>
		<ui5-select
			id="plan-system"
			onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
				(system = e.detail.selectedOption.dataset.value ?? NO_SIGN_IN)}
		>
			<ui5-option data-value={NO_SIGN_IN} selected={system === NO_SIGN_IN || undefined}>
				A page without sign-in
			</ui5-option>
			{#each systems as s (s.id)}
				<ui5-option data-value={s.id} selected={system === s.id || undefined}>
					{s.title} (signed in)
				</ui5-option>
			{/each}
		</ui5-select>

		<ui5-label for="plan-address" show-colon required={system === NO_SIGN_IN || undefined}>
			Address
		</ui5-label>
		<ui5-input
			id="plan-address"
			value={address}
			placeholder={system === NO_SIGN_IN
				? 'https://…'
				: 'Optional: the page of the system to start from'}
			oninput={(e: Event & { currentTarget: HTMLInputElement }) =>
				(address = e.currentTarget.value)}
		></ui5-input>

		{#if writing}
			<ui5-label for="write-scenarios" show-colon>Scenarios</ui5-label>
			<ui5-textarea
				id="write-scenarios"
				value={scenarios}
				rows={2}
				maxlength={2000}
				placeholder="Optional: which scenarios of the plan, for example 1.1 and 1.3. Empty: all of them"
				oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
					(scenarios = e.currentTarget.value)}
			></ui5-textarea>

			{@render planToRead(
				'I have read this plan, as shown here, and corrected what was wrong or missing'
			)}
		{:else}
			<ui5-label for="plan-flow" show-colon required={!plan || undefined}>
				{plan ? 'Notes for the planner' : 'Business process'}
			</ui5-label>
			<ui5-textarea
				id="plan-flow"
				value={flow}
				rows={plan ? 2 : 4}
				maxlength={4000}
				placeholder={plan
					? 'Optional: what the plan does not say, for example which customer and material to use'
					: 'For example: add a product to the cart, change its quantity and check out as a guest'}
				oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
					(flow = e.currentTarget.value)}
			></ui5-textarea>
			{#if plan}
				{@render planToRead(
					'I have read this plan, as shown here. The planner replaces it with the plan it completes'
				)}
			{/if}
		{/if}

		<span></span>
		<div class="row">
			<ui5-button
				design="Emphasized"
				icon="ai"
				onclick={start}
				disabled={!ready || busy || !!problem || undefined}
			>
				{writing ? 'Write the tests' : 'Plan the tests'}
			</ui5-button>
			{#if busy}<span class="muted">The {busyWho} is working.</span>{/if}
		</div>
	</div>
</ui5-card>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if notice}
	<ui5-message-strip design="Information" onclose={() => (notice = null)}>
		{notice}
	</ui5-message-strip>
{/if}

{#if session}
	<ui5-card class="session">
		<div class="body">
			<div class="row">
				<ui5-title level="H5">{session.target}</ui5-title>
				{#if working}
					<ui5-busy-indicator active size="S"></ui5-busy-indicator>
					<span class="muted">working · {duration(elapsed)}</span>
					<span class="spacer"></span>
					<ui5-button design="Transparent" icon="stop" onclick={stop}>Stop the {who}</ui5-button>
				{:else}
					<span class="muted">
						{statusText[session.status]} after {duration(elapsed)}{session.costUsd !== undefined
							? ` · about $${session.costUsd.toFixed(2)}`
							: ''}
					</span>
				{/if}
			</div>
			<p class="flow">{session.flow}</p>

			{#if session.error}
				<ui5-message-strip design="Negative" hide-close-button>{session.error}</ui5-message-strip>
			{/if}

			{#if session.report}
				<pre class="report">{session.report}</pre>
			{/if}

			{#if writing && !working && tests.length > 0}
				{#if unread.length > 0}
					{@const them = unread.length === 1 ? 'it' : 'them'}
					{#if view.technical}
						<ui5-message-strip design="Critical" hide-close-button>
							The generator wrote {unread.length === 1 ? 'a test' : `${unread.length} tests`} that nobody
							has read. Whether the generator ran {them} itself is shown beside the file; until you have
							read {them}, {unread.length === 1 ? 'it runs' : 'they run'} nowhere in this app. Read the
							code below, then run, keep or discard {them}.
						</ui5-message-strip>
					{:else}
						<ui5-message-strip design="Critical" hide-close-button>
							The AI wrote {unread.length === 1 ? 'a test' : `${unread.length} tests`}. Below is
							what {unread.length === 1 ? 'it does' : 'each does'}, step by step. Before {unread.length ===
							1
								? 'it runs'
								: 'they run'}, someone who reads test code has to read {them}, because tests run
							with the test users' passwords. Until then {unread.length === 1
								? 'it does'
								: 'they do'} not run; all other tests do.
						</ui5-message-strip>
					{/if}
					{#if asked}
						<ui5-message-strip design="Information" hide-close-button data-review-asked>
							{askedText(asked)}
							{#if !view.technical}
								Someone who reads code opens this page with “Technical details” on.
							{/if}
						</ui5-message-strip>
					{/if}
					<div class="row">
						{#if view.technical}
							<ui5-button
								design="Emphasized"
								disabled={reviewing || undefined}
								onclick={() => review('run')}
							>
								I have read {them}: run
							</ui5-button>
							<ui5-button disabled={reviewing || undefined} onclick={() => review('keep')}>
								I have read {them}: keep without running
							</ui5-button>
						{/if}
						{#if !asked}
							<ui5-button
								design={view.technical ? 'Default' : 'Emphasized'}
								icon="paper-plane"
								disabled={reviewing || undefined}
								onclick={ask}
							>
								Ask for a review
							</ui5-button>
						{/if}
						<ui5-button
							design="Negative"
							disabled={reviewing || undefined}
							onclick={() => review('discard')}
						>
							Discard
						</ui5-button>
					</div>
				{:else if session.review}
					<ui5-message-strip design="Information" hide-close-button>
						{reviewText(session.review, session.reviewedBy)}
					</ui5-message-strip>
				{/if}
				{#each tests as test (test.file)}
					<details open={test.unread || undefined} data-test={test.file}>
						<summary class={[view.technical && 'mono']}>
							{view.technical
								? test.file
								: (test.steps?.map((t) => t.title).join(', ') ??
									test.file.split('/').pop())}{test.code === null
								? ' (removed)'
								: test.unread
									? ' (not read yet)'
									: ''}{view.technical ? ranText(test.ran) : ''}
						</summary>
						{#each test.steps ?? [] as described, n (n)}
							<div class="steps" data-steps>
								{#if (test.steps?.length ?? 0) > 1}<strong>{described.title}</strong>{/if}
								<ol>
									{#each described.steps as step, m (m)}<li>{step}</li>{/each}
								</ol>
							</div>
						{/each}
						{#if test.code !== null && view.technical}<pre class="plan">{test.code}</pre>{/if}
					</details>
				{/each}
			{/if}

			{#if !writing && session.plan && !working}
				{#if planning?.current?.plan && session.from && !session.saved}
					<ui5-message-strip design="Information" hide-close-button>
						The planner started from <span class="mono">{session.from}</span> and did not save: the plan
						is as it was.
					</ui5-message-strip>
				{:else if planning?.current?.plan}
					<ui5-message-strip design="Critical" hide-close-button>
						{#if view.technical}
							The plan is saved as <span class="mono">{session.plan}</span>. Nothing is committed
							and no test exists yet: read it, correct what is wrong or missing with “Correct the
							plan”, and only then have tests written from it.
						{:else}
							The plan is saved, and no test exists yet. Read it, correct what is wrong or missing
							with “Correct the plan”, and only then have tests written from it.
						{/if}
					</ui5-message-strip>
					<PlanEditor name={session.plan.split('/').pop() ?? ''} />
					<div class="row">
						<a href={recorderHref('write', session.plan.split('/').pop())}>
							Read and corrected? Let the AI write tests from this plan
						</a>
					</div>
				{:else}
					<ui5-message-strip design="Information" hide-close-button>
						The plan <span class="mono">{session.plan}</span> is no longer there.
					</ui5-message-strip>
				{/if}
			{/if}

			{#if session.activity.length}
				<details open={working || undefined}>
					<summary>What the {who} did ({session.activity.length} steps)</summary>
					<ol class="activity">
						{#each session.activity as line, n (n)}<li>{line}</li>{/each}
					</ol>
				</details>
			{/if}
		</div>
	</ui5-card>
{/if}

{#if sessions.length > 1}
	<ui5-title level="H5">{writing ? 'Earlier sessions' : 'Earlier plans'}</ui5-title>
	<ul class="sessions">
		{#each sessions as s (s.id)}
			<li>
				<button
					type="button"
					class="link"
					aria-current={s.id === shown || undefined}
					onclick={() => (picked = s.id)}
				>
					{when(s.startedAt)} · {s.target}
				</button>
				<span class="muted">
					{statusText[s.status]}{s.plan ? ` · ${s.plan}` : ''}{writing
						? ` · ${s.tests?.length === 1 ? '1 test' : `${s.tests?.length ?? 0} tests`}`
						: ''}
				</span>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.form-card,
	.session {
		max-width: 60rem;
		margin-bottom: 1rem;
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
	.to-read {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 0;
	}
	.form ui5-select {
		justify-self: start;
		min-width: 16rem;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 1rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.spacer {
		flex: 1;
	}
	.flow {
		margin: 0;
		white-space: pre-wrap;
	}
	.report,
	.plan {
		white-space: pre-wrap;
		margin: 0;
		padding: 0.75rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.5rem;
		font-family: var(--sapFontFamily);
		font-size: var(--sapFontSize);
	}
	.plan {
		font-family: var(--sapFontFamilyMonospace, monospace);
		font-size: 0.8125rem;
		max-height: 40rem;
		overflow: auto;
	}
	.activity {
		margin: 0;
		padding-left: 1.5rem;
		font-size: 0.8125rem;
	}
	.steps {
		margin: 0.5rem 0;
	}
	.steps ol {
		margin: 0.25rem 0 0;
		padding-left: 1.5rem;
	}
	summary {
		cursor: pointer;
		color: var(--sapLinkColor);
	}
	.sessions {
		margin: 0.5rem 0 0;
		padding-left: 1.25rem;
	}
	.link {
		border: 0;
		padding: 0;
		background: none;
		color: var(--sapLinkColor);
		font: inherit;
		cursor: pointer;
	}
	.link[aria-current] {
		font-weight: bold;
	}
	@media (max-width: 600px) {
		.form {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.25rem;
		}
	}
</style>
