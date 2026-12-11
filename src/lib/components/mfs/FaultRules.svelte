<script lang="ts">
	import { addFaultRule, clearFaultRules, removeFaultRule } from '#lib/remote/mfs.remote.js';
	import {
		describeFaultRule,
		telegramChoices,
		type MfsFaultRule,
		type MfsSetup,
		type MfsState
	} from '#lib/shared/mfs.js';

	let {
		sends,
		plcs,
		busy,
		run
	}: {
		/** The telegrams a PLC sends to EWM, from the running Mock PLC's telegram layout. */
		sends: NonNullable<MfsSetup['sends']>;
		plcs: MfsState['plcs'];
		busy: boolean;
		/** Runs an action and shows its error on the page. */
		run: (action: () => Promise<unknown>) => Promise<void>;
	} = $props();

	type Action = MfsFaultRule['action'];
	const KINDS = {
		confirmation: 'Task confirmation',
		scan: 'Scan at an identification point',
		status: 'Device status'
	} as const;
	const ACTIONS: { value: Action; text: string; hint: string }[] = [
		{
			value: 'drop',
			text: 'Do not send it',
			hint: 'The PLC fails to report: EWM waits for a telegram that does not come.'
		},
		{
			value: 'delay',
			text: 'Send it late',
			hint: 'The telegram goes out after the delay. The delay is not shortened by the speed.'
		},
		{
			value: 'duplicate',
			text: 'Send it twice',
			hint: 'EWM gets the same report a second time.'
		},
		{
			value: 'change',
			text: 'Send it with another value',
			hint: 'The telegram goes out with a wrong HU, bin or result.'
		}
	];

	let plcId = $state('');
	let type = $state('');
	let action = $state<Action>('drop');
	let delaySeconds = $state('5');
	let sameSeq = $state(false);
	let setField = $state('');
	let setValue = $state('');
	let onlyField = $state('');
	let onlyValue = $state('');
	let times = $state('1');

	// The choices follow what the Mock PLC reports, so a choice that is gone falls back to the first one.
	const plc = $derived(plcs.find((candidate) => candidate.id === plcId) ?? plcs[0]);
	/** One choice per telegram type: a rule names the type, so it acts on every kind of message sent with it. */
	const telegrams = $derived(telegramChoices(sends));
	const telegram = $derived(telegrams.find((candidate) => candidate.type === type) ?? telegrams[0]);
	const fields = $derived(telegram?.fields ?? []);
	const changed = $derived(fields.includes(setField) ? setField : (fields[0] ?? ''));
	/** The codes the layout knows for the field that is changed, if it carries a result. */
	const codes = $derived(telegram?.codes[changed] ?? []);
	const only = $derived(fields.includes(onlyField) ? onlyField : '');
	const hint = $derived(ACTIONS.find((candidate) => candidate.value === action)?.hint ?? '');

	const count = $derived(Number(times));
	const delayMs = $derived(Math.round(Number(delaySeconds) * 1000));
	const problem = $derived.by(() => {
		if (!Number.isInteger(count) || count < 1 || count > 10_000)
			return 'The number of telegrams is a whole number from 1 to 10000.';
		if (action === 'delay' && !(delayMs >= 1 && delayMs <= 600_000))
			return 'The delay is between 0.001 and 600 seconds.';
		if (action === 'change' && !setValue.trim()) return 'Enter the value to send instead.';
		if (only && !onlyValue.trim()) return `Enter the value of ${only}, or choose “All”.`;
		return '';
	});

	function rule(): MfsFaultRule | undefined {
		if (!telegram || problem) return undefined;
		const base = {
			type: telegram.type,
			...(only ? { fields: { [only]: onlyValue.trim() } } : {}),
			times: count
		};
		if (action === 'delay') return { ...base, action, delayMs };
		if (action === 'duplicate') return { ...base, action, ...(sameSeq ? { sameSeq } : {}) };
		if (action === 'change') return { ...base, action, set: { [changed]: setValue.trim() } };
		return { ...base, action };
	}

	async function add() {
		const added = rule();
		if (!plc || !added) return;
		await run(() => addFaultRule({ plc: plc.id, rule: added }));
	}

	const active = $derived(
		plcs.flatMap((candidate) =>
			(candidate.faults.rules ?? []).map((entry) => ({ plc: candidate.id, rule: entry }))
		)
	);

	const select =
		<T extends string>(set: (value: T) => void) =>
		(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
			const value = e.detail.selectedOption.dataset.value;
			if (value !== undefined) set(value as T);
		};
	const typed = (set: (value: string) => void) => (e: Event) =>
		set((e.target as HTMLInputElement).value);
</script>

<div class="form">
	<ui5-label for="rule-plc" show-colon>PLC</ui5-label>
	<ui5-select id="rule-plc" onchange={select<string>((v) => (plcId = v))}>
		{#each plcs as candidate (candidate.id)}
			<ui5-option data-value={candidate.id} selected={candidate.id === plc?.id || undefined}>
				{candidate.id}
			</ui5-option>
		{/each}
	</ui5-select>

	<ui5-label for="rule-type" show-colon>Telegram</ui5-label>
	<ui5-select id="rule-type" onchange={select<string>((v) => (type = v))}>
		{#each telegrams as candidate (candidate.type)}
			<ui5-option
				data-value={candidate.type}
				selected={candidate.type === telegram?.type || undefined}
			>
				{candidate.kinds.map((kind) => KINDS[kind]).join(', ')} ({candidate.type})
			</ui5-option>
		{/each}
	</ui5-select>

	<ui5-label for="rule-only" show-colon>Which ones</ui5-label>
	<div class="pair">
		<ui5-select id="rule-only" onchange={select<string>((v) => (onlyField = v))}>
			<ui5-option data-value="" selected={!only || undefined}>All</ui5-option>
			{#each fields as field (field)}
				<ui5-option data-value={field} selected={field === only || undefined}>
					{field} =
				</ui5-option>
			{/each}
		</ui5-select>
		{#if only}
			<ui5-input
				id="rule-only-value"
				accessible-name="Value of {only}"
				value={onlyValue}
				oninput={typed((v) => (onlyValue = v))}
			></ui5-input>
		{/if}
	</div>

	<ui5-label for="rule-action" show-colon>What happens</ui5-label>
	<ui5-select id="rule-action" onchange={select<Action>((v) => (action = v))}>
		{#each ACTIONS as candidate (candidate.value)}
			<ui5-option data-value={candidate.value} selected={candidate.value === action || undefined}>
				{candidate.text}
			</ui5-option>
		{/each}
	</ui5-select>

	{#if action === 'delay'}
		<ui5-label for="rule-delay" show-colon>Delay in seconds</ui5-label>
		<ui5-input
			id="rule-delay"
			type="Number"
			value={delaySeconds}
			oninput={typed((v) => (delaySeconds = v))}
		></ui5-input>
	{:else if action === 'duplicate'}
		<span></span>
		<ui5-checkbox
			id="rule-same-seq"
			text="As a repeat, with the same sequence number"
			checked={sameSeq || undefined}
			onchange={(e: Event) => (sameSeq = (e.target as HTMLInputElement).checked)}
		></ui5-checkbox>
	{:else if action === 'change'}
		<ui5-label for="rule-set" show-colon>Value to send</ui5-label>
		<div class="pair">
			<ui5-select id="rule-set" onchange={select<string>((v) => (setField = v))}>
				{#each fields as field (field)}
					<ui5-option data-value={field} selected={field === changed || undefined}>
						{field} =
					</ui5-option>
				{/each}
			</ui5-select>
			<ui5-input
				id="rule-set-value"
				accessible-name="Value of {changed} to send"
				value={setValue}
				oninput={typed((v) => (setValue = v))}
			></ui5-input>
		</div>
		{#if codes.length}
			<span></span>
			<p class="muted">Codes of the telegram layout for {changed}: {codes.join(', ')}</p>
		{/if}
	{/if}

	<ui5-label for="rule-times" show-colon>How many telegrams</ui5-label>
	<ui5-input id="rule-times" type="Number" value={times} oninput={typed((v) => (times = v))}
	></ui5-input>

	<span></span>
	<p class="muted">{problem || hint}</p>

	<span></span>
	<div class="row">
		<ui5-button
			id="rule-add"
			design="Emphasized"
			icon="alert"
			disabled={busy || !plc || !telegram || !!problem || undefined}
			onclick={add}
		>
			Add fault
		</ui5-button>
	</div>
</div>

<div class="rules">
	{#each active as entry (`${entry.plc} ${entry.rule.id}`)}
		<div class="rule">
			<span class="plc">{entry.plc}</span>
			<span>{describeFaultRule(entry.rule)}</span>
			<span class="spacer"></span>
			<ui5-button
				design="Transparent"
				icon="decline"
				tooltip="Remove this fault"
				accessible-name="Remove this fault"
				disabled={busy || entry.rule.id === undefined || undefined}
				onclick={() => {
					const id = entry.rule.id;
					if (id !== undefined) void run(() => removeFaultRule({ plc: entry.plc, id }));
				}}
			></ui5-button>
		</div>
	{:else}
		<span class="muted">No telegram faults waiting. One that has acted disappears from here.</span>
	{/each}
	{#if active.length > 1}
		<div class="row">
			<ui5-button
				design="Transparent"
				disabled={busy || undefined}
				onclick={() =>
					run(async () => {
						for (const id of new Set(active.map((entry) => entry.plc)))
							// One PLC after the other: each change is noted, and an error stops the rest.
							// oxlint-disable-next-line no-await-in-loop
							await clearFaultRules({ plc: id });
					})}
			>
				Remove all
			</ui5-button>
		</div>
	{/if}
</div>

<style>
	.form {
		display: grid;
		/* The second column may shrink: a long hint wraps instead of widening the card. */
		grid-template-columns: max-content minmax(0, 1fr);
		align-items: center;
		gap: 0.5rem 0.75rem;
	}
	.form p {
		margin: 0;
	}
	/* A field and its value, side by side also in a narrow card. */
	.pair {
		display: flex;
		gap: 0.5rem;
	}
	.pair > * {
		flex: 1;
		min-width: 0;
	}
	.rules {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin-top: 0.5rem;
	}
	.rule {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.rule .spacer {
		flex: 1;
	}
	.plc {
		font-weight: bold;
		min-width: 4rem;
	}
</style>
