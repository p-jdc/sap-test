/**
 * SAP Best Practices test scripts: the Word documents SAP publishes for each scope item in SAP
 * Signavio Process Navigator. The browser reads the file (docx.ts) and this module finds the parts
 * of SAP's template in its text: the scope item, the roles, the sample data and each test
 * procedure with its table of steps. The server writes plans and test files from the result
 * (src/lib/server/best-practices-import.ts). Separate from the Octane and UFT imports.
 *
 * The template as this reader expects it: headings for the sections (Purpose, Prerequisites,
 * Test Procedures) and one heading per test procedure; under it a table with the columns "Test
 * Step #", "Test Step Name", "Instruction", "Expected Result" (and "Pass / Fail / Comment"); the
 * roles in a table with a "Business Role" column; the master and organizational data in one with
 * a "Sample Value" column. Tables are found by their columns, not by their place, so a script
 * that numbers or orders its sections otherwise is read the same.
 */
import { DocxError, readDocx, type DocxBlock, type DocxContent, type DocxProblem } from './docx.js';
import type { ImportedFile } from './octane.js';
import { slug } from './slug.js';

interface BpStep {
	name: string;
	instruction: string;
	expected: string;
}

export interface BpProcedure {
	/** Its place in the script, from 1. */
	number: number;
	name: string;
	/** The text under the procedure's heading outside its table: purpose, prerequisites, notes. */
	intro: string;
	steps: BpStep[];
}

interface BpRole {
	name: string;
	id?: string;
}

/** A row of the script's master and organizational data: what it is, and SAP's sample value. */
interface BpData {
	what: string;
	sample: string;
	details?: string;
}

export interface BpScript {
	fileName: string;
	/** The scope item's ID, such as BD9. Empty when the script does not name it. */
	scopeItem: string;
	title: string;
	/** The product and release as the script names them, such as "SAP S/4HANA 2023". */
	product?: string;
	/** The language of the script, by its file name (EN, DE). */
	language?: string;
	purpose: string;
	roles: BpRole[];
	data: BpData[];
	procedures: BpProcedure[];
}

/** Why a file gives no script. The page words each one. */
export type BpProblem = DocxProblem | 'noSteps';

export class BpError extends Error {
	constructor(readonly problem: BpProblem) {
		super(problem);
	}
}

/** Limits of what one script gives; the server checks them again. */
export const BP_LIMITS = {
	procedures: 200,
	steps: 500,
	roles: 100,
	data: 300,
	/** Characters of one text: a step's instruction, a procedure's introduction. */
	text: 4000,
	/** Characters of a name or a title. */
	name: 300
} as const;

/** A scope item's ID: two to four letters and digits (BD9, J58, 1EZ). */
export const SCOPE_ITEM = /^[0-9A-Z]{2,4}$/;

const cut = (text: string, max: number) =>
	text.length > max ? `${text.slice(0, max - 1)}…` : text;
const oneLine = (text: string) => text.replaceAll(/\s+/g, ' ').trim();

// ---- Tables -----------------------------------------------------------------------------------

const header = (cell: string) => oneLine(cell).toLowerCase().replaceAll('#', ' #').trim();

const INSTRUCTION = /instruction|anweisung|user action|benutzeraktion/;
const EXPECTED = /expected result|erwartetes ergebnis|^ergebnis$/;
const STEP_NAME = /step name|schrittname|testschrittname|^bezeichnung$|^name$/;
const STEP_NUMBER = /^(test )?step( #| no\.?| number)?$|^ ?#$|^nr\.?$|^(test)?schritt( #| nr\.?)?$/;
const SAMPLE = /sample value|beispielwert/;
const DETAILS = /detail|comment|kommentar|bemerkung/;
const ROLE = /business role|geschäftsrolle|^roles?$|^rollen?$/;
const ROLE_ID = /role id|rollen-id|^id$|technical name|technischer name/;
const PROCESS_STEP = /process step|prozessschritt/;

const column = (cells: string[], pattern: RegExp, not?: RegExp) =>
	cells.findIndex((c) => pattern.test(c) && !(not && not.test(c)));

type TableKind =
	| { kind: 'steps'; number: number; name: number; instruction: number; expected: number }
	| { kind: 'data'; what: number; sample: number; details: number }
	| { kind: 'roles'; name: number; id: number }
	| { kind: 'other' };

function kindOf(rows: string[][]): TableKind {
	const cells = (rows[0] ?? []).map((c) => header(c));
	const instruction = column(cells, INSTRUCTION);
	const expected = column(cells, EXPECTED);
	if (instruction >= 0 && expected >= 0)
		return {
			kind: 'steps',
			number: column(cells, STEP_NUMBER),
			name: column(cells, STEP_NAME),
			instruction,
			expected
		};
	const sample = column(cells, SAMPLE);
	if (sample >= 0) {
		const details = cells.findIndex((c, i) => i !== sample && DETAILS.test(c));
		const what = cells.findIndex((c, i) => i !== sample && i !== details && c !== '');
		return { kind: 'data', what, sample, details };
	}
	const role = column(cells, ROLE, ROLE_ID);
	if (role >= 0 && column(cells, PROCESS_STEP) < 0)
		return { kind: 'roles', name: role, id: column(cells, ROLE_ID) };
	return { kind: 'other' };
}

const at = (row: string[], i: number) => (i >= 0 ? (row[i] ?? '').trim() : '');

function stepsOf(rows: string[][], k: Extract<TableKind, { kind: 'steps' }>): BpStep[] {
	return rows.slice(1).flatMap((row): BpStep[] => {
		const instruction = cut(at(row, k.instruction), BP_LIMITS.text);
		const expected = cut(at(row, k.expected), BP_LIMITS.text);
		let name = oneLine(at(row, k.name));
		if (!instruction && !expected) return [];
		// A row that repeats the heading, where a table goes on over a page break.
		if (header(instruction) === header(at(rows[0] ?? [], k.instruction))) return [];
		name ||= oneLine(instruction.split('\n')[0] ?? '');
		return [{ name: cut(name, BP_LIMITS.name), instruction, expected }];
	});
}

// ---- Headings ---------------------------------------------------------------------------------

/** Headings of the template's sections, not of a test procedure. */
const SECTION =
	/^(purpose|prerequisites?|procedure|test procedures?|test steps|overview( table)?|system access|roles?|business roles?|master data.*|organizational data.*|business conditions|preliminary steps|appendix|zweck|voraussetzungen?|vorgehen(sweise)?|testverfahren|testschritte|übersicht.*|systemzugriff|rollen|stammdaten.*|anhang)$/i;

/** A heading without its numbering: "4.1 Create Sales Order" is "Create Sales Order". */
const unnumbered = (text: string) => oneLine(text).replace(/^\d+(\.\d+)*\.?\s+/, '');

interface Heading {
	id: number;
	level: number;
	text: string;
	section: boolean;
}

// ---- The script -------------------------------------------------------------------------------

function scopeItemOf(fileName: string, title: string, blocks: DocxBlock[]): string {
	const inTitle = /\(([0-9A-Z]{2,4})\)/.exec(title)?.[1];
	if (inTitle) return inTitle;
	// SAP names its files <scope item>_<product and release>_…: BD9_S4CLD2502_BPD_EN_XX.docx.
	const inName = /^([0-9A-Z]{2,4})_(?:S4|OP|BPD|TS|\d)/i.exec(fileName)?.[1];
	if (inName) return inName.toUpperCase();
	for (const block of blocks.slice(0, 60)) {
		if (block.kind !== 'paragraph') continue;
		const found =
			/\(([0-9A-Z]{2,4})\)/.exec(block.text)?.[1] ??
			/scope item:?\s+([0-9A-Z]{2,4})\b/i.exec(block.text)?.[1];
		if (found) return found;
	}
	return '';
}

function productOf(title: string, blocks: DocxBlock[]): string | undefined {
	const texts = [
		title,
		...blocks.slice(0, 60).flatMap((b) => (b.kind === 'paragraph' ? [b.text] : []))
	];
	for (const text of texts) {
		const found = /SAP S\/4HANA[^\n]{0,60}?\b20\d\d\b(?: FPS ?\d{1,2})?/.exec(text)?.[0];
		if (found) return cut(oneLine(found.replace(/[\s–—-]+(?=20\d\d)/, ' ')), BP_LIMITS.name);
	}
	return undefined;
}

/** The script's text, read section by section into its parts. */
export function parseTestScript(content: DocxContent, fileName: string): BpScript {
	const { blocks } = content;
	const paragraphs0 = blocks
		.slice(0, 30)
		.flatMap((b) => (b.kind === 'paragraph' && b.text ? [b] : []));
	// The title in the document's properties; else the line that ends in the scope item, as SAP's
	// cover page has it ("Sell from Stock (BD9)"); else the first heading.
	const named = paragraphs0.find((b) => /\([0-9A-Z]{2,4}\)$/.test(b.text));
	const heading = paragraphs0.find((b) => b.title === true || b.level !== undefined);
	const title = oneLine(
		content.title ?? named?.text ?? heading?.text ?? fileName.replace(/\.docx$/i, '')
	);

	/** The headings above the current block, the outermost first. */
	const path: Heading[] = [];
	let headings = 0;
	/** The deepest heading that is no section of the template: the procedure, when it has steps. */
	const owner = () => path.findLast((h) => !h.section);
	const procedures = new Map<number, { name: string; steps: BpStep[] }>();
	const paragraphs = new Map<number, string[]>();
	/** Paragraphs under a heading "Purpose", with the heading they belong to. */
	const purpose: { owner: number; text: string }[] = [];
	const roles: BpRole[] = [];
	const data: BpData[] = [];

	for (const block of blocks) {
		if (block.kind === 'paragraph') {
			if (block.level) {
				const text = unnumbered(block.text);
				const { level } = block;
				while ((path.at(-1)?.level ?? 0) >= level) path.pop();
				path.push({ id: ++headings, level, text, section: SECTION.test(text) });
				continue;
			}
			if (!block.text || block.title) continue;
			const deepest = path.at(-1);
			const id = owner()?.id ?? 0;
			const list = paragraphs.get(id) ?? [];
			list.push(block.text);
			paragraphs.set(id, list);
			if (deepest?.section && /^(purpose|zweck)$/i.test(deepest.text))
				purpose.push({ owner: id, text: block.text });
			continue;
		}
		const kind = kindOf(block.rows);
		if (kind.kind === 'steps') {
			const head = owner();
			const id = head?.id ?? 0;
			const procedure = procedures.get(id) ?? { name: head?.text ?? '', steps: [] };
			procedure.steps.push(...stepsOf(block.rows, kind));
			procedures.set(id, procedure);
		} else if (kind.kind === 'data') {
			for (const row of block.rows.slice(1)) {
				const sample = oneLine(at(row, kind.sample));
				const what = oneLine(at(row, kind.what));
				if (!sample || !what) continue;
				const entry: BpData = {
					what: cut(what, BP_LIMITS.name),
					sample: cut(sample, BP_LIMITS.name)
				};
				const details = oneLine(at(row, kind.details));
				if (details) entry.details = cut(details, BP_LIMITS.name);
				data.push(entry);
			}
		} else if (kind.kind === 'roles') {
			for (const row of block.rows.slice(1)) {
				const name = oneLine(at(row, kind.name));
				if (!name) continue;
				const id = oneLine(at(row, kind.id));
				roles.push(
					id
						? { name: cut(name, BP_LIMITS.name), id: cut(id, BP_LIMITS.name) }
						: { name: cut(name, BP_LIMITS.name) }
				);
			}
		}
	}

	const found = [...procedures.entries()].filter(([, p]) => p.steps.length > 0);
	if (found.length === 0) throw new BpError('noSteps');
	const script: BpScript = {
		fileName,
		scopeItem: scopeItemOf(fileName, title, blocks),
		title: cut(title, BP_LIMITS.name),
		// The script's own purpose, not that of a procedure.
		purpose: cut(
			purpose
				.filter((x) => !procedures.has(x.owner))
				.map((x) => x.text)
				.join('\n'),
			BP_LIMITS.text
		),
		roles: roles.slice(0, BP_LIMITS.roles),
		data: data.slice(0, BP_LIMITS.data),
		procedures: found.slice(0, BP_LIMITS.procedures).map(([id, p], i) => ({
			number: i + 1,
			name: cut(p.name || `Procedure ${i + 1}`, BP_LIMITS.name),
			intro: cut((paragraphs.get(id) ?? []).join('\n'), BP_LIMITS.text),
			steps: p.steps.slice(0, BP_LIMITS.steps)
		}))
	};
	const product = productOf(title, blocks);
	if (product) script.product = product;
	const language = /_([A-Z]{2})_(?:[A-Z]{2})\.docx$/i.exec(fileName)?.[1];
	if (language) script.language = language.toUpperCase();
	return script;
}

/** Reads a test script from the bytes of its .docx file. */
export async function readTestScript(bytes: Uint8Array, fileName: string): Promise<BpScript> {
	try {
		return parseTestScript(await readDocx(bytes), fileName);
	} catch (e) {
		if (e instanceof DocxError) throw new BpError(e.problem);
		throw e;
	}
}

// ---- Sample values ----------------------------------------------------------------------------

/** A sample value of the script, and the row of the data it is the value of. */
export interface BpSample {
	value: string;
	what: string;
}

/**
 * SAP's sample values in the script's data, as the steps write them: the codes and numbers of the
 * Best Practices setup (company code 1710, customer 17100001, material TG11). They are not the
 * values of our systems, and a test never takes them. The longest first, so that 17100001 is
 * replaced before 1710.
 */
export function sampleValues(script: Pick<BpScript, 'data'>): BpSample[] {
	// One code is often the sample of several rows (1710: company code, plant, sales organization):
	// it is named by all of them, so that none is taken for the others.
	const found = new Map<string, string[]>();
	for (const row of script.data)
		for (const token of row.sample.match(/\b[0-9A-Z][0-9A-Z_-]{2,}\b/g) ?? []) {
			if (!/\d/.test(token)) continue;
			const rows = found.get(token) ?? [];
			if (!rows.includes(row.what)) rows.push(row.what);
			found.set(token, rows);
		}
	return [...found]
		.map(([value, rows]) => ({ value, what: rows.join(' / ') }))
		.toSorted((a, b) => b.value.length - a.value.length);
}

const ALNUM = /[0-9A-Za-z]/;

/**
 * The text with each sample value, where it stands as a word of its own, replaced by the name of
 * its row in brackets: "customer 17100001" becomes "customer [Sold-to Party]".
 */
export function withoutSamples(text: string, samples: readonly BpSample[]): string {
	let out = text;
	for (const { value, what } of samples) {
		const instead = `[${what.replaceAll(/[[\]]/g, '')}]`;
		let from = 0;
		for (;;) {
			const i = out.indexOf(value, from);
			if (i < 0) break;
			const end = i + value.length;
			if (ALNUM.test(out.charAt(i - 1)) || ALNUM.test(out.charAt(end))) {
				from = end;
				continue;
			}
			out = `${out.slice(0, i)}${instead}${out.slice(end)}`;
			from = i + instead.length;
		}
	}
	return out;
}

const two = (n: number) => String(n).padStart(2, '0');

/** A procedure as the import names it to a person: `<scope item>-<number>`, such as BD9-01. */
export const procedureKey = (scopeItem: string, n: number) =>
	`${scopeItem.toUpperCase()}-${two(n)}`;

/**
 * The name of the files imported from a procedure, without folder or ending:
 * `bp-<scope item>-<number>-<name>`. An import finds the files imported before by this whole
 * name, so that another version of the script, whose procedure at the same place is another one,
 * never lands on that procedure's files.
 */
export const procedureFile = (scopeItem: string, procedure: Pick<BpProcedure, 'number' | 'name'>) =>
	`bp-${scopeItem.toLowerCase()}-${two(procedure.number)}-${slug(procedure.name)}`;

/** What the import did with one procedure's two files. */
export interface BpImportResult {
	/** The procedure among the imported files: `<scope item>-<number>`, such as BD9-01. */
	key: string;
	name: string;
	plan: { file: string; outcome: ImportedFile };
	spec: { file: string; outcome: ImportedFile };
	/** Things a person should know about this procedure. */
	notes: string[];
}
