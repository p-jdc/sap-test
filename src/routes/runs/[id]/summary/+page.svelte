<script lang="ts">
	import { page } from '$app/state';
	import { runFileHref, runHref, runsHref } from '#lib/client/links.js';
	import { lang, t as catalogue } from '#lib/client/view.svelte.js';
	import { failureOf } from '#lib/shared/failure-text.js';
	import { matchFlow } from '#lib/shared/flow-match.js';
	import { kindLabel, scopeLabel, statusLabel, when } from '#lib/shared/format.js';
	import { didFail, plainDuration, runTitle, summaryTests } from '#lib/shared/handover.js';
	import { getLandscapes, getRun } from '#lib/remote/runs.remote.js';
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
				return spec ? [kindLabel(spec.surface, spec.systemTitle, lang())] : [];
			})
		)
	]);
	const failure = (t: RunTest) =>
		failureOf(matchFlow(specTests, run?.tests ?? [], t.key).test, t, lang());
	const env = getEnvStatus();
	const skipped = (t: RunTest) =>
		skipText(
			skipWhy(
				t,
				skipContext(t.file, { specs: specs.current, env: env.current, tests: run?.tests })
			),
			lang()
		);
	const screen = (t: RunTest) => t.attachments.find((a) => a.contentType.startsWith('image/'));
	const landscapes = getLandscapes();
	/** The landscape the run went to (systems.json, `targets`), by its title. */
	const target = $derived(
		run?.target === undefined
			? undefined
			: (landscapes.current?.find((l) => l.id === run.target)?.title ?? run.target)
	);
	const took = $derived(
		run?.finishedAt ? Date.parse(run.finishedAt) - Date.parse(run.startedAt) : undefined
	);
</script>

{#if query.error}
	<ui5-illustrated-message name="NoSearchResults" title-text={catalogue().common.resultGone}>
		<span slot="subtitle"><a href={runsHref()}>{catalogue().common.seeAllResults}</a></span>
	</ui5-illustrated-message>
{:else if run && specs.current}
	<div class="page-head no-print">
		<a href={runHref(id)}>{catalogue().summary.back}</a>
		<span class="spacer"></span>
		<ui5-button icon="print" design="Emphasized" onclick={() => window.print()}>
			{catalogue().summary.print}
		</ui5-button>
	</div>

	<article class="summary">
		<h1>{runTitle(run, lang())}</h1>
		{#if run.note}<p class="note">{run.note}</p>{/if}

		<dl>
			<dt>{catalogue().common.result}</dt>
			<dd class={['status', run.status]}>{statusLabel(run.status, lang())}</dd>
			<dt>{catalogue().common.tests}</dt>
			<dd>{catalogue().common.counts(run.stats)}</dd>
			<dt>{catalogue().summary.started}</dt>
			<dd>{when(run.startedAt, lang())}</dd>
			{#if took !== undefined}
				<dt>{catalogue().common.took}</dt>
				<dd>{plainDuration(took, false, catalogue().common.underSecond, lang())}</dd>
			{/if}
			<dt>{catalogue().summary.whatRan}</dt>
			<dd>{scopeLabel(run.files, lang())}</dd>
			{#if systems.length}
				<dt>{catalogue().summary.testedOn}</dt>
				<dd>{systems.join(', ')}</dd>
			{/if}
			{#if target !== undefined}
				<dt>{catalogue().summary.target}</dt>
				<dd>{target}</dd>
			{/if}
		</dl>

		{#if run.status === 'running'}
			<p class="muted">{catalogue().summary.notFinal}</p>
		{/if}

		<table>
			<thead>
				<tr>
					<th>{catalogue().common.test}</th>
					<th>{catalogue().common.result}</th>
					<th class="num">{catalogue().common.took}</th>
				</tr>
			</thead>
			<tbody>
				{#each tests as t (t.testId)}
					{@const texts = catalogue()}
					{@const f = didFail(t) && t.error ? failure(t) : null}
					{@const picture = didFail(t) ? screen(t) : undefined}
					{@const detail = !!f || !!picture || t.setup === true || t.status === 'skipped'}
					<tr class={{ last: !detail }}>
						<td>{t.setup ? texts.summary.signingIn : t.title}</td>
						<td class={['status', t.status]}>
							{statusLabel(t.status, lang())}{t.expectedFailure
								? texts.summary.expectedFailure
								: ''}
						</td>
						<td class="num">{plainDuration(t.duration, false, '', lang())}</td>
					</tr>
					{#if detail}
						<tr class="detail last">
							<td colspan="3">
								{#if t.setup}
									<p>{texts.summary.signInFailed}</p>
								{:else if t.status === 'skipped'}
									<p>{skipped(t)}</p>
								{:else if f?.why}
									<p><strong>{f.why}</strong></p>
								{:else if f}
									<p>{texts.common.notFinished}</p>
								{/if}
								{#if f?.step}<p>{texts.common.stoppedAt(f.step)}</p>{/if}
								{#if picture}
									<img src={runFileHref(id, picture.path)} alt={texts.summary.screen(t.title)} />
								{/if}
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>

		{#if run.tests.some((t) => t.detailsRemoved)}
			<p class="muted">{catalogue().summary.detailsRemoved}</p>
		{/if}
		<p class="muted foot">
			{catalogue().summary.made(when(new Date().toISOString(), lang()))}
		</p>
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
