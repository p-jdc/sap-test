<script lang="ts">
	import TestSetEditor from '#lib/components/TestSetEditor.svelte';
	import { takePicks } from '#lib/client/set-picks.svelte.js';
	import { t } from '#lib/client/view.svelte.js';

	// The tests picked on the Tests page, if the person came from there.
	const seed = takePicks();
</script>

<div class="page-head">
	<ui5-title level="H2">{t().sets.editor.newTitle}</ui5-title>
</div>
<TestSetEditor {seed} />
