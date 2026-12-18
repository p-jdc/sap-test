import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { PRINT_WIDTH, slug, tsString } from './octane-import.js';
import { TESTS_DIR, TESTS_ROOT, toPosix, within } from './paths.js';
import { signInSystems, systemsOfFiles } from './systems.js';
import {
	sampleValues,
	SCOPE_ITEM,
	withoutSamples,
	type BpImportResult,
	type BpProcedure,
	type BpScript
} from '#lib/shared/best-practices.js';
import type { ImportedFile } from '#lib/shared/octane.js';

/**
 * Imports the test procedures of an SAP Best Practices test script into the test project: per
 * procedure a plan in sap-tests/specs (the planner agent's format, which a person checks and the
 * generator agent turns into code) and a test file with one empty `test.step` per step, marked
 * `test.fixme` until it is filled in. The browser read the script from its .docx file
 * (src/lib/shared/best-practices.ts); the file itself never reaches the server.
 */

export class BestPracticesError extends Error {}

const SPECS_DIR = resolve(TESTS_ROOT, 'specs');

const two = (n: number) => String(n).padStart(2, '0');

/** The start of every file imported from one procedure: `bp-<scope item>-<number>-`. */
const prefix = (scopeItem: string, n: number) => `bp-${scopeItem.toLowerCase()}-${two(n)}-`;

/** The key of a procedure among the imported files: `<scope item>-<number>`, such as `BD9-01`. */
export const procedureKey = (scopeItem: string, n: number) =>
	`${scopeItem.toUpperCase()}-${two(n)}`;

const IMPORTED = /(?:^|\/)bp-([0-9a-z]{2,4})-(\d{2,3})-[^/]*$/;

/** The files imported from each procedure before, relative to sap-tests, found by their prefix. */
export function importedFiles(): Map<string, { plan?: string; spec?: string }> {
	const found = new Map<string, { plan?: string; spec?: string }>();
	const note = (file: string, kind: 'plan' | 'spec') => {
		const match = IMPORTED.exec(file);
		if (!match) return;
		const key = procedureKey(match[1] ?? '', Number(match[2]));
		const entry = found.get(key) ?? {};
		// oxlint-disable-next-line secure-coding/detect-object-injection -- kind is 'plan' or 'spec'
		entry[kind] ??= file;
		found.set(key, entry);
	};
	if (existsSync(SPECS_DIR))
		for (const name of readdirSync(SPECS_DIR))
			if (name.endsWith('.plan.md')) note(`specs/${name}`, 'plan');
	if (existsSync(TESTS_DIR))
		for (const name of readdirSync(TESTS_DIR, { recursive: true, encoding: 'utf8' }))
			if (name.endsWith('.spec.ts')) note(`tests/${toPosix(name)}`, 'spec');
	return found;
}

/** The folders a test can be imported into: those the systems record into (systems.json). */
export function importFolders(): string[] {
	return signInSystems().flatMap((s) => s.record.map((t) => t.folder));
}

// ---- Rendering --------------------------------------------------------------------------------

/** One line: a cell of the script holds line breaks, which would break a list item or a comment. */
const oneLine = (text: string) =>
	text
		.split('\n')
		.map((l) => l.replaceAll(/\s+/g, ' ').trim())
		.filter(Boolean)
		.join('; ');

export interface RenderInput {
	script: BpScript;
	procedure: BpProcedure;
	/** The test file, relative to the repository root (`sap-tests/tests/…`). */
	specFile: string;
	/** The plan, relative to the repository root (`sap-tests/specs/…`). */
	planFile: string;
	/** `sap-plugin` as the test file imports it, relative to the file's folder. */
	pluginImport: string;
	/** The seed the agents start from, and the project it belongs to. */
	seed: { file: string; project?: string };
	importedOn: string;
}

const LANGUAGES: Record<string, string> = { EN: 'English', DE: 'German' };

function source(script: BpScript, procedure: BpProcedure): string {
	const about = [
		script.product,
		script.language && (LANGUAGES[script.language] ?? script.language)
	].filter(Boolean);
	return `scope item ${script.scopeItem}, "${oneLine(script.title)}"${about.length > 0 ? ` (${about.join(', ')})` : ''}, test procedure ${procedure.number} of ${script.procedures.length}, file \`${script.fileName.replaceAll('`', '')}\``;
}

const quote = (text: string) => text.split('\n').map((l) => (l ? `> ${l}` : '>'));

export function renderPlan(input: RenderInput): string {
	const { script, procedure } = input;
	const samples = sampleValues(script);
	const clean = (text: string) => oneLine(withoutSamples(text, samples));
	const name = oneLine(procedure.name);
	const lines = [
		`# ${name} (${script.scopeItem})`,
		'',
		'## Application Overview',
		'',
		`Imported on ${input.importedOn} from an SAP Best Practices test script: ${source(script, procedure)}. The script is in SAP Signavio Process Navigator, among the accelerators of the scope item.`,
		''
	];
	if (script.purpose)
		lines.push(
			'**Purpose of the scope item:**',
			'',
			...quote(withoutSamples(script.purpose, samples)),
			''
		);
	const before = script.procedures.filter((p) => p.number < procedure.number);
	if (before.length > 0)
		lines.push(
			`**Before this procedure in the script:** ${before.map((p) => `${p.number}. ${oneLine(p.name)}`).join('; ')}. What this procedure starts from (a document one of them created, say) the test sets up itself, over the API where it can, instead of running those procedures first.`,
			''
		);
	if (procedure.intro)
		lines.push(
			'**In the script before the steps:**',
			'',
			...quote(withoutSamples(procedure.intro, samples)),
			''
		);
	lines.push(
		"**SAP's sample data, not ours.** The script was written for SAP's Best Practices setup, and its values are examples of that setup. Every value the test needs comes from this system: a document the test creates itself, and master data it cannot create from the test data catalog (`sap-tests/test-data/catalog.ts`, with `testData`). The steps below name each sample value by its row in brackets, such as [Sold-to Party]. A row no catalog key covers yet is open: add the key to the catalog, with made-up values in `example.json`, or have the test create the data.",
		''
	);
	if (script.data.length > 0) {
		lines.push('**Data in the script:**', '');
		for (const row of script.data)
			lines.push(
				`- ${oneLine(row.what)}${row.details ? ` (${clean(row.details)})` : ''}: catalog key open.`
			);
		lines.push('');
	}
	if (script.roles.length > 0)
		lines.push(
			`**Roles in the script:** ${script.roles.map((r) => oneLine(r.name) + (r.id ? ` (\`${r.id.replaceAll('`', '')}\`)` : '')).join(', ')}. Match each to a test user of the system by its role key (\`users\` in \`sap-tests/systems.json\`, such as \`sales\`).`,
			''
		);
	lines.push(
		'**Not explored yet.** The steps are those of the script as SAP wrote them. They name no controls or locators: explore the running application (planner agent, or by hand) to add them, and check the plan before code is written from it. Steps of the script that set up data or check it in another app may be better done over the API. Edit the plan here: importing the procedure again replaces this file only when asked to.',
		'',
		'## Test Scenarios',
		'',
		`### 1. ${name}`,
		'',
		`**Seed:** \`${input.seed.file}\`${input.seed.project ? ` (project \`${input.seed.project}\`)` : ''}`,
		'',
		`#### 1.1. ${name}`,
		'',
		`**File:** \`${input.specFile}\``,
		'',
		'**Steps:**',
		''
	);
	for (const [i, step] of procedure.steps.entries()) {
		const called = clean(step.name);
		const instruction = clean(step.instruction);
		// A step without a name of its own is named by the start of its instruction: said once.
		const action =
			!called || instruction.startsWith(called)
				? instruction || called
				: instruction
					? `${called}: ${instruction}`
					: called;
		const expect = clean(step.expected);
		lines.push(`${i + 1}. ${action || 'Check'}${expect ? ` - expect: ${expect}` : ''}`);
	}
	return `${lines.join('\n').trimEnd()}\n`;
}

/** The test file, laid out as the project's formatter would lay it out. */
export function renderSpec(input: RenderInput): string {
	const { script, procedure } = input;
	const samples = sampleValues(script);
	const clean = (text: string) => oneLine(withoutSamples(text, samples));
	const lines = [
		`// Imported from an SAP Best Practices test script: ${clean(source(script, procedure))}.`,
		`// Plan: ${input.planFile}.`,
		"// Each step is a step of SAP's script, with its expected result as a comment. SAP's sample",
		'// values are left out: the data comes from this system (the plan says which). Fill the steps',
		'// in (or have the generator agent do it from the plan), then change test.fixme to test.',
		`import { test } from ${tsString(input.pluginImport)};`,
		''
	];
	const title = tsString(clean(procedure.name) || `Procedure ${procedure.number}`);
	const tag = `{ tag: ${tsString(`@bp-${script.scopeItem}`)} }`;
	const head = `test.fixme(${title}, ${tag}, async () => {`;
	// A call too long for one line gets one argument per line, and its body one more tab.
	const wrapped = head.length > PRINT_WIDTH;
	const indent = wrapped ? '\t\t' : '\t';
	lines.push(
		...(wrapped ? ['test.fixme(', `\t${title},`, `\t${tag},`, '\tasync () => {'] : [head])
	);
	for (const [i, step] of procedure.steps.entries()) {
		const name = `${i + 1}. ${clean(step.name) || 'Check'}`;
		const expected = clean(step.expected);
		lines.push(
			`${indent}await test.step(${tsString(name)}, async () => {`,
			`${indent}\t// ${expected ? `expect: ${expected}` : 'to do'}`,
			`${indent}});`
		);
	}
	if (procedure.steps.length === 0) lines.push(`${indent}// No steps in the script.`);
	lines.push(...(wrapped ? ['\t}', ');'] : ['});']));
	return `${lines.join('\n')}\n`;
}

// ---- Importing --------------------------------------------------------------------------------

export interface ImportInput {
	script: BpScript;
	/** The procedures to import, by their number. */
	numbers: number[];
	/** A folder under tests/ that a system records into. */
	folder: string;
	/** Replace a plan imported before. A test file is never replaced: it may be filled in by now. */
	replacePlans: boolean;
}

function seedFor(specUnderTests: string): RenderInput['seed'] {
	const system = systemsOfFiles([specUnderTests]).get(specUnderTests);
	return system
		? { file: 'sap-tests/tests/_agents/seed-signed-in.spec.ts', project: system.id }
		: { file: 'sap-tests/tests/_agents/seed.spec.ts' };
}

function write(full: string, content: string) {
	mkdirSync(dirname(full), { recursive: true });
	writeFileSync(full, content);
}

/** Writes the plan and the test file of each procedure asked for. */
export function importBestPractices(input: ImportInput, now: Date = new Date()): BpImportResult[] {
	const say = texts(requestLang()).server;
	const { script } = input;
	if (!importFolders().includes(input.folder))
		throw new BestPracticesError(say.bestPractices.noSystem(input.folder));
	if (!SCOPE_ITEM.test(script.scopeItem))
		throw new BestPracticesError(say.bestPractices.noScopeItem);
	const chosen = [...new Set(input.numbers)].map((n) => {
		const procedure = script.procedures.find((p) => p.number === n);
		if (!procedure) throw new BestPracticesError(say.bestPractices.noProcedure(n));
		return procedure;
	});
	const files = importedFiles();
	const importedOn = now.toISOString().slice(0, 10);
	return chosen.map((procedure) => {
		const notes: string[] = [];
		const key = procedureKey(script.scopeItem, procedure.number);
		const existing = files.get(key);
		const name = `${prefix(script.scopeItem, procedure.number)}${slug(procedure.name)}`;
		const planRel = existing?.plan ?? `specs/${name}.plan.md`;
		const specRel = existing?.spec ?? `tests/${input.folder}/${name}.spec.ts`;
		const planFull = within(TESTS_ROOT, planRel);
		const specFull = within(TESTS_ROOT, specRel);
		if (!planFull || !specFull) throw new BestPracticesError(say.bestPractices.invalidName);
		const render: RenderInput = {
			script,
			procedure,
			specFile: `sap-tests/${specRel}`,
			planFile: `sap-tests/${planRel}`,
			pluginImport: toPosix(relative(dirname(specFull), resolve(TESTS_ROOT, 'sap-plugin'))),
			seed: seedFor(specRel.slice('tests/'.length)),
			importedOn
		};
		if (procedure.steps.length === 0) notes.push(say.notes.bpNoSteps);

		let plan: ImportedFile = 'kept';
		if (!existsSync(planFull) || input.replacePlans) {
			plan = existsSync(planFull) ? 'replaced' : 'written';
			write(planFull, renderPlan(render));
		}
		let spec: ImportedFile = 'kept';
		if (!existsSync(specFull)) {
			spec = 'written';
			write(specFull, renderSpec(render));
		} else if (existing?.spec && existing.spec !== `tests/${input.folder}/${name}.spec.ts`) {
			notes.push(say.notes.bpImportedBefore(existing.spec));
		}
		return {
			key,
			name: procedure.name,
			plan: { file: planRel, outcome: plan },
			spec: { file: specRel, outcome: spec },
			notes
		};
	});
}
