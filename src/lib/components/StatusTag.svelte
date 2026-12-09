<script lang="ts">
	import { lang } from '#lib/client/view.svelte.js';
	import { statusDesign, statusLabel } from '#lib/shared/format.js';

	let { status, label }: { status: string | undefined; label?: string } = $props();
</script>

<ui5-tag
	design={statusDesign(status)}
	hide-state-icon={statusDesign(status) === 'Neutral' || status === 'running' || undefined}
>
	{label ?? statusLabel(status, lang())}
</ui5-tag>
