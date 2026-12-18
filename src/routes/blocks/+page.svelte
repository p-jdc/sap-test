<script lang="ts">
	import Sentence from '#lib/components/Sentence.svelte';
	import { flowHref, testsHref } from '#lib/client/links.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { kindLabel } from '#lib/shared/format.js';
	import type { BlockField, BlockView } from '#lib/shared/blocks.js';
	import type { Surface } from '#lib/shared/types.js';
	import { getBlocks } from '#lib/remote/blocks.remote.js';
	import { getSpecs } from '#lib/remote/specs.remote.js';

	const blocks = getBlocks();
	const specs = getSpecs();

	const data = $derived(blocks.current);
	// The processes in the order the test project declares them, then any other a block names.
	const processes = $derived(
		data
			? [...new Set([...Object.keys(data.processes), ...data.blocks.map((b) => b.process)])].filter(
					(p) => data.blocks.some((b) => b.process === p)
				)
			: []
	);
	const processName = (key: string) => data?.processes[key]?.[lang()] ?? key;
	const inProcess = (key: string) => data?.blocks.filter((b) => b.process === key) ?? [];

	/** A block's channel in the words the Tests page uses for the same kind of test. */
	const CHANNEL_SURFACE: Record<string, Surface> = {
		fiori: 'fiori',
		webgui: 'webgui',
		odata: 'api'
	};
	const channelLabel = (channel: string) =>
		CHANNEL_SURFACE[channel] ? kindLabel(CHANNEL_SURFACE[channel], undefined, lang()) : channel;

	const kindText = (field: BlockField) => {
		const kinds = t().blocks.kinds;
		if (field.kind === 'list')
			return t().blocks.listOf(kinds[field.item ?? 'other'] ?? field.item ?? '');
		if (field.kind === 'choice') return `${kinds.choice}: ${field.choices?.join(', ') ?? ''}`;
		return kinds[field.kind] ?? field.kind;
	};

	/** The tests of the files that use a block, with their titles, to link to their steps. */
	const testsOf = (block: BlockView) =>
		(specs.current ?? [])
			.filter((spec) => block.usedBy.includes(spec.file))
			.flatMap((spec) =>
				spec.tests.map((test) => ({ key: test.key, title: test.title, file: spec.file }))
			);
</script>

<div class="page-head">
	<ui5-title level="H2">{t().blocks.title}</ui5-title>
	{#if data?.state === 'ok'}
		<ui5-tag hide-state-icon>{t().blocks.count(data.blocks.length)}</ui5-tag>
	{/if}
	<span class="spacer"></span>
	<ui5-button
		icon="refresh"
		design="Transparent"
		onclick={() => blocks.refresh()}
		tooltip={t().blocks.lookAgain}
	></ui5-button>
</div>

<p class="intro">
	<Sentence text={view.technical ? t().blocks.technical : t().blocks.plain} parts={{ tests }} />
</p>
{#snippet tests()}<a href={testsHref()}>{t().blocks.testsLink}</a>{/snippet}

{#if !data}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{:else if data.state === 'broken'}
	<ui5-message-strip design="Negative" hide-close-button>{t().blocks.broken}</ui5-message-strip>
{:else if data.state === 'unavailable'}
	<ui5-message-strip design="Critical" hide-close-button>{t().blocks.unavailable}</ui5-message-strip
	>
{:else if data.state === 'waiting'}
	<ui5-message-strip design="Critical" hide-close-button
		>{t().blocks.waiting(data.reason ?? '')}</ui5-message-strip
	>
{:else}
	{#if data.problems.length}
		<ui5-message-strip design="Critical" hide-close-button>
			{t().blocks.problems(new Set(data.problems.map((p) => p.file)).size)}
			{#if view.technical}
				<ul class="problems">
					{#each data.problems as problem (problem.file + problem.message)}
						<li><code>{problem.file}</code>: {problem.message}</li>
					{/each}
				</ul>
			{/if}
		</ui5-message-strip>
	{/if}

	{#if data.blocks.length === 0}
		<ui5-illustrated-message name="NoData" title-text={t().blocks.emptyTitle}>
			<span slot="subtitle">{t().blocks.emptyText}</span>
		</ui5-illustrated-message>
	{/if}

	{#each processes as process (process)}
		<section class="process">
			<ui5-title level="H4">{processName(process)}</ui5-title>
			{#each inProcess(process) as block (block.id)}
				{@const used = testsOf(block)}
				<ui5-panel header-text={block.name} class="block" collapsed>
					<div slot="header" class="block-head">
						<ui5-title level="H5">{block.name}</ui5-title>
						<ui5-tag hide-state-icon>{channelLabel(block.channel)}</ui5-tag>
						{#if block.checkedOn}
							<ui5-tag design="Positive">{t().blocks.checkedOn(block.checkedOn)}</ui5-tag>
						{:else}
							<ui5-tag design="Critical" title={t().blocks.notCheckedHint}>
								{t().blocks.notChecked}
							</ui5-tag>
						{/if}
					</div>
					<p>{block.description}</p>
					{#if view.technical}
						<p class="muted"><code>{t().blocks.source(block.file, block.export)}</code></p>
					{/if}

					<ui5-title level="H6">{t().blocks.inputs}</ui5-title>
					{#if block.inputs.length}
						{@render fields(block.inputs, 'input')}
					{:else}
						<p class="muted">{t().blocks.noInputs}</p>
					{/if}

					<ui5-title level="H6">{t().blocks.outputs}</ui5-title>
					{#if block.outputs.length}
						{@render fields(block.outputs, 'output')}
					{:else}
						<p class="muted">{t().blocks.noOutputs}</p>
					{/if}

					<ui5-title level="H6">{t().blocks.usedBy}</ui5-title>
					{#if used.length}
						<ul class="used">
							{#each used as test (test.key)}
								<li>
									<a href={flowHref(test.key)}>{test.title}</a>
									{#if view.technical}<span class="muted"> · {test.file}</span>{/if}
								</li>
							{/each}
						</ul>
					{:else}
						<p class="muted">{t().blocks.notUsed}</p>
					{/if}
				</ui5-panel>
			{/each}
		</section>
	{/each}
{/if}

{#snippet fields(list: BlockField[], side: 'input' | 'output')}
	<ui5-table overflow-mode="Popin" class="fields">
		<ui5-table-header-row slot="headerRow">
			<ui5-table-header-cell min-width="12rem">{t().blocks.field}</ui5-table-header-cell>
			<ui5-table-header-cell width="12rem">{t().blocks.kind}</ui5-table-header-cell>
			<ui5-table-header-cell width="9rem"></ui5-table-header-cell>
			<ui5-table-header-cell min-width="16rem"></ui5-table-header-cell>
		</ui5-table-header-row>
		{#each list as field (field.name)}
			<ui5-table-row>
				<ui5-table-cell><code>{field.name}</code></ui5-table-cell>
				<ui5-table-cell>{kindText(field)}</ui5-table-cell>
				<ui5-table-cell>
					{#if side === 'input'}
						{field.required ? t().blocks.required : t().blocks.optional}
					{:else}
						{field.required ? t().blocks.alwaysThere : t().blocks.mayBeEmpty}
					{/if}
				</ui5-table-cell>
				<ui5-table-cell>
					<div>
						{field.description ?? ''}
						{#if field.default !== undefined}
							<div class="muted">{t().blocks.defaultValue(field.default)}</div>
						{/if}
					</div>
				</ui5-table-cell>
			</ui5-table-row>
		{/each}
	</ui5-table>
{/snippet}

<style>
	.intro {
		margin: 0 0 1rem;
		max-width: 60rem;
	}
	.process {
		margin-bottom: 1.5rem;
	}
	.process > ui5-title {
		margin-bottom: 0.5rem;
	}
	.block {
		margin-bottom: 0.5rem;
	}
	.block-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		min-width: 0;
	}
	.block-head ui5-title {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.block ui5-title[level='H6'] {
		margin: 1rem 0 0.25rem;
	}
	.fields {
		margin-bottom: 0.25rem;
	}
	.used,
	.problems {
		margin: 0.25rem 0;
		padding-left: 1.25rem;
	}
</style>
