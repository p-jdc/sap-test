<script lang="ts">
	import { newSegment, type EditedSegment } from '#lib/client/idoc-edit.js';
	import type { IdocSegmentDef } from '#lib/shared/idoc.js';

	let {
		defs,
		items
	}: {
		/** The top-level segments the type allows, in their order. */
		defs: IdocSegmentDef[];
		/** The top-level segments; changed in place. */
		items: EditedSegment[];
	} = $props();

	/** The segment chosen in each level's "add" list, by the segment the level is under ('' at the top). */
	let chosen = $state<Record<string, string>>({});

	const count = (list: EditedSegment[], name: string) =>
		list.filter((item) => item.name === name).length;
	const addable = (levelDefs: IdocSegmentDef[], list: EditedSegment[]) =>
		levelDefs.filter((def) => def.max === null || count(list, def.name) < def.max);
	const rank = (levelDefs: IdocSegmentDef[], name: string) =>
		levelDefs.findIndex((d) => d.name === name);

	/** Adds a segment where the type puts it: after the last one that comes before it or is of its kind. */
	function add(levelDefs: IdocSegmentDef[], list: EditedSegment[], def: IdocSegmentDef) {
		const own = rank(levelDefs, def.name);
		const after = list.findLastIndex((item) => rank(levelDefs, item.name) <= own);
		list.splice(after + 1, 0, newSegment(def));
	}

	function remove(list: EditedSegment[], item: EditedSegment) {
		list.splice(list.indexOf(item), 1);
	}

	const occurrence = (def: IdocSegmentDef) =>
		def.max === null
			? `${def.min} or more`
			: def.min === def.max
				? `${def.min}`
				: `${def.min} to ${def.max}`;

	/** The first few values, so a closed segment still says what it holds. */
	const summary = (item: EditedSegment) =>
		Object.entries(item.fields)
			.filter(([, value]) => value !== '')
			.slice(0, 3)
			.map(([name, value]) => `${name} ${value}`)
			.join(', ');

	const setField = (item: EditedSegment, name: string) => (e: Event) => {
		item.fields[name] = (e.target as HTMLInputElement).value;
	};
</script>

{#snippet level(levelDefs: IdocSegmentDef[], list: EditedSegment[], parent?: EditedSegment)}
	{#each levelDefs as def (def.name)}
		{@const own = list.filter((item) => item.name === def.name)}
		{#each own as item, index (item.id)}
			{@const shown = summary(item)}
			<ui5-panel
				class="segment"
				data-segment={def.name}
				header-text={`${def.name}${def.max === 1 ? '' : ` ${index + 1}`} · ${def.description ?? ''}${shown ? ` (${shown})` : ''}`}
				collapsed={!item.open || undefined}
				ontoggle={() => (item.open = !item.open)}
			>
				{#if item.open}
					{@const fields = item.allFields
						? def.fields
						: def.fields.filter((field) => (item.fields[field.name] ?? '') !== '')}
					<div class="row">
						{#if fields.length < def.fields.length || item.allFields}
							<ui5-button design="Transparent" onclick={() => (item.allFields = !item.allFields)}>
								{item.allFields
									? 'Show only filled fields'
									: `Show all ${def.fields.length} fields`}
							</ui5-button>
						{/if}
						{#if own.length > def.min}
							<ui5-button icon="delete" design="Transparent" onclick={() => remove(list, item)}>
								Remove this {def.name}
							</ui5-button>
						{/if}
					</div>
					{@const unknown = Object.keys(item.fields).filter(
						(name) => !def.fields.some((field) => field.name === name)
					)}
					<div class="fields">
						{#each unknown as name (name)}
							<ui5-label show-colon>{name}</ui5-label>
							<div class="field">
								<span class="mono">{item.fields[name]}</span>
								<ui5-tag design="Critical" hide-state-icon>Not a field of {def.name}</ui5-tag>
								<ui5-button design="Transparent" onclick={() => delete item.fields[name]}>
									Remove
								</ui5-button>
							</div>
						{/each}
						{#each fields as field (field.name)}
							<ui5-label for={`f-${item.id}-${field.name}`} title={field.description} show-colon>
								{field.name}
							</ui5-label>
							<div class="field">
								<ui5-input
									id={`f-${item.id}-${field.name}`}
									data-field={field.name}
									value={item.fields[field.name] ?? ''}
									maxlength={field.length || undefined}
									oninput={setField(item, field.name)}
								></ui5-input>
								<span class="muted">
									{field.description ?? ''}{field.length ? ` · ${field.length}` : ''}
								</span>
							</div>
						{/each}
					</div>
					{#if def.children.length > 0}
						<div class="children">
							{@render level(def.children, item.children, item)}
						</div>
					{/if}
				{/if}
			</ui5-panel>
		{/each}
	{/each}

	<!-- Segments the type doesn't have here: shown, so they can be removed. -->
	{#each list.filter((item) => !levelDefs.some((def) => def.name === item.name)) as item (item.id)}
		<div class="row unknown" data-segment={item.name}>
			<span class="mono">{item.name}</span>
			<ui5-tag design="Critical" hide-state-icon>
				Not a segment of the type {parent ? `under ${parent.name}` : 'at the top level'}
			</ui5-tag>
			<ui5-button icon="delete" design="Transparent" onclick={() => remove(list, item)}>
				Remove this {item.name}
			</ui5-button>
		</div>
	{/each}

	{@const key = parent ? String(parent.id) : ''}
	{@const options = addable(levelDefs, list)}
	{@const toAdd = options.find((def) => def.name === chosen[key]) ?? options[0]}
	{#if toAdd}
		<div class="row add">
			<ui5-select
				accessible-name={parent ? `Segment to add under ${parent.name}` : 'Segment to add'}
				onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
					(chosen[key] = e.detail.selectedOption.dataset.value ?? '')}
			>
				{#each options as def (def.name)}
					<ui5-option data-value={def.name} selected={def.name === toAdd.name || undefined}>
						{def.name} · {def.description ?? ''} ({count(list, def.name)} of {occurrence(def)})
					</ui5-option>
				{/each}
			</ui5-select>
			<ui5-button icon="add" onclick={() => add(levelDefs, list, toAdd)}>
				Add {toAdd.name}{parent ? ` under ${parent.name}` : ''}
			</ui5-button>
		</div>
	{/if}
{/snippet}

{@render level(defs, items)}

<style>
	.segment {
		display: block;
		margin-block: 0.25rem;
	}
	.fields {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.25rem 0.75rem;
		align-items: center;
	}
	.field {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		min-width: 0;
	}
	.field ui5-input {
		width: 18rem;
		max-width: 100%;
	}
	.children {
		margin-block-start: 0.5rem;
		padding-inline-start: 1rem;
		border-inline-start: 2px solid var(--sapGroup_TitleBorderColor);
	}
	.row {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.add {
		margin-block: 0.5rem;
	}
	.unknown {
		margin-block: 0.25rem;
	}
	.mono {
		font-family: var(--sapFontFamilyMono, monospace);
	}
	.muted {
		color: var(--sapContent_LabelColor);
		font-size: var(--sapFontSmallSize);
	}
</style>
