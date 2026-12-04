<script lang="ts">
	import { flowHref, settingsHref } from '#lib/client/links.js';
	import { errorMessage } from '#lib/client/run-actions.js';
	import { view } from '#lib/client/view.svelte.js';
	import {
		browseSignavio,
		getImportedProcess,
		getImportedProcesses,
		getSignavioCoverage,
		getSignavioProcess,
		getSignavioSetup,
		importSignavioProcess,
		removeImportedProcess,
		searchSignavio
	} from '#lib/remote/signavio.remote.js';
	import { statusDesign, statusLabel, when } from '#lib/shared/format.js';
	import {
		PROCESS_LINK_TEXT,
		processLinkText,
		type ImportedProcess,
		type LinkedTest,
		type ProcessChanges,
		type ProcessCoverage,
		type ProcessStep,
		type ProcessStepKind,
		type SignavioFolder,
		type SignavioImportResult,
		type StepDifference
	} from '#lib/shared/signavio.js';

	const setup = getSignavioSetup();
	const ready = $derived(setup.current?.missing.length === 0 && !setup.current.problem);
	const pageSize = $derived(setup.current?.pageSize ?? 50);

	// The way from the workspace to the open folder. Empty: the folders the workspace starts with.
	let trail = $state.raw<SignavioFolder[]>([]);
	let draft = $state('');
	// A search replaces the folders until it is cleared.
	let search = $state.raw<{ text: string; offset: number } | null>(null);

	const content = $derived(
		ready && !search ? browseSignavio({ folder: trail.at(-1)?.id ?? null }) : undefined
	);
	const found = $derived(ready && search ? searchSignavio(search) : undefined);
	const models = $derived(search ? found?.current?.models : content?.current?.models);

	// The processes stored in the app, by the ID of their model.
	const imported = getImportedProcesses();
	const importedById = $derived(new Map((imported.current ?? []).map((p) => [p.model.id, p])));

	// The process whose steps are shown: as Signavio has it now, or as it was imported into the app.
	let shown = $state.raw<{ id: string; name: string; from: 'signavio' | 'app' } | null>(null);
	const process = $derived(
		shown
			? shown.from === 'app'
				? getImportedProcess(shown.id)
				: getSignavioProcess(shown.id)
			: undefined
	);
	const inApp = $derived(shown ? importedById.get(shown.id) : undefined);

	// The tests that name a step of an imported process in their annotations.
	const coverage = getSignavioCoverage();
	// Only on the stored steps: the links are sorted to those, not to what Signavio has now.
	const covered = $derived(
		shown?.from === 'app' && inApp ? coverage.current?.processes[shown.id] : undefined
	);
	const testsByStep = $derived(new Map((covered?.steps ?? []).map((s) => [s.step, s.tests])));

	/** Whether a step's ID can stand in a link: only then is the line offered to be copied. */
	const linkable = (model: string, step: ProcessStep) =>
		PROCESS_LINK_TEXT.test(processLinkText(model, step.id));

	// The link of a step as a test carries it, shown after "Copy link" so it can also be typed.
	let copied = $state.raw<{
		model: string;
		name: string;
		text: string;
		onClipboard: boolean;
	} | null>(null);

	async function copyLink(model: string, step: ProcessStep) {
		const text = `annotation: { type: 'signavio', description: '${processLinkText(model, step.id)}' }`;
		// Shown at once: the clipboard may be refused, or not answer while the page has no focus.
		if (!linkable(model, step)) return;
		const link = { model, name: title(step), text, onClipboard: false };
		copied = link;
		try {
			await navigator.clipboard.writeText(text);
			if (copied === link) copied = { ...link, onClipboard: true };
		} catch {
			// The line stays on the page to be copied by hand.
		}
	}

	/** The tests linked to steps an import changed or removed: they may no longer fit. */
	function testsToCheck(changes: ProcessChanges, tests: ProcessCoverage | undefined): LinkedTest[] {
		if (!tests) return [];
		const ids = new Set([...changes.changed, ...changes.removed].map((s) => s.id));
		const affected = [
			...tests.steps.filter((s) => ids.has(s.step)).flatMap((s) => s.tests),
			...tests.lost.filter((l) => ids.has(l.step)).flatMap((l) => l.tests)
		];
		return [...new Map(affected.map((t) => [`${t.key}:${t.line}`, t])).values()];
	}

	let busy = $state(false);
	let error = $state<string | null>(null);
	let lastImport = $state.raw<SignavioImportResult | null>(null);

	async function runImport(id: string) {
		busy = true;
		error = null;
		lastImport = null;
		try {
			lastImport = await importSignavioProcess(id);
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	async function remove(stored: ImportedProcess) {
		if (!confirm(`Remove "${stored.model.name}" from the app? Nothing changes in Signavio.`))
			return;
		busy = true;
		error = null;
		try {
			await removeImportedProcess(stored.model.id);
			if (lastImport?.process.model.id === stored.model.id) lastImport = null;
			if (shown?.id === stored.model.id && shown.from === 'app') shown = null;
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

	/** What an import changed, in one line; empty when it changed nothing. */
	function changeSummary(changes: ProcessChanges): string {
		return [
			changes.added.length > 0 && `${count(changes.added.length, 'step', 'steps')} added`,
			changes.removed.length > 0 && `${changes.removed.length} removed`,
			changes.changed.length > 0 && `${changes.changed.length} changed`
		]
			.filter(Boolean)
			.join(', ');
	}

	/** The two revisions an import lies between: "revision 5 to 7". */
	const revisions = (changes: ProcessChanges) =>
		changes.fromRevision === undefined || changes.toRevision === undefined
			? ''
			: changes.fromRevision === changes.toRevision
				? `revision ${changes.toRevision}`
				: `revision ${changes.fromRevision} to ${changes.toRevision}`;

	/** The same in brackets after a space, or nothing when Signavio gave no revision numbers. */
	const inRevisions = (changes: ProcessChanges) =>
		revisions(changes) ? ` (${revisions(changes)})` : '';

	const DIFFERS: Record<StepDifference, string> = {
		name: 'name',
		kind: 'kind',
		lane: 'lane',
		flow: 'connections'
	};

	function find() {
		const text = draft.trim();
		search = text ? { text, offset: 0 } : null;
	}

	function clearSearch() {
		draft = '';
		search = null;
	}

	function open(folder: SignavioFolder) {
		trail = [...trail, folder];
	}

	/** Back to a folder on the way, or with -1 to the start. */
	function back(index: number) {
		trail = trail.slice(0, index + 1);
	}

	const KIND: Record<ProcessStepKind, string> = {
		task: 'Task',
		subprocess: 'Sub-process',
		gateway: 'Decision',
		start: 'Start',
		end: 'End',
		event: 'Event'
	};

	const steps = $derived(process?.current?.outline.steps ?? []);
	const stepNames = $derived(new Map(steps.map((s) => [s.id, s.name])));
	const stepKinds = $derived(new Map(steps.map((s) => [s.id, s.kind])));
	const tasks = $derived(steps.filter((s) => s.kind === 'task').length);
	const lanes = $derived((process?.current?.outline.pools ?? []).flatMap((p) => p.lanes));

	/** What a step is called in the list: its label, or what it is where the diagram gives none. */
	const title = (step: ProcessStep) =>
		step.name || `(${KIND[step.kind].toLowerCase()} without a label)`;

	/** Where the flow goes on from a step, in words. */
	function onward(step: ProcessStep): string {
		return step.next
			.map(({ to, label }) => {
				const kind = stepKinds.get(to);
				// A step without a label is named by what it is: "the end", "the decision".
				const target =
					stepNames.get(to) || (kind ? `the ${KIND[kind].toLowerCase()}` : 'the next step');
				return label ? `${label}: ${target}` : target;
			})
			.join(' · ');
	}
</script>

{#snippet testLink(test: LinkedTest)}
	<span class="linked">
		<ui5-link href={flowHref(test.key)} tooltip={test.file}>{test.title}</ui5-link>
		<ui5-tag design={statusDesign(test.status)}>{statusLabel(test.status)}</ui5-tag>
	</span>
{/snippet}

{#snippet changeList(changes: ProcessChanges, tests: ProcessCoverage | undefined)}
	{@const check = testsToCheck(changes, tests)}
	<ul class="changes">
		{#if changes.added.length > 0}
			<li><strong>Added:</strong> {changes.added.map((s) => title(s)).join(', ')}</li>
		{/if}
		{#if changes.removed.length > 0}
			<li><strong>Removed:</strong> {changes.removed.map((s) => title(s)).join(', ')}</li>
		{/if}
		{#each changes.changed as change (change.id)}
			<li>
				<strong>Changed:</strong>
				{#if change.differs.includes('name')}
					{title(change.was)} is now {title(change.now)}
				{:else}
					{title(change.now)}
				{/if}
				<span class="muted">({change.differs.map((d) => DIFFERS[d]).join(', ')})</span>
			</li>
		{/each}
		{#if check.length > 0}
			<li>
				<strong>Tests to check:</strong>
				{#each check as test (`${test.key}:${test.line}`)}{@render testLink(test)}{/each}
			</li>
		{/if}
	</ul>
{/snippet}

<div class="page-head">
	<ui5-title level="H2">Processes from Signavio</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		Reads process models from SAP Signavio Process Manager through its API, signed in as the
		technical user from <a href={settingsHref()}>Settings</a>. A BPMN diagram is read from its BPMN
		2.0 export into a list of steps, each with its BPMN ID, lane and connections. "Import" stores
		the export and the steps in the app's database; importing again replaces them and compares the
		steps by their BPMN ID. A test is linked to a step by a Playwright annotation of type "signavio"
		with the model ID, "#" and the step's BPMN ID; "Copy link" on an imported step gives that line.
		Nothing is written to Signavio.
	{:else}
		Look up the processes modelled in SAP Signavio, see the steps of each one, and import those you
		test into the app. An imported process shows per step the tests linked to it and their latest
		result. Signavio stays the place where processes are changed: nothing is written back.
	{/if}
</ui5-message-strip>

{#if setup.current && !ready}
	<ui5-message-strip design="Critical" hide-close-button>
		{#if setup.current.problem}
			{setup.current.problem}
		{:else}
			The connection to Signavio is not set up yet{view.technical
				? `: ${setup.current.missing.join(', ')}`
				: ''}.
		{/if}
		<a href={settingsHref()}>Open Settings</a>
	</ui5-message-strip>
{/if}

{#if coverage.current && coverage.current.elsewhere.length > 0}
	<ui5-message-strip design="Critical" hide-close-button>
		Tests are linked to a process that is not imported. Import it again, or correct the link in the
		test:
		<ul class="changes">
			{#each coverage.current.elsewhere as other (other.model)}
				<li>
					<span class="mono">{other.model}</span>:
					{#each other.tests as test (`${test.key}:${test.line}`)}{@render testLink(test)}{/each}
				</li>
			{/each}
		</ul>
	</ui5-message-strip>
{/if}

{#if imported.current && imported.current.length > 0}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text="Imported processes"
			subtitle-text="As they were in Signavio when they were imported"
		></ui5-card-header>
		<div class="card-body">
			<ui5-table accessible-name="Imported processes">
				<ui5-table-header-row slot="headerRow">
					<ui5-table-header-cell min-width="16rem">Process</ui5-table-header-cell>
					<ui5-table-header-cell>Revision</ui5-table-header-cell>
					<ui5-table-header-cell min-width="12rem">Imported</ui5-table-header-cell>
					<ui5-table-header-cell min-width="8rem">Steps</ui5-table-header-cell>
					<ui5-table-header-cell min-width="10rem">Tests</ui5-table-header-cell>
					<ui5-table-header-cell min-width="14rem">Last change</ui5-table-header-cell>
					<ui5-table-header-cell min-width="12rem">Actions</ui5-table-header-cell>
				</ui5-table-header-row>
				{#each imported.current as stored (stored.model.id)}
					<ui5-table-row>
						<ui5-table-cell>
							<div>
								<ui5-link href={stored.model.link} target="_blank" tooltip="Open in Signavio">
									{stored.model.name}
								</ui5-link>
								{#if view.technical}<div class="muted mono">{stored.model.id}</div>{/if}
							</div>
						</ui5-table-cell>
						<ui5-table-cell>{stored.model.revision ?? ''}</ui5-table-cell>
						<ui5-table-cell>
							<div>
								{when(stored.importedAt)}
								{#if stored.importedBy}<div class="muted">by {stored.importedBy}</div>{/if}
							</div>
						</ui5-table-cell>
						<ui5-table-cell>
							{count(stored.steps, 'step', 'steps')}, {count(stored.tasks, 'task', 'tasks')}
						</ui5-table-cell>
						<ui5-table-cell>
							{#if coverage.current?.processes[stored.model.id]}
								{@const tests = coverage.current.processes[stored.model.id]}
								<div>
									{tests?.tasks ?? 0} of {count(stored.tasks, 'task', 'tasks')} with a test
									{#if tests && tests.lost.length > 0}
										<div>
											<ui5-tag design="Critical">
												{count(tests.lost.length, 'link', 'links')} to a missing step
											</ui5-tag>
										</div>
									{/if}
								</div>
							{/if}
						</ui5-table-cell>
						<ui5-table-cell>
							{#if stored.changes}
								<div>
									{changeSummary(stored.changes)}
									<div class="muted">{revisions(stored.changes)}</div>
								</div>
							{:else}
								<span class="muted">Imported once</span>
							{/if}
						</ui5-table-cell>
						<ui5-table-cell>
							<div class="row">
								<ui5-button
									design={shown?.id === stored.model.id && shown.from === 'app'
										? 'Emphasized'
										: 'Default'}
									accessible-name="Show the imported steps of {stored.model.name}"
									onclick={() =>
										(shown = { id: stored.model.id, name: stored.model.name, from: 'app' })}
								>
									Show steps
								</ui5-button>
								<ui5-button
									design="Transparent"
									icon="delete"
									accessible-name="Remove {stored.model.name} from the app"
									disabled={busy || undefined}
									onclick={() => remove(stored)}
								>
									Remove
								</ui5-button>
							</div>
						</ui5-table-cell>
					</ui5-table-row>
				{/each}
			</ui5-table>
		</div>
	</ui5-card>
{/if}

{#if ready}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text="Models in Signavio"
			subtitle-text={setup.current?.server ? `The workspace on ${setup.current.server}` : ''}
		></ui5-card-header>
		<div class="card-body">
			<div class="row">
				<ui5-input
					class="search"
					value={draft}
					placeholder="Part of the name"
					accessible-name="Search models by name"
					oninput={(e: Event) => (draft = (e.target as HTMLInputElement).value)}
					onkeydown={(e: KeyboardEvent) => e.key === 'Enter' && find()}
				></ui5-input>
				<ui5-button icon="search" onclick={find}>Search</ui5-button>
				{#if search}
					<ui5-button design="Transparent" onclick={clearSearch}>Back to the folders</ui5-button>
				{/if}
			</div>

			{#if search}
				<p class="muted">Models that match "{search.text}"</p>
			{:else}
				<nav class="trail" aria-label="Folder">
					<ui5-button
						design="Transparent"
						disabled={trail.length === 0 || undefined}
						onclick={() => back(-1)}
					>
						Workspace
					</ui5-button>
					{#each trail as folder, index (folder.id)}
						<span class="muted" aria-hidden="true">/</span>
						<ui5-button
							design="Transparent"
							disabled={index === trail.length - 1 || undefined}
							onclick={() => back(index)}
						>
							{folder.name}
						</ui5-button>
					{/each}
				</nav>
			{/if}

			{#if (search ? found : content)?.error}
				<ui5-message-strip design="Negative" hide-close-button>
					{errorMessage((search ? found : content)?.error)}
				</ui5-message-strip>
			{:else if !models}
				<ui5-busy-indicator active></ui5-busy-indicator>
			{:else}
				{#if !search && content?.current}
					{#if content.current.folders.length > 0}
						<ul class="folders" aria-label="Folders">
							{#each content.current.folders as folder (folder.id)}
								<li>
									<ui5-button
										design="Transparent"
										icon="navigation-right-arrow"
										onclick={() => open(folder)}
									>
										{folder.name}
									</ui5-button>
								</li>
							{/each}
						</ul>
					{/if}
				{/if}

				{#if models.length === 0}
					<p class="muted">
						{#if search}
							No model matches.
						{:else if trail.length === 0}
							Open a folder to see its models.
						{:else if content?.current?.folders.length === 0}
							This folder is empty.
						{:else}
							No models directly in this folder.
						{/if}
					</p>
				{:else}
					<ui5-table accessible-name="Models in Signavio">
						<ui5-table-header-row slot="headerRow">
							<ui5-table-header-cell min-width="16rem">Model</ui5-table-header-cell>
							<ui5-table-header-cell min-width="10rem">Type</ui5-table-header-cell>
							<ui5-table-header-cell>Revision</ui5-table-header-cell>
							<ui5-table-header-cell min-width="10rem">Changed</ui5-table-header-cell>
							<ui5-table-header-cell min-width="8rem">Steps</ui5-table-header-cell>
						</ui5-table-header-row>
						{#each models as model (model.id)}
							<ui5-table-row>
								<ui5-table-cell>
									<div>
										<ui5-link href={model.link} target="_blank" tooltip="Open in Signavio">
											{model.name}
										</ui5-link>
										<div class="muted">
											{search && model.folder ? model.folder : ''}{view.technical
												? `${search && model.folder ? ' · ' : ''}${model.id}`
												: ''}
										</div>
										{#if importedById.get(model.id)}
											{@const stored = importedById.get(model.id)}
											{@const behind =
												stored?.model.revision !== undefined &&
												model.revision !== undefined &&
												stored.model.revision < model.revision}
											<ui5-tag design={behind ? 'Critical' : 'Positive'}>
												{behind ? `Imported at revision ${stored?.model.revision}` : 'Imported'}
											</ui5-tag>
										{/if}
									</div>
								</ui5-table-cell>
								<ui5-table-cell>{model.type ?? ''}</ui5-table-cell>
								<ui5-table-cell>{model.revision ?? ''}</ui5-table-cell>
								<ui5-table-cell>{when(model.updated)}</ui5-table-cell>
								<ui5-table-cell>
									{#if model.bpmn}
										<ui5-button
											design={shown?.id === model.id && shown.from === 'signavio'
												? 'Emphasized'
												: 'Default'}
											accessible-name="Show the steps of {model.name}"
											onclick={() => (shown = { id: model.id, name: model.name, from: 'signavio' })}
										>
											Show steps
										</ui5-button>
									{:else}
										<span class="muted">Not a BPMN diagram</span>
									{/if}
								</ui5-table-cell>
							</ui5-table-row>
						{/each}
					</ui5-table>
				{/if}

				{#if search && found?.current && found.current.total > 0}
					{@const result = found.current}
					<div class="row pager">
						<span class="muted">
							{result.offset + 1}–{result.offset + result.models.length} of {result.total}
						</span>
						<ui5-button
							design="Transparent"
							disabled={result.offset === 0 || undefined}
							onclick={() =>
								(search = {
									text: search?.text ?? '',
									offset: Math.max(0, result.offset - pageSize)
								})}
						>
							Previous
						</ui5-button>
						<ui5-button
							design="Transparent"
							disabled={result.offset + pageSize >= result.total || undefined}
							onclick={() =>
								(search = { text: search?.text ?? '', offset: result.offset + pageSize })}
						>
							Next
						</ui5-button>
					</div>
				{/if}
			{/if}
		</div>
	</ui5-card>
{/if}

{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}

{#if lastImport}
	{@const done = lastImport}
	<ui5-message-strip design="Positive" onclose={() => (lastImport = null)}>
		{#if !done.replaced || !done.changes}
			Imported "{done.process.model.name}"{done.process.model.revision === undefined
				? ''
				: ` at revision ${done.process.model.revision}`}: {count(
				done.process.steps,
				'step',
				'steps'
			)}.
		{:else if changeSummary(done.changes)}
			Imported "{done.process.model.name}" again{inRevisions(done.changes)}: {changeSummary(
				done.changes
			)}.
			{@render changeList(done.changes, coverage.current?.processes[done.process.model.id])}
		{:else}
			Imported "{done.process.model.name}" again: no step changed.
		{/if}
	</ui5-message-strip>
{/if}

{#if shown && process}
	<ui5-card class="block">
		<ui5-card-header
			slot="header"
			title-text="Steps of {shown.name}"
			subtitle-text={process.current
				? `${shown.from === 'app' ? 'As imported' : 'In Signavio now'} · ${count(tasks, 'task', 'tasks')}${lanes.length ? ` · ${lanes.join(', ')}` : ''}`
				: ''}
		></ui5-card-header>
		<div class="card-body">
			{#if process.error}
				<ui5-message-strip design="Negative" hide-close-button>
					{errorMessage(process.error)}
				</ui5-message-strip>
			{:else if !process.current}
				<ui5-busy-indicator active></ui5-busy-indicator>
			{:else}
				{@const model = process.current.model}
				<div class="row facts">
					<span class="muted">
						{#if shown.from === 'app'}
							Revision {model.revision ?? '–'}, imported {when(inApp?.importedAt)}{inApp?.importedBy
								? ` by ${inApp.importedBy}`
								: ''}.
						{:else}
							Revision {model.revision ?? '–'}, changed {when(model.updated)}.
							{#if inApp}
								In the app: revision {inApp.model.revision ?? '–'}, imported {when(
									inApp.importedAt
								)}.
							{/if}
						{/if}
						<ui5-link href={model.link} target="_blank">Open in Signavio</ui5-link>
					</span>
					{#if ready}
						<ui5-button
							icon="download"
							design={inApp ? 'Default' : 'Emphasized'}
							disabled={busy || undefined}
							onclick={() => shown && runImport(shown.id)}
						>
							{inApp ? 'Import again' : 'Import'}
						</ui5-button>
					{/if}
					{#if busy}<ui5-busy-indicator active size="S"></ui5-busy-indicator>{/if}
				</div>
				{#if shown.from === 'app' && inApp?.changes}
					<div class="last-change">
						<span class="muted">
							What the last change brought{inRevisions(inApp.changes)}:
						</span>
						{@render changeList(inApp.changes, covered)}
					</div>
				{/if}
				{#if covered && covered.lost.length > 0}
					<ui5-message-strip design="Critical" hide-close-button>
						Tests are linked to steps this process does not have, for example because they were
						removed in Signavio:
						<ul class="changes">
							{#each covered.lost as lost (lost.step)}
								<li>
									<span class="mono">{lost.step}</span>:
									{#each lost.tests as test (`${test.key}:${test.line}`)}{@render testLink(
											test
										)}{/each}
								</li>
							{/each}
						</ul>
					</ui5-message-strip>
				{/if}
				{#if covered && covered.whole.length > 0}
					<p class="whole">
						<span class="muted">Tests for the process as a whole:</span>
						{#each covered.whole as test (`${test.key}:${test.line}`)}{@render testLink(
								test
							)}{/each}
					</p>
				{/if}
				{#if copied && copied.model === shown.id}
					<ui5-message-strip design="Information" onclose={() => (copied = null)}>
						{copied.onClipboard ? 'Copied the link' : 'The link'} for "{copied.name}". It goes into
						the test between the title and the function:
						<code>test('…', &#123; {copied.text} &#125;, async (…) =&gt; …)</code>
					</ui5-message-strip>
				{/if}
				<ui5-table accessible-name="Steps of {shown.name}">
					<ui5-table-header-row slot="headerRow">
						<ui5-table-header-cell width="3rem">No.</ui5-table-header-cell>
						<ui5-table-header-cell min-width="14rem">Step</ui5-table-header-cell>
						<ui5-table-header-cell>Kind</ui5-table-header-cell>
						<ui5-table-header-cell min-width="10rem">Lane</ui5-table-header-cell>
						<ui5-table-header-cell min-width="14rem">Goes on to</ui5-table-header-cell>
						{#if covered}
							<ui5-table-header-cell min-width="16rem">Tests</ui5-table-header-cell>
						{/if}
					</ui5-table-header-row>
					{#each steps as step, index (step.id)}
						<ui5-table-row>
							<ui5-table-cell>{index + 1}</ui5-table-cell>
							<ui5-table-cell>
								<div class={[step.inside && 'inside']}>
									<span class={[step.kind === 'task' && 'task', !step.name && 'muted']}>
										{title(step)}
									</span>
									{#if step.inside}
										<div class="muted">in {stepNames.get(step.inside) || 'a sub-process'}</div>
									{/if}
									{#if view.technical}
										<div class="muted mono">{step.id} · {step.element}</div>
									{/if}
								</div>
							</ui5-table-cell>
							<ui5-table-cell>{KIND[step.kind]}</ui5-table-cell>
							<ui5-table-cell>{step.lane ?? ''}</ui5-table-cell>
							<ui5-table-cell>{onward(step)}</ui5-table-cell>
							{#if covered}
								{@const tests = testsByStep.get(step.id) ?? []}
								<ui5-table-cell>
									<div class="tests">
										{#each tests as test (`${test.key}:${test.line}`)}{@render testLink(
												test
											)}{/each}
										{#if tests.length === 0 && step.kind === 'task'}
											<ui5-tag design="Critical">No test</ui5-tag>
										{/if}
										{#if linkable(shown.id, step)}
											<ui5-button
												design="Transparent"
												accessible-name="Copy the link for {title(step)}"
												tooltip="Copy the line that links a test to this step"
												onclick={() => shown && copyLink(shown.id, step)}
											>
												Copy link
											</ui5-button>
										{:else}
											<span class="muted">
												Cannot be linked: its ID has characters a link does not take
											</span>
										{/if}
									</div>
								</ui5-table-cell>
							{/if}
						</ui5-table-row>
					{/each}
				</ui5-table>
			{/if}
		</div>
	</ui5-card>
{/if}

<style>
	.block {
		margin-bottom: 1rem;
	}
	.search {
		flex: 1;
		min-width: 12rem;
		max-width: 32rem;
	}
	.trail {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.125rem;
		margin: 0.5rem 0;
	}
	.folders {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 0.75rem;
		margin: 0 0 0.75rem;
		padding: 0;
		list-style: none;
	}
	.pager {
		justify-content: flex-end;
		margin-top: 0.5rem;
	}
	.task {
		font-weight: 600;
	}
	.facts {
		margin-bottom: 0.5rem;
	}
	.changes {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
	}
	.last-change {
		margin-bottom: 0.75rem;
	}
	.inside {
		padding-left: 1.25rem;
	}
	.tests {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
	}
	.linked {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		margin-right: 0.5rem;
	}
	.whole {
		margin: 0 0 0.75rem;
	}
</style>
