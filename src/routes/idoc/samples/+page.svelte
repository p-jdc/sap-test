<script lang="ts">
	import { browser } from '$app/env';
	import { page } from '$app/state';
	import {
		editedSegment,
		inTypeOrder,
		newSegment,
		plainSegment,
		type EditedSegment
	} from '#lib/client/idoc-edit.js';
	import IdocSegmentEditor from '#lib/components/idoc/IdocSegmentEditor.svelte';
	import { idocHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import {
		deleteIdocSample,
		getIdocSampleToEdit,
		getIdocType,
		getIdocTypes,
		importIdocType,
		saveIdocSample
	} from '#lib/remote/idoc-editor.remote.js';
	import { getIdocSamples } from '#lib/remote/idoc.remote.js';
	import { MAX_PACKED_SCHEMA, type IdocProblem, type IdocType } from '#lib/shared/idoc.js';

	const types = getIdocTypes();
	const samples = getIdocSamples();

	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let busy = $state(false);
	let picker = $state<HTMLInputElement>();

	/** The sample being edited; null while none is open. */
	let editing = $state<{
		type: IdocType;
		/** The file it was opened from; none for a new one. */
		from?: string;
		name: string;
		description: string;
		control: Record<string, string>;
		segments: EditedSegment[];
		/** Written in a SOAP envelope, as the sample it was opened from was. */
		soap: boolean;
		replace: boolean;
	} | null>(null);
	let problems = $state<IdocProblem[]>([]);
	let newType = $state('');

	const readableTypes = $derived((types.current ?? []).filter((t) => t.name));
	const chosenType = $derived(readableTypes.find((t) => t.name === newType) ?? readableTypes[0]);
	/** A sample of that name exists, and it isn't the one being edited. */
	const nameTaken = $derived(
		editing !== null &&
			editing.name !== editing.from &&
			(samples.current ?? []).some((s) => s.name === editing?.name)
	);

	/** The control record fields the form shows; others a sample brings are kept as they are. */
	const CONTROL = [
		['IDOCTYP', 'Basic type'],
		['CIMTYP', 'Extension'],
		['MESTYP', 'Message type'],
		['MESCOD', 'Message variant'],
		['MESFCT', 'Message function'],
		['SNDPOR', 'Sender port'],
		['SNDPRT', 'Sender partner type'],
		['SNDPRN', 'Sender partner'],
		['RCVPOR', 'Receiver port'],
		['RCVPRT', 'Receiver partner type'],
		['RCVPRN', 'Receiver partner']
	] as const;

	/** A query read afresh: a sample or type may have changed since this page last read it. */
	async function fresh<T>(query: PromiseLike<T> & { refresh(): Promise<void> }): Promise<T> {
		await query.refresh();
		return await query;
	}

	async function run(action: () => Promise<unknown>) {
		error = null;
		notice = null;
		busy = true;
		try {
			await action();
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	/** The file gzip-compressed and base64-encoded: a schema can be larger than a request may be. */
	async function packed(file: File): Promise<string> {
		const stream = file.stream().pipeThrough(new CompressionStream('gzip'));
		const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
		let binary = '';
		for (let i = 0; i < bytes.length; i += 0x8000)
			binary += String.fromCodePoint(...bytes.subarray(i, i + 0x8000));
		return btoa(binary);
	}

	function importSchema(files: FileList | null) {
		const file = files?.[0];
		if (picker) picker.value = '';
		if (!file) return;
		void run(async () => {
			if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than 10 MB.`);
			const upload = await packed(file);
			if (upload.length > MAX_PACKED_SCHEMA)
				throw new Error(
					`${file.name} is too large to import on this page. Copy it into sap-tests/idoc/types instead, named after its type (for example ORDERS05.xsd).`
				);
			const imported = await importIdocType(upload);
			notice = `${imported.replaced ? 'Replaced' : 'Imported'} the IDoc type ${imported.name}.`;
		});
	}

	function startNew() {
		const name = chosenType?.name;
		if (!name) return;
		void run(async () => {
			const type = await fresh(getIdocType(name));
			problems = [];
			editing = {
				type,
				name: `${type.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}-new.xml`,
				description: '',
				control: {
					DIRECT: '2',
					// The schema fixes them: the basic type, and for an extension its name.
					IDOCTYP: type.basicType ?? type.name,
					...(type.extension ? { CIMTYP: type.extension } : {}),
					MESTYP: '',
					SNDPOR: 'XMLPWMOCK',
					SNDPRT: 'LS',
					SNDPRN: 'PWMOCK',
					RCVPRT: 'LS'
				},
				segments: type.segments.flatMap((def) =>
					Array.from({ length: def.min }, () => newSegment(def))
				),
				soap: false,
				replace: false
			};
		});
	}

	function edit(name: string) {
		void run(async () => {
			const sample = await fresh(getIdocSampleToEdit(name));
			const type = await fresh(getIdocType(sample.type));
			problems = sample.problems;
			editing = {
				type,
				from: name,
				name,
				description: sample.description,
				control: { ...sample.idoc.control },
				segments: inTypeOrder(
					sample.idoc.segments.map((s) => editedSegment(s)),
					type.segments
				),
				soap: sample.soap,
				replace: false
			};
		});
	}

	function save() {
		const current = editing;
		if (!current) return;
		void run(async () => {
			const result = await saveIdocSample({
				name: current.name.trim(),
				description: current.description,
				idoc: { control: current.control, segments: current.segments.map((s) => plainSegment(s)) },
				soap: current.soap,
				overwrite: current.name.trim() === current.from || current.replace
			});
			if (!result.saved) {
				problems = result.problems;
				error = 'The IDoc does not fit its type: see below.';
				return;
			}
			problems = [];
			current.from = current.name.trim();
			notice = `Saved ${current.from}. It is in the sample lists of the Mock IDoc page, and tests read it from sap-tests/idoc/samples.`;
		});
	}

	function remove(name: string) {
		if (!confirm(`Delete the sample ${name}?`)) return;
		void run(async () => {
			await deleteIdocSample(name);
			if (editing?.from === name) editing = null;
			notice = `Deleted ${name}.`;
		});
	}

	const typed = (set: (value: string) => void) => (e: Event) =>
		set((e.target as HTMLInputElement).value);

	// A link from elsewhere (?sample=…) opens that sample once the page is there.
	const linked = page.url.searchParams.get('sample');
	if (browser && linked) edit(linked);
</script>

<div class="page-head">
	<ui5-title level="H2">IDoc samples</ui5-title>
	<span class="spacer"></span>
	<a href={idocHref()}>Back to Mock IDoc</a>
</div>

<p class="muted intro">
	Build sample IDocs from the structure of their IDoc type and save them in sap-tests/idoc/samples,
	where tests and the Mock IDoc page use them. The structure comes from the type's XML schema: in
	SAP, WE60, enter the basic type (and the extension, if any), then Documentation → XML Schema, and
	import the file here.
</p>

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if notice}
	<ui5-message-strip design="Positive" onclose={() => (notice = null)}>{notice}</ui5-message-strip>
{/if}

<div class="grid">
	<ui5-card>
		<ui5-card-header slot="header" title-text="IDoc types" subtitle-text="From sap-tests/idoc/types"
		></ui5-card-header>
		<div class="card-body">
			{#each types.current ?? [] as type (type.file)}
				<div class="line" data-type={type.name ?? type.file}>
					{#if type.name}
						<span class="mono">{type.name}</span>
						<span>{type.description ?? ''}</span>
						<span class="muted">{type.segments} segments</span>
					{:else}
						<span class="mono">{type.file}</span>
						<ui5-tag design="Negative">Not readable</ui5-tag>
						<span class="muted">{type.error}</span>
					{/if}
				</div>
			{:else}
				<span class="muted">No IDoc type imported yet.</span>
			{/each}
			<div class="row">
				<input
					bind:this={picker}
					class="picker"
					type="file"
					accept=".xsd,.xml"
					aria-label="XML schema of an IDoc type"
					onchange={(e) => importSchema(e.currentTarget.files)}
				/>
				<ui5-button icon="attachment" disabled={busy || undefined} onclick={() => picker?.click()}>
					Import a schema (WE60)…
				</ui5-button>
			</div>
		</div>
	</ui5-card>

	<ui5-card>
		<ui5-card-header slot="header" title-text="Samples" subtitle-text="In sap-tests/idoc/samples"
		></ui5-card-header>
		<div class="card-body">
			{#each samples.current ?? [] as sample (sample.name)}
				<div class="line" data-sample={sample.name}>
					<span class="mono">{sample.name}</span>
					{#if sample.type}<span class="muted mono">{sample.type}</span>{/if}
					{#if sample.inbound !== undefined}
						<ui5-tag design="Neutral" hide-state-icon>
							{sample.inbound ? 'Into SAP' : 'From SAP'}
						</ui5-tag>
					{/if}
					<span class="spacer"></span>
					<ui5-button
						design="Transparent"
						accessible-name={`Edit ${sample.name}`}
						disabled={busy || undefined}
						onclick={() => edit(sample.name)}
					>
						Edit
					</ui5-button>
					<ui5-button
						icon="delete"
						design="Transparent"
						accessible-name={`Delete ${sample.name}`}
						disabled={busy || undefined}
						onclick={() => remove(sample.name)}
					></ui5-button>
				</div>
			{/each}
			{#if chosenType}
				<div class="row">
					<ui5-select
						accessible-name="IDoc type of the new sample"
						onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
							(newType = e.detail.selectedOption.dataset.value ?? '')}
					>
						{#each readableTypes as type (type.file)}
							<ui5-option
								data-value={type.name}
								selected={type.name === chosenType.name || undefined}
							>
								{type.name}
							</ui5-option>
						{/each}
					</ui5-select>
					<ui5-button icon="add" disabled={busy || undefined} onclick={startNew}>
						New sample of {chosenType.name}
					</ui5-button>
				</div>
			{/if}
		</div>
	</ui5-card>
</div>

{#if editing}
	<ui5-card class="editor">
		<ui5-card-header
			slot="header"
			title-text={editing.from ? `Edit ${editing.from}` : `New sample of ${editing.type.name}`}
			subtitle-text={`${editing.type.name}${editing.type.description ? ` · ${editing.type.description}` : ''}`}
		></ui5-card-header>
		<div class="card-body">
			<div class="form">
				<ui5-label for="sample-name" show-colon required>File name</ui5-label>
				<ui5-input
					id="sample-name"
					value={editing.name}
					oninput={typed((v) => editing && (editing.name = v))}
				></ui5-input>
				{#if nameTaken}
					<span></span>
					<ui5-checkbox
						text={`Replace the existing ${editing.name}`}
						checked={editing.replace || undefined}
						onchange={() => editing && (editing.replace = !editing.replace)}
					></ui5-checkbox>
				{/if}
				<ui5-label for="sample-description" show-colon required>Description</ui5-label>
				<ui5-input
					id="sample-description"
					placeholder="One sentence: what the IDoc is for, shown in the sample lists"
					value={editing.description}
					oninput={typed((v) => editing && (editing.description = v))}
				></ui5-input>
				<ui5-label for="sample-direction" show-colon>Direction</ui5-label>
				<ui5-select
					id="sample-direction"
					onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
						if (editing) editing.control.DIRECT = e.detail.selectedOption.dataset.value ?? '2';
					}}
				>
					<ui5-option data-value="2" selected={editing.control.DIRECT === '2' || undefined}>
						Into SAP (DIRECT 2): sent with "Send IDocs into SAP"
					</ui5-option>
					<ui5-option data-value="1" selected={editing.control.DIRECT !== '2' || undefined}>
						From SAP (DIRECT 1): sent to the receiver with "Try it without SAP"
					</ui5-option>
				</ui5-select>
			</div>

			<ui5-title level="H5">Control record (EDI_DC40)</ui5-title>
			<div class="form">
				{#each CONTROL as [field, label] (field)}
					<ui5-label for={`c-${field}`} show-colon>{label}</ui5-label>
					<ui5-input
						id={`c-${field}`}
						data-field={field}
						value={editing.control[field] ?? ''}
						oninput={typed((v) => editing && (editing.control[field] = v))}
					></ui5-input>
				{/each}
			</div>

			<ui5-title level="H5">Segments</ui5-title>
			<IdocSegmentEditor defs={editing.type.segments} items={editing.segments} />

			{#if problems.length > 0}
				<ui5-message-strip design="Critical" hide-close-button>
					Where the IDoc does not fit {editing.type.name}:
					<ul>
						{#each problems as problem, index (index)}
							<li><span class="mono">{problem.path}</span>: {problem.message}</li>
						{/each}
					</ul>
				</ui5-message-strip>
			{/if}

			<div class="row">
				<ui5-button
					design="Emphasized"
					icon="accept"
					disabled={busy || (nameTaken && !editing.replace) || undefined}
					onclick={save}
				>
					Save
				</ui5-button>
				<ui5-button
					design="Transparent"
					disabled={busy || undefined}
					onclick={() => (editing = null)}
				>
					Close
				</ui5-button>
			</div>
		</div>
	</ui5-card>
{/if}

<style>
	.page-head {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.spacer {
		flex: 1;
	}
	.intro {
		max-width: 60rem;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr));
		gap: 1rem;
		margin-block: 1rem;
	}
	.card-body {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 1rem;
	}
	.line,
	.row {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.form {
		display: grid;
		grid-template-columns: max-content minmax(0, 32rem);
		gap: 0.5rem 0.75rem;
		align-items: center;
	}
	.editor {
		display: block;
	}
	.form ui5-input,
	.form ui5-select {
		width: 100%;
	}
	.picker {
		display: none;
	}
	.muted {
		color: var(--sapContent_LabelColor);
	}
	.mono {
		font-family: var(--sapContent_MonospaceFontFamily, monospace);
	}
	ul {
		margin: 0.25rem 0 0;
		padding-inline-start: 1.25rem;
	}
</style>
