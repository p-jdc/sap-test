<script lang="ts">
	import { Handle, Position, type NodeProps } from '@xyflow/svelte';
	import { STEP_HEIGHT, STEP_WIDTH } from '#lib/shared/process-view.js';
	import type { ProcessNodeData } from './types';

	let { data, selected }: NodeProps & { data: ProcessNodeData } = $props();

	const NOTE = {
		passed: 'Passed',
		failed: 'Failed',
		open: 'Not run yet',
		gap: 'No test',
		plain: ''
	} as const;
</script>

<Handle type="target" position={Position.Left} />
<div
	class={['step', data.step.kind, data.state, selected && 'selected']}
	style:--width="{STEP_WIDTH}px"
	style:--height="{STEP_HEIGHT}px"
>
	<span class={['name', !data.step.name && 'unnamed']}>{data.title}</span>
	{#if NOTE[data.state]}
		<span class="note">
			{NOTE[data.state]}{data.tests > 1 ? ` · ${data.tests} tests` : ''}
		</span>
	{/if}
</div>
<Handle type="source" position={Position.Right} />

<style>
	.step {
		width: var(--width);
		height: var(--height);
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.125rem;
		padding: 0.25rem 0.625rem;
		border: 1px solid var(--sapGroup_ContentBorderColor, #d9d9d9);
		border-left-width: 6px;
		border-radius: 0.5rem;
		background: var(--sapGroup_ContentBackground, #fff);
		color: var(--sapTextColor, #1d2d3e);
		font-size: 0.8125rem;
		line-height: 1.2;
		cursor: pointer;
	}
	/* What is not a task is drawn lighter and rounder: events as pills, decisions dashed. */
	.start,
	.end,
	.event {
		border-radius: 999px;
		border-left-width: 1px;
		text-align: center;
	}
	.end {
		border-width: 3px;
	}
	.gateway {
		border-style: dashed;
		border-left-width: 1px;
		text-align: center;
	}
	.subprocess {
		outline: 1px solid var(--sapGroup_ContentBorderColor, #d9d9d9);
		outline-offset: 2px;
	}
	.name {
		font-weight: 600;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
	.start .name,
	.end .name,
	.event .name,
	.gateway .name {
		font-weight: 400;
	}
	.unnamed {
		color: var(--sapContent_LabelColor, #556b82);
	}
	.note {
		font-size: 0.6875rem;
	}
	.passed {
		border-color: var(--sapPositiveColor);
	}
	.passed .note {
		color: var(--sapPositiveTextColor, var(--sapPositiveColor));
	}
	.failed {
		border-color: var(--sapNegativeColor);
		background: var(--sapErrorBackground, #ffeaf4);
	}
	.failed .note {
		color: var(--sapNegativeTextColor, var(--sapNegativeColor));
	}
	.open {
		border-color: var(--sapInformativeColor, #0070f2);
	}
	.gap {
		border-color: var(--sapCriticalColor);
		background: var(--sapWarningBackground, #fff8d6);
	}
	.gap .note {
		color: var(--sapCriticalTextColor, var(--sapCriticalColor));
	}
	.selected {
		box-shadow: 0 0 0 2px var(--sapSelectedColor, #0064d9);
	}
</style>
