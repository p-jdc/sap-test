<script lang="ts">
	// The form of a saved test set (sap-tests/test-sets.json): its name, description and rules,
	// with the number of tests it picks as the rules change. For a new set (`initial` none), it
	// starts from `seed`, the tests picked on the Tests page.
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { setHref, setsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { titleOfKey } from '#lib/client/set-rules.js';
	import { lang, t, view } from '#lib/client/view.svelte.js';
	import { getImportedProcess, getImportedProcesses } from '#lib/remote/signavio.remote.js';
	import { getSpecs } from '#lib/remote/specs.remote.js';
	import { saveTestSet } from '#lib/remote/test-sets.remote.js';
	import { specName } from '#lib/shared/format.js';
	import { stepTitle } from '#lib/shared/signavio.js';
	import {
		makeRule,
		RULE_KINDS,
		ruleChoices,
		ruleKind,
		ruleValue,
		selectTests,
		type RuleKind,
		type SetRule,
		type TestSet
	} from '#lib/shared/test-sets.js';

	let { initial, seed = [] }: { initial?: TestSet; seed?: SetRule[] } = $props();

	const say = $derived(t().sets.editor);
	const specs = getSpecs();
	const processes = getImportedProcesses();

	/** A rule as the form holds it; `uid` keys it in the list. */
	type Draft = { uid: number; kind: RuleKind; value: string; step?: string };
	let uids = 0;
	const draftOf = (rule: SetRule): Draft => ({
		uid: uids++,
		kind: ruleKind(rule),
		value: ruleValue(rule),
		...('process' in rule && rule.step !== undefined ? { step: rule.step } : {})
	});
	const blank = (kind: RuleKind = 'tag'): Draft => ({ uid: uids++, kind, value: '' });

	// The form starts from the set, or from the picks, once: it is the person's draft from then on.
	const start = untrack(() => ({
		name: initial?.name ?? '',
		description: initial?.description ?? '',
		takes: (initial?.include ?? seed).map((r) => draftOf(r)),
		leaves: (initial?.exclude ?? []).map((r) => draftOf(r))
	}));
	let name = $state(start.name);
	let description = $state(start.description);
	let takes = $state<Draft[]>(start.takes.length > 0 ? start.takes : [blank()]);
	let leaves = $state<Draft[]>(start.leaves);

	const rulesOf = (list: Draft[]) =>
		list.flatMap((d) => (d.value.trim() ? [makeRule(d.kind, d.value.trim(), d.step)] : []));
	const include = $derived(rulesOf(takes));
	const exclude = $derived(rulesOf(leaves));
	const picked = $derived(
		specs.current ? selectTests({ include, exclude }, specs.current).tests.length : undefined
	);

	// What a rule can name: the tests, files, folders and tags of the specs as they are now.
	const choices = $derived(ruleChoices(specs.current ?? []));
	const testChoices = $derived(
		(specs.current ?? []).flatMap((f) =>
			f.tests.map((test) => ({
				value: test.key,
				text: `${view.technical ? f.file : specName(f.file)} › ${titleOfKey(test.key)}`
			}))
		)
	);
	function options(kind: RuleKind): { value: string; text: string }[] {
		switch (kind) {
			case 'test':
				return testChoices;
			case 'file':
				return choices.files.map((f) => ({ value: f, text: f }));
			case 'folder':
				return choices.folders.map((f) => ({ value: f, text: f }));
			case 'tag':
				return choices.tags.map((tag) => ({ value: tag, text: tag }));
			default:
				return [];
		}
	}
	const shown = (d: Draft) => options(d.kind).find((o) => o.value === d.value)?.text ?? d.value;
	function choose(d: Draft, text: string) {
		d.value = options(d.kind).find((o) => o.text === text)?.value ?? text;
	}
	function changeKind(d: Draft, kind: string | undefined) {
		const found = RULE_KINDS.find((k) => k === kind);
		if (!found || found === d.kind) return;
		d.kind = found;
		d.value = '';
		d.step = undefined;
	}

	let saving = $state(false);
	let problem = $state<string | null>(null);

	async function save() {
		problem = name.trim() ? (include.length === 0 ? say.needRule : null) : say.needName;
		if (problem) return;
		saving = true;
		try {
			const saved = await saveTestSet({
				set: {
					name: name.trim(),
					...(description.trim() ? { description: description.trim() } : {}),
					include,
					...(exclude.length > 0 ? { exclude } : {})
				},
				...(initial ? { replaces: initial.id } : {})
			});
			await goto(setHref(saved.id));
		} catch (e) {
			problem = errorMessage(e);
		} finally {
			saving = false;
		}
	}
</script>

{#snippet rules(list: Draft[], remove: (uid: number) => void)}
	{#each list as d (d.uid)}
		<div class="rule">
			<ui5-select
				class="kind"
				accessible-name={say.kind}
				onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
					changeKind(d, e.detail.selectedOption.dataset.kind)}
			>
				{#each RULE_KINDS as kind (kind)}
					<ui5-option data-kind={kind} selected={d.kind === kind || undefined}>
						{say.kinds[kind]}
					</ui5-option>
				{/each}
			</ui5-select>
			{#if d.kind === 'process'}
				{#if (processes.current ?? []).length === 0}
					<span class="muted">{say.noProcess}</span>
				{:else}
					<ui5-select
						class="value"
						accessible-name={say.placeholder.process}
						onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
							d.value = e.detail.selectedOption.dataset.id ?? '';
							d.step = undefined;
						}}
					>
						<ui5-option data-id="" selected={!d.value || undefined}>
							{say.placeholder.process}
						</ui5-option>
						{#each processes.current ?? [] as p (p.model.id)}
							<ui5-option data-id={p.model.id} selected={d.value === p.model.id || undefined}>
								{p.model.name}
							</ui5-option>
						{/each}
					</ui5-select>
					{#if d.value}
						{@const steps = getImportedProcess(d.value).current?.outline.steps ?? []}
						<ui5-select
							class="value"
							accessible-name={say.step}
							onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
								d.step = e.detail.selectedOption.dataset.id || undefined;
							}}
						>
							<ui5-option data-id="" selected={d.step === undefined || undefined}>
								{say.wholeProcess}
							</ui5-option>
							{#each steps as s (s.id)}
								<ui5-option data-id={s.id} selected={d.step === s.id || undefined}>
									{stepTitle(s, lang())}
								</ui5-option>
							{/each}
						</ui5-select>
					{/if}
				{/if}
			{:else if d.kind === 'name'}
				<ui5-input
					class="value"
					value={d.value}
					placeholder={say.placeholder.name}
					accessible-name={say.kinds.name}
					oninput={(e: Event) => {
						d.value = (e.target as HTMLInputElement).value;
					}}
				></ui5-input>
			{:else}
				<ui5-combobox
					class="value"
					value={shown(d)}
					placeholder={say.placeholder[d.kind]}
					accessible-name={say.kinds[d.kind]}
					onchange={(e: Event) => choose(d, (e.target as HTMLInputElement).value)}
				>
					{#each options(d.kind) as o (o.value)}
						<ui5-cb-item text={o.text}></ui5-cb-item>
					{/each}
				</ui5-combobox>
			{/if}
			<ui5-button
				icon="delete"
				design="Transparent"
				tooltip={say.remove}
				accessible-name={say.remove}
				onclick={() => remove(d.uid)}
			></ui5-button>
		</div>
	{/each}
{/snippet}

<form
	class="editor"
	onsubmit={(e) => {
		e.preventDefault();
		void save();
	}}
>
	<ui5-label for="set-name" required show-colon>{say.name}</ui5-label>
	<ui5-input
		id="set-name"
		class="wide"
		value={name}
		maxlength="100"
		placeholder={say.namePlaceholder}
		oninput={(e: Event) => (name = (e.target as HTMLInputElement).value)}
	></ui5-input>

	<ui5-label for="set-description" show-colon>{say.description}</ui5-label>
	<ui5-textarea
		id="set-description"
		class="wide"
		value={description}
		maxlength="2000"
		rows="2"
		oninput={(e: Event) => (description = (e.target as HTMLTextAreaElement).value)}
	></ui5-textarea>

	<ui5-title level="H5">{say.takes}</ui5-title>
	{@render rules(takes, (uid) => (takes = takes.filter((d) => d.uid !== uid)))}
	<div>
		<ui5-button icon="add" design="Transparent" onclick={() => takes.push(blank())}>
			{say.add}
		</ui5-button>
	</div>

	<ui5-title level="H5">{say.leavesOut}</ui5-title>
	{#if leaves.length === 0}
		<span class="muted">{say.noneLeftOut}</span>
	{/if}
	{@render rules(leaves, (uid) => (leaves = leaves.filter((d) => d.uid !== uid)))}
	<div>
		<ui5-button icon="add" design="Transparent" onclick={() => leaves.push(blank())}>
			{say.add}
		</ui5-button>
	</div>

	{#if picked !== undefined}
		<p class="picks">{picked === 0 ? say.picksNone : say.picks(picked)}</p>
	{/if}
	{#if problem}
		<ui5-message-strip design="Negative" onclose={() => (problem = null)}>
			{problem}
		</ui5-message-strip>
	{/if}
	<div class="buttons">
		<ui5-button design="Emphasized" type="Submit" disabled={saving || undefined}>
			{say.save}
		</ui5-button>
		<ui5-button
			design="Transparent"
			onclick={() => goto(initial ? setHref(initial.id) : setsHref())}
		>
			{say.cancel}
		</ui5-button>
	</div>
</form>

<style>
	.editor {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		max-width: 52rem;
	}
	.editor ui5-title {
		margin-top: 0.75rem;
	}
	.wide {
		width: 100%;
	}
	.rule {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.kind {
		width: 16rem;
	}
	.value {
		flex: 1;
		min-width: 14rem;
	}
	.picks {
		margin: 0.5rem 0 0;
		font-weight: bold;
	}
	.buttons {
		display: flex;
		gap: 0.5rem;
	}
</style>
