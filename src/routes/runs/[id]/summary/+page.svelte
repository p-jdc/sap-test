<script lang="ts">
	import { page } from '$app/state';
	import { runFileHref, runHref, runsHref } from '#lib/client/links.js';
	import { failureOf } from '#lib/shared/failure-text.js';
	import { matchFlow } from '#lib/shared/flow-match.js';
	import { kindLabel, scopeLabel, statusLabel, when } from '#lib/shared/format.js';
	import { didFail, plainDuration, runTitle, summaryTests } from '#lib/shared/handover.js';
	import { getRun } from '#lib/remote/runs.remote.js';
	import { getEnvStatus, getSpecs } from '#lib/remote/specs.remote.js';
	import { skipContext, skipText, skipWhy } from '#lib/shared/skip-reason.js';
	import type { RunTest } from '#lib/shared/types.js';

	/**
	 * One run for people outside the app, to print or save as PDF: what ran, on what, each test with
	 * its result, and for a failure the sentence, the step and the screen. Always in plain words,
	 * whatever "Technical details" says: no file path, no code, no log.
	 */
	const id = $derived(page.params.id ?? '');
	const query = $derived(getRun(id));
	const run = $derived(query.current);
	const specs = getSpecs();
	const specTests = $derived(specs.current?.flatMap((f) => f.tests) ?? []);

	const tests = $derived(summaryTests(run?.tests ?? []));
	/** What the tests of this run drive: the systems by their titles, else the kind of test. */
	const systems = $derived([
		...new Set(
			tests.flatMap((t) => {
				const spec = specs.current?.find((f) => f.file === t.file);
				return spec ? [kindLabel(spec.surface, spec.systemTitle)] : [];
			})
		)
	]);
	const failure = (t: RunTest) => failureOf(matchFlow(specTests, run?.tests ?? [], t.key).test, t);
	const env = getEnvStatus();
	const skipped = (t: RunTest) =>
		skipText(
			skipWhy(t, skipContext(t.file, { specs: specs.current, env: env.current, tests: run?.tests }))
		);
	const screen = (t: RunTest) => t.attachments.find((a) => a.contentType.startsWith('image/'));
	const took = $derived(
		run?.finishedAt ? Date.parse(run.finishedAt) - Date.parse(run.startedAt) : undefined
	);
</script>

{#if query.error}
	<ui5-illustrated-message name="NoSearchResults" title-text="This result no longer exists">
		<span slot="subtitle"><a href={runsHref()}>See all results</a></span>
	</ui5-illustrated-message>
{:else if run && specs.current}
	<div class="page-head no-print">
		<a href={runHref(id)}>Back to the result</a>
		<span class="spacer"></span>
		<ui5-button icon="print" design="Emphasized" onclick={() => window.print()}>
			Print or save as PDF
		</ui5-button>
	</div>

	<article class="summary">
		<h1>{runTitle(run)}</h1>
		{#if run.note}<p class="note">{run.note}</p>{/if}

		<dl>
			<dt>Result</dt>
			<dd class={['status', run.status]}>{statusLabel(run.status)}</dd>
			<dt>Tests</dt>
			<dd>
				{run.stats.passed} passed · {run.stats.failed} failed · {run.stats.skipped} skipped
			</dd>
			<dt>Started</dt>
			<dd>{when(run.startedAt)}</dd>
			{#if took !== undefined}
				<dt>Took</dt>
				<dd>{plainDuration(took, false, 'under a second')}</dd>
			{/if}
			<dt>What ran</dt>
			<dd>{scopeLabel(run.files)}</dd>
			{#if systems.length}
				<dt>Tested on</dt>
				<dd>{systems.join(', ')}</dd>
			{/if}
		</dl>

		{#if run.status === 'running'}
			<p class="muted">This run has not finished yet; the results below are not final.</p>
		{/if}

		<table>
			<thead>
				<tr><th>Test</th><th>Result</th><th class="num">Took</th></tr>
			</thead>
			<tbody>
				{#each tests as t (t.testId)}
					{@const f = didFail(t) && t.error ? failure(t) : null}
					{@const picture = didFail(t) ? screen(t) : undefined}
					{@const detail = !!f || !!picture || t.setup === true || t.status === 'skipped'}
					<tr class={{ last: !detail }}>
						<td>{t.setup ? 'Signing in' : t.title}</td>
						<td class={['status', t.status]}>
							{statusLabel(t.status)}{t.expectedFailure ? ' (failed as expected)' : ''}
						</td>
						<td class="num">{plainDuration(t.duration, false)}</td>
					</tr>
					{#if detail}
						<tr class="detail last">
							<td colspan="3">
								{#if t.setup}
									<p>Signing in failed, so the tests that need it did not run.</p>
								{:else if t.status === 'skipped'}
									<p>{skipped(t)}</p>
								{:else if f?.why}
									<p><strong>{f.why}</strong></p>
								{:else if f}
									<p>This test did not finish successfully.</p>
								{/if}
								{#if f?.step}<p>It stopped at this step: {f.step}</p>{/if}
								{#if picture}
									<img
										src={runFileHref(id, picture.path)}
										alt="The screen when {t.title} stopped"
									/>
								{/if}
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>

		{#if run.tests.some((t) => t.detailsRemoved)}
			<p class="muted">
				This run is older: the steps and error messages of its tests were removed to save space.
			</p>
		{/if}
		<p class="muted foot">SAP Test Lab · summary made {when(new Date().toISOString())}</p>
	</article>
{:else}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{/if}

<style>
	.summary {
		max-width: 50rem;
		padding: 1.5rem 2rem;
		background: var(--sapGroup_ContentBackground);
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.75rem;
	}
	h1 {
		margin: 0 0 0.5rem;
		font-size: 1.375rem;
	}
	.note {
		margin: 0 0 1rem;
		white-space: pre-wrap;
	}
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.25rem 1.5rem;
		margin: 0 0 1.25rem;
	}
	dt {
		color: var(--sapContent_LabelColor);
	}
	dd {
		margin: 0;
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		padding: 0.375rem 0.5rem 0.375rem 0;
		text-align: left;
		vertical-align: top;
	}
	th {
		border-bottom: 2px solid var(--sapGroup_ContentBorderColor);
		color: var(--sapContent_LabelColor);
		font-weight: 600;
	}
	tr.last td {
		border-bottom: 1px solid var(--sapGroup_ContentBorderColor);
	}
	.num {
		text-align: right;
		white-space: nowrap;
	}
	.status {
		font-weight: 600;
		white-space: nowrap;
	}
	.status.passed {
		color: var(--sapPositiveTextColor);
	}
	.status.failed,
	.status.timedOut,
	.status.error {
		color: var(--sapNegativeTextColor);
	}
	.status.interrupted {
		color: var(--sapCriticalTextColor);
	}
	.detail p {
		margin: 0 0 0.375rem;
	}
	.detail img {
		display: block;
		max-width: min(26rem, 100%);
		max-height: 15rem;
		margin-top: 0.25rem;
		border: 1px solid var(--sapGroup_ContentBorderColor);
		border-radius: 0.25rem;
	}
	.foot {
		margin: 1rem 0 0;
	}
	/* A failure stays together with its picture on paper. */
	tr.detail {
		break-inside: avoid;
	}
	@media print {
		.summary {
			max-width: none;
			padding: 0;
			border: none;
		}
	}
</style>
