<script lang="ts">
	import type { NodeProps } from '@xyflow/svelte';
	import { LANE_LABEL } from '#lib/shared/process-view.js';
	import type { LaneNodeData } from './types';

	let { data }: NodeProps & { data: LaneNodeData } = $props();
</script>

<div
	class="lane"
	style:--width="{data.width}px"
	style:--height="{data.height}px"
	style:--label="{LANE_LABEL}px"
>
	<span class="label" title={data.name}>{data.name}</span>
</div>

<style>
	.lane {
		width: var(--width);
		height: var(--height);
		box-sizing: border-box;
		border: 1px solid var(--sapGroup_ContentBorderColor, #d9d9d9);
		background: color-mix(in srgb, var(--sapShell_Background, #eff1f2) 45%, transparent);
		/* The band lies behind the steps and takes no clicks. */
		pointer-events: none;
	}
	.label {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--label);
		box-sizing: border-box;
		padding: 0.25rem;
		writing-mode: vertical-rl;
		transform: rotate(180deg);
		text-align: center;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--sapContent_LabelColor, #556b82);
		border-left: 1px solid var(--sapGroup_ContentBorderColor, #d9d9d9);
	}
</style>
