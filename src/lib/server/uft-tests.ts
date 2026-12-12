import { isRepositoryXml, readRepository, type Repository } from './uft-repository.js';
import {
	isSecretName,
	newContext,
	OPEN_MARKER,
	str,
	translateLines,
	type Context,
	type Item
} from './uft-translate.js';
import { scriptLines } from './uft-vbscript.js';
import type { UftFile, UftTarget } from '#lib/shared/uft.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import type { Lang } from '#lib/shared/i18n/lang.js';

/**
 * The UFT tests of a source (an uploaded folder or a Git checkout) and their translation into one
 * Playwright test each. A UFT GUI test is a folder with one subfolder per action (Action0 holds
 * the test flow, Action1… the actions it calls), each with its VBScript in Script.mts.
 */

interface UftAction {
	/** The action's folder, e.g. Action1. */
	folder: string;
	/** The name the test flow calls it by, e.g. "Create order"; the folder when it is not known. */
	name: string;
	script: string;
}

export interface UftTest {
	/** The test's folder, relative to the source. */
	path: string;
	/** The folder's name, which UFT uses as the test's name. */
	name: string;
	/** Action0: the order in which the test runs its actions. */
	flow?: string;
	actions: UftAction[];
	notes: UftNote[];
}

/**
 * Something a person should know about a translated test. Kept as what it is: the plan in Git gets
 * it in English, the import page in the language of the person importing (uftNoteText).
 */
export type UftNote =
	| { kind: 'actionsByNumber' }
	| { kind: 'repositoryNotRead'; problem: string }
	| { kind: 'iterations'; action: string; rows: string }
	| { kind: 'dataSheet' };

export function uftNoteText(note: UftNote, lang: Lang): string {
	const say = texts(lang).server.uftNote;
	if (note.kind === 'repositoryNotRead') return say.repositoryNotRead(note.problem);
	if (note.kind === 'iterations') return say.iterations(note.action, note.rows);
	return say[note.kind];
}

const posix = (p: string) => p.replaceAll('\\', '/').replace(/^\.?\//, '');
const baseOf = (p: string) => p.split('/').at(-1) ?? p;
/** The number of an action folder: 0 for Action0, the flow. */
const number = (folder: string) => Number(/\d+/.exec(folder)?.[0] ?? 0);

/**
 * Actions as the flow calls them: `RunAction "Create order [VA01]", oneIteration`. Blanks and tabs
 * only before and after the word: `\s` would also take line breaks, and a run of blank lines would
 * be read again from each of its lines.
 */
const RUN_ACTION = /^[ \t]*RunAction[ \t]+"([^"[\n]+)(?:\[([^\]\n]*)\])?"/gim;

/** The tests of a source: every folder with Action<n>/Script.mts in it. */
export function findTests(files: UftFile[]): UftTest[] {
	const byTest = new Map<string, Map<string, string>>();
	for (const file of files) {
		const path = posix(file.path);
		const m = /^(?:(.*)\/)?(Action\d+)\/Script\.mts$/i.exec(path);
		if (!m) continue;
		const root = m[1] ?? '';
		const actions = byTest.get(root) ?? new Map<string, string>();
		actions.set(m[2] ?? '', file.text);
		byTest.set(root, actions);
	}
	const tests: UftTest[] = [];
	for (const [path, scripts] of byTest) {
		const name = baseOf(path) || 'UFT test';
		const notes: UftNote[] = [];
		const folders = [...scripts.keys()]
			.filter((f) => number(f) !== 0)
			.toSorted((a, b) => number(a) - number(b));
		const flowFolder = [...scripts.keys()].find((f) => number(f) === 0);
		const flow = flowFolder ? scripts.get(flowFolder) : undefined;
		// The names the flow calls its actions by. Which folder holds which name is in the binary
		// Test.tsp: a name that is a folder (Action2) is that folder, the others are taken in order.
		// A call of another test's action ("Login [Common]") names no folder of this test.
		const called = flow
			? [...flow.matchAll(RUN_ACTION)]
					.filter((c) => !c[2] || c[2].trim().toLowerCase() === name.toLowerCase())
					.map((c) => (c[1] ?? '').trim())
			: [];
		const free = folders.filter((f) => !called.some((c) => c.toLowerCase() === f.toLowerCase()));
		const named = new Map<string, string>();
		let guessed = false;
		for (const call of new Set(called)) {
			const folder = folders.find((f) => f.toLowerCase() === call.toLowerCase());
			if (folder) {
				named.set(folder, folder);
				continue;
			}
			const next = free.shift();
			if (next) {
				named.set(next, call);
				guessed = true;
			}
		}
		if (guessed) notes.push({ kind: 'actionsByNumber' });
		tests.push({
			path,
			name,
			...(flow === undefined ? {} : { flow }),
			actions: folders.map((folder) => ({
				folder,
				name: named.get(folder) ?? folder,
				script: scripts.get(folder) ?? ''
			})),
			notes
		});
	}
	return tests.toSorted((a, b) => a.path.localeCompare(b.path));
}

/** What a whole source holds besides its tests: read once, used for each of them. */
export interface SourceIndex {
	/** Each exported object repository, by its path. */
	repositories: { path: string; repo: Repository }[];
	problems: string[];
	/** The functions of the function libraries (.qfl, .vbs), by lower-case name. */
	functions: Map<string, string>;
	/** Those of them (lower case) that take a password, going by the names of their parameters. */
	secretFunctions: Set<string>;
}

export function indexSource(files: UftFile[]): SourceIndex {
	const repositories: SourceIndex['repositories'] = [];
	const problems: string[] = [];
	const xml = files.filter((f) => /\.xml$/i.test(f.path) && isRepositoryXml(f.text));
	for (const file of xml.toSorted((a, b) => a.path.localeCompare(b.path))) {
		try {
			repositories.push({ path: posix(file.path), repo: readRepository(file.text) });
		} catch (e) {
			problems.push(`${posix(file.path)}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	return { repositories, problems, ...libraryFunctions(files) };
}

/** The objects a test looks up: its own repositories first, they win over shared ones. */
function repositoryFor(index: SourceIndex, test: UftTest): { repo: Repository; used: string[] } {
	const own = (path: string) => (test.path && path.startsWith(`${test.path}/`) ? 0 : 1);
	const ordered = index.repositories.toSorted((a, b) => own(a.path) - own(b.path));
	const repo: Repository = new Map();
	for (const { repo: objects } of ordered)
		for (const [key, object] of objects) if (!repo.has(key)) repo.set(key, object);
	return { repo, used: ordered.map((r) => r.path) };
}

/**
 * A function or sub of a library: its name, and its parameters when they are on the same line.
 * Matched line by line (blanks and tabs only), so that blank lines are read once.
 */
const LIBRARY_FUNCTION =
	/^[ \t]*(?:(?:public|private)[ \t]+)?(?:function|sub)[ \t]+(\w+)[ \t]*(?:\(([^)\n]*)\))?/gim;

/**
 * The functions defined in the function libraries of a source (.qfl, .vbs), by lower-case name,
 * and which of them take a password.
 */
function libraryFunctions(files: UftFile[]): Pick<SourceIndex, 'functions' | 'secretFunctions'> {
	const functions = new Map<string, string>();
	const secretFunctions = new Set<string>();
	for (const file of files) {
		if (!/\.(qfl|vbs)$/i.test(file.path)) continue;
		for (const m of file.text.matchAll(LIBRARY_FUNCTION)) {
			if (!m[1]) continue;
			functions.set(m[1].toLowerCase(), posix(file.path));
			const parameters = (m[2] ?? '').split(',').map((p) => p.trim().split(/\s+/).at(-1) ?? '');
			if (parameters.some((p) => isSecretName(p))) secretFunctions.add(m[1].toLowerCase());
		}
	}
	return { functions, secretFunctions };
}

// ---- Translating a whole test ------------------------------------------------------------------

/** A test.step: an action and what it holds. */
interface Step {
	title: string;
	items: (Item | Step)[];
}

export interface Translation {
	test: UftTest;
	body: (Item | Step)[];
	ctx: Context;
	statements: number;
	translated: number;
	target: UftTarget;
	notes: UftNote[];
	repositories: string[];
}

const isStep = (x: Item | Step): x is Step => 'title' in x;

function count(items: (Item | Step)[]): { statements: number; translated: number } {
	let statements = 0;
	let translated = 0;
	for (const item of items) {
		if (isStep(item)) {
			const inner = count(item.items);
			statements += inner.statements;
			translated += inner.translated;
		} else if (item.kind === 'statement') {
			statements++;
			if (!item.open) translated++;
		}
	}
	return { statements, translated };
}

const MAX_DEPTH = 8;

/** Translates one test: its flow with each called action as a step, or its actions in order. */
export function translateTest(test: UftTest, all: UftTest[], index: SourceIndex): Translation {
	const { repo, used } = repositoryFor(index, test);
	const ctx = newContext(repo, index.functions, index.secretFunctions);
	const notes: UftNote[] = [
		...test.notes,
		...index.problems.map((problem): UftNote => ({ kind: 'repositoryNotRead', problem }))
	];
	// One note for each action and its rows, however often it is called.
	const iterationNotes = new Map<string, UftNote>();

	const actionItems = (
		owner: UftTest,
		action: UftAction,
		depth: number,
		seen: Set<string>
	): (Item | Step)[] => {
		// Each action has its own variables (as in UFT) and becomes a test.step of its own: a
		// variable of one is no variable of the other.
		const outer = { action: ctx.action, vars: ctx.vars };
		ctx.action = action.name;
		ctx.vars = new Map();
		const items = expand(translateLines(scriptLines(action.script), ctx), owner, depth, seen);
		ctx.action = outer.action;
		ctx.vars = outer.vars;
		return items;
	};

	function expand(
		items: Item[],
		owner: UftTest,
		depth: number,
		seen: Set<string>
	): (Item | Step)[] {
		return items.map((item): Item | Step => {
			if (item.kind !== 'runAction') return item;
			const unresolved = (reason: string): Item => ({
				kind: 'statement',
				line: item.line,
				source: item.source,
				code: [],
				open: reason,
				describe: `Run the action "${item.name}" (not found)`
			});
			const testOf = item.test
				? all.find((t) => t.name.toLowerCase() === item.test?.toLowerCase())
				: owner;
			if (!testOf)
				return unresolved(
					`calls the action "${item.name}" of the test "${item.test}", which was not part of the import`
				);
			const action = testOf.actions.find(
				(a) =>
					a.name.toLowerCase() === item.name.toLowerCase() ||
					a.folder.toLowerCase() === item.name.toLowerCase()
			);
			if (!action)
				return unresolved(
					`calls the action "${item.name}", which the import did not find in ${testOf.name}`
				);
			const key = `${testOf.path}/${action.folder}`;
			if (seen.has(key) || depth >= MAX_DEPTH)
				return unresolved(`calls the action "${item.name}" again from inside itself`);
			if (item.iterations)
				iterationNotes.set(`${item.name}\n${item.iterations}`, {
					kind: 'iterations',
					action: item.name,
					rows: item.iterations
				});
			const title = testOf === test ? action.name : `${action.name} (from ${testOf.name})`;
			return { title, items: actionItems(testOf, action, depth + 1, new Set([...seen, key])) };
		});
	}

	let body: (Item | Step)[];
	if (test.flow === undefined) {
		body = test.actions.map((a) => ({
			title: a.name,
			items: actionItems(test, a, 1, new Set([`${test.path}/${a.folder}`]))
		}));
	} else {
		ctx.action = 'Action0';
		body = expand(translateLines(scriptLines(test.flow), ctx), test, 0, new Set());
	}
	notes.push(...iterationNotes.values());
	if (ctx.data.has('DATA')) notes.push({ kind: 'dataSheet' });
	const { statements, translated } = count(body);
	const { sapgui, fiori } = ctx.surface;
	const target: UftTarget =
		sapgui && fiori ? 'mixed' : sapgui ? 'sapgui' : fiori ? 'fiori' : 'other';
	return { test, body, ctx, statements, translated, target, notes, repositories: used };
}

// ---- Rendering --------------------------------------------------------------------------------

export interface RenderInput {
	translation: Translation;
	title: string;
	/** `@uft-<slug>`: finds the test file again on the next import. */
	tag: string;
	/** The source, for the comment: "upload" or "github.com/org/repo@main". */
	origin: string;
	/** Relative to the repository root. */
	specFile: string;
	planFile: string;
	/** Imports of the test file, relative to its folder. */
	pluginImport: string;
	helpersImport: string;
	seed: { file: string; project?: string };
	importedOn: string;
}

/** The line that names the UFT test a file was translated from: the next import finds it by it. */
export const UFT_PATH_MARKER = 'UFT test:';

/** The marker of the person who checked a translated test, which the Tests page reads. */
export const REVIEW_MARKER = 'Aus UFT übersetzt, geprüft von:';

const oneLine = (text: string) => text.replaceAll(/\s+/g, ' ').trim();

/** The identifiers of a line of code, without what is inside its string literals and comments. */
function words(code: string): string[] {
	const bare = code.replaceAll(/'(?:\\.|[^'\\])*'/g, "''").replaceAll(/\/\/.*$/g, '');
	return bare.match(/[A-Za-z_$][\w$]*/g) ?? [];
}

/**
 * Per scope (the body of one test.step, which is one action), what the linter needs to know of
 * its variables: which are assigned again (else `const`) and which are read (else the
 * declaration stays a comment until the statements still to be translated that read it are
 * written). One pass over the scope's code.
 */
function scopeVariables(items: (Item | Step)[]): { reassigned: Set<string>; read: Set<string> } {
	const reassigned = new Set<string>();
	const read = new Set<string>();
	for (const item of items) {
		if (isStep(item) || item.kind !== 'statement' || item.open) continue;
		for (const code of item.code) {
			const declared = /^let (\w+) = /.exec(code);
			const assigned = declared ? undefined : /^(\w+) = /.exec(code);
			if (assigned?.[1]) reassigned.add(assigned[1]);
			const rest = code.slice((declared ?? assigned)?.[0].length ?? 0);
			for (const word of words(rest)) read.add(word);
		}
	}
	return { reassigned, read };
}

function renderItems(items: (Item | Step)[], indent: string, out: string[]) {
	const { reassigned, read } = scopeVariables(items);
	for (const item of items) {
		if (isStep(item)) {
			out.push(`${indent}await test.step(${str(oneLine(item.title))}, async () => {`);
			renderItems(item.items, `${indent}\t`, out);
			out.push(`${indent}});`);
			continue;
		}
		if (item.kind === 'comment') {
			out.push(`${indent}// ${oneLine(item.text)}`);
			continue;
		}
		if (item.kind !== 'statement') continue;
		if (item.open) {
			out.push(
				`${indent}// ${OPEN_MARKER} (line ${item.line}): ${oneLine(item.open)}`,
				`${indent}// ${oneLine(item.source)}`
			);
			continue;
		}
		item.code.forEach((code, i) => {
			const last = i === item.code.length - 1;
			const check = last && item.check ? ` // check: ${oneLine(item.check)}` : '';
			const name = /^(?:let )?(\w+) = /.exec(code)?.[1];
			if (!name) {
				out.push(`${indent}${code}${check}`);
				return;
			}
			// Every write of a variable nothing reads stays a comment, the declaration and the rest.
			const line = reassigned.has(name) ? code : code.replace(/^let /, 'const ');
			out.push(
				read.has(name)
					? `${indent}${line}${check}`
					: `${indent}// ${line} (used only by statements still to be translated)`
			);
		});
	}
}

export function renderSpec(input: RenderInput): string {
	const { translation: t } = input;
	const body: string[] = [];
	renderItems(t.body, '\t', body);
	const used = new Set(
		body.filter((l) => !l.trimStart().startsWith('//')).flatMap((l) => words(l))
	);
	const dataLines: string[] = [];
	// Only those the translated code reads: the statements still to do keep theirs in the comment.
	const data = [...t.ctx.data].filter(([constant]) => used.has(constant));
	for (const [constant, keys] of data) {
		const what =
			constant === 'DATA'
				? 'the global data sheet (Default.xls)'
				: constant === 'PARAMETERS'
					? 'the test and action parameters'
					: constant === 'ENVIRONMENT'
						? "UFT's environment variables"
						: `the data sheet of the action ${constant.slice('DATA_'.length).toLowerCase()}`;
		dataLines.push(
			`// ${OPEN_MARKER}: the values of ${what}, which the import cannot read. Fill them in.`,
			`const ${constant} = {`,
			...[...keys].map((k) => `\t${/^[A-Za-z_$][\w$]*$/.test(k) ? k : str(k)}: '',`),
			'};',
			''
		);
	}
	const open = t.statements - t.translated + data.length;
	const webgui = [...t.ctx.webgui].filter((h) => used.has(h)).toSorted();
	const fiori = [...t.ctx.fiori].filter((h) => used.has(h)).toSorted();
	const lines = [
		`// ${REVIEW_MARKER}`,
		`// ${UFT_PATH_MARKER} ${oneLine(t.test.path || t.test.name)}`,
		`// Translated from UFT (${oneLine(input.origin)}) on ${input.importedOn}: ${t.translated} of ${t.statements} statements.`,
		`// Plan: ${input.planFile}. The UFT statements still to be written by hand are marked as to do;`,
		'// once there are none left and the test has passed, change test.fixme to test.',
		`import { test${used.has('expect') ? ', expect' : ''} } from ${str(input.pluginImport)};`,
		...(webgui.length > 0
			? [`import { ${webgui.join(', ')} } from ${str(`${input.helpersImport}/webgui`)};`]
			: []),
		...(fiori.length > 0
			? [`import { ${fiori.join(', ')} } from ${str(`${input.helpersImport}/fiori`)};`]
			: []),
		`import { requireEnv } from ${str(`${input.helpersImport}/env`)};`,
		'',
		...dataLines,
		`test${open > 0 ? '.fixme' : ''}(${str(input.title)}, { tag: ['@uft', ${str(input.tag)}] }, async ({ page }) => {`,
		"\trequireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');",
		'\tawait page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);',
		...body,
		'});'
	];
	return `${lines.join('\n')}\n`;
}

const TARGET_TEXT: Record<UftTarget, string> = {
	sapgui:
		'It drives SAP GUI for Windows. The translation runs in SAP WebGUI (SAP GUI for HTML): the same transactions and screens, with the fields found by the IDs of SAP GUI Scripting, which UFT recorded.',
	fiori:
		'It drives a browser (Fiori, SAPUI5 or web pages). The translation uses the UI5 locators of sap-plugin.',
	mixed:
		'It drives SAP GUI for Windows and a browser. The SAP GUI part runs in SAP WebGUI, the browser part with the UI5 locators.',
	other: 'The import found no SAP GUI or browser objects in it.'
};

function planSteps(items: (Item | Step)[], out: string[], prefix: string) {
	let n = 0;
	for (const item of items) {
		if (isStep(item)) {
			out.push('', `**${prefix}${oneLine(item.title)}**`, '');
			planSteps(item.items, out, `${prefix}${oneLine(item.title)} › `);
			out.push('');
			continue;
		}
		if (item.kind !== 'statement') continue;
		if (!item.open && item.code.length === 0) continue;
		n++;
		const what = item.open
			? `Not translated (line ${item.line}): \`${oneLine(item.source)}\` – ${oneLine(item.open)}`
			: oneLine(item.describe);
		out.push(`${n}. ${what}${item.check ? ` – check: ${oneLine(item.check)}` : ''}`);
	}
}

export function renderPlan(input: RenderInput): string {
	const { translation: t } = input;
	const lines = [
		`# ${oneLine(input.title)}`,
		'',
		'## Application Overview',
		'',
		`Translated from the UFT test \`${oneLine(t.test.path || t.test.name)}\` (${oneLine(input.origin)}) on ${input.importedOn}. ${TARGET_TEXT[t.target]}`,
		'',
		`**${t.translated} of ${t.statements} statements translated.** The others are in the test file as comments marked \`${OPEN_MARKER}\`, with the reason, and listed below as "Not translated". Write them by hand, record those steps once, or let the generator agent fill them in from this plan; then run the test and check each step marked "check" once.`,
		''
	];
	if (t.repositories.length > 0)
		lines.push(`**Object repositories:** ${t.repositories.map((r) => `\`${r}\``).join(', ')}.`, '');
	else
		lines.push(
			'**No object repository** was read (only exported XML can be): objects known only by their logical name could not be translated.',
			''
		);
	// The plan is kept in Git and read by others: in English.
	for (const note of t.notes) lines.push(`- ${uftNoteText(note, 'en')}`);
	if (t.notes.length > 0) lines.push('');
	lines.push(
		'## Test Scenarios',
		'',
		`### 1. ${oneLine(input.title)}`,
		'',
		`**Seed:** \`${input.seed.file}\`${input.seed.project ? ` (project \`${input.seed.project}\`)` : ''}`,
		'',
		`#### 1.1. ${oneLine(input.title)}`,
		'',
		`**File:** \`${input.specFile}\``,
		'',
		'**Steps:**',
		''
	);
	planSteps(t.body, lines, '');
	return `${lines
		.join('\n')
		.replaceAll(/\n{3,}/g, '\n\n')
		.trimEnd()}\n`;
}
