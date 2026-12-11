import { descriptive, objectKey, type Properties, type Repository } from './uft-repository.js';
import {
	bareName,
	literal,
	parseStatement,
	type Expr,
	type Line,
	type Segment,
	type Statement
} from './uft-vbscript.js';

/**
 * Translates the statements of a UFT action into Playwright code for this test project: SAP GUI
 * for Windows (UFT's SAP add-in) into SAP WebGUI with the SID locators and the helpers of
 * helpers/webgui.ts, web and SAPUI5 objects into Fiori with the UI5 locators. WebGUI's SIDs are the
 * IDs of SAP GUI Scripting, which UFT's SAP objects carry, so a field found by its technical name
 * in UFT is the same field in WebGUI. Whatever has no certain counterpart stays in the test as the
 * UFT statement in a comment, marked `TODO UFT`, for a person.
 */

/** The marker of a statement that was not translated: the migration counts these. */
export const OPEN_MARKER = 'TODO UFT';

/** What the translated statements need around them: imports, data, variables. */
export interface Context {
	repo: Repository;
	/** Helpers imported from helpers/webgui.ts and helpers/fiori.ts. */
	webgui: Set<string>;
	fiori: Set<string>;
	/** Data sheets and parameters the script reads, by the constant they become. */
	data: Map<string, Set<string>>;
	/** Script variables (lower case) and their name in the test. */
	vars: Map<string, string>;
	/** Functions of the function libraries in the source (lower case), and their file. */
	functions: Map<string, string>;
	/** Those of them that take a password (a parameter is named like one). */
	secretFunctions: Set<string>;
	/** The action being translated, for its local data sheet. */
	action: string;
	/** Statements that drive SAP GUI and Fiori: which folder the test goes to. */
	surface: { sapgui: number; fiori: number };
	/** SAP GUI statements translated so far, other than signing in. */
	sapSteps: number;
}

export function newContext(
	repo: Repository,
	functions: Map<string, string> = new Map(),
	secretFunctions: Set<string> = new Set()
): Context {
	return {
		repo,
		webgui: new Set(),
		fiori: new Set(),
		data: new Map(),
		vars: new Map(),
		functions,
		secretFunctions,
		action: '',
		surface: { sapgui: 0, fiori: 0 },
		sapSteps: 0
	};
}

export type Item =
	/** A statement: translated (`code`, maybe empty for one that needs nothing) or `open`. */
	| {
			kind: 'statement';
			line: number;
			source: string;
			code: string[];
			/** Why it was not translated. */
			open?: string;
			/** Translated, but on an assumption a person should check (once, at the first run). */
			check?: string;
			/** For the plan: what the statement does, in words. */
			describe: string;
	  }
	/** `RunAction "Name [Test]", iteration`: the caller puts the action's steps here. */
	| {
			kind: 'runAction';
			line: number;
			source: string;
			name: string;
			test?: string;
			iterations?: string;
	  }
	/** A comment of the script, kept as a comment. */
	| { kind: 'comment'; line: number; text: string };

// ---- Strings -----------------------------------------------------------------------------------

/**
 * A TypeScript string literal in single quotes. Line separators (U+2028, U+2029) are escaped too:
 * in a comment next to the literal they would end the line.
 */
export const str = (text: string) =>
	`'${text
		.replaceAll('\\', '\\\\')
		.replaceAll("'", "\\'")
		.replaceAll('\n', '\\n')
		.replaceAll('\r', '\\r')
		.replaceAll('\u2028', '\\u2028')
		.replaceAll('\u2029', '\\u2029')}'`;

/** Text on one line, for a comment: every line break (also U+2028, U+2029) becomes a space. */
const flat = (text: string) => text.replaceAll(/\s+/g, ' ').trim();

/** `DATA.Col` for a name that is an identifier, else `DATA['Order type']`. */
const member = (object: string, key: string) =>
	/^[A-Za-z_$][\w$]*$/.test(key) ? `${object}.${key}` : `${object}[${str(key)}]`;

/** The name a script variable gets in the test: as written, unless it is a reserved word there. */
/**
 * Words a script variable must not become in the test: JavaScript's reserved words (strict mode,
 * as in an ES module), and the names the generated test itself uses.
 */
const TAKEN = new Set(
	[
		'arguments break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof undefined var void while with yield await async of',
		'page test expect process requireEnv runTransaction pressKey expectStatusBar readStatusBar roundTrip popup field button tile input DATA PARAMETERS ENVIRONMENT'
	]
		.join(' ')
		.toLowerCase()
		.split(' ')
);

/**
 * The name a script variable gets in the test, or undefined when it is not a plain identifier
 * (VBScript allows `[any text]` as a name): such a name never reaches the code.
 */
function varName(name: string): string | undefined {
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return undefined;
	return TAKEN.has(name.toLowerCase()) || name.toUpperCase().startsWith('DATA_')
		? `${name}Value`
		: name;
}

function useData(ctx: Context, constant: string, key: string): string {
	const keys = ctx.data.get(constant) ?? new Set<string>();
	keys.add(key);
	ctx.data.set(constant, keys);
	return member(constant, key);
}

/** The constant of a data sheet: DATA for the global sheet, DATA_<ACTION> for an action's own. */
function sheetConstant(ctx: Context, sheet: Expr | undefined): string | undefined {
	const name = bareName(sheet)?.toLowerCase();
	const text = literal(sheet);
	if (sheet === undefined || name === 'dtglobalsheet' || text?.toLowerCase() === 'global')
		return 'DATA';
	if (name === 'dtlocalsheet') return `DATA_${constantPart(ctx.action)}`;
	if (text) return `DATA_${constantPart(text)}`;
	return undefined;
}

const constantPart = (name: string) =>
	name
		.toUpperCase()
		.replaceAll(/[^A-Z0-9]+/g, '_')
		.replaceAll(/^_|_$/g, '') || 'ACTION';

/**
 * A value of the script as a TypeScript expression of type string, or undefined when it has none:
 * strings and numbers, the data sheet, test and action parameters, environment values, variables
 * the translation knows, and these joined with `&`.
 */
function value(expr: Expr, ctx: Context): string | undefined {
	if (expr.kind === 'string' || expr.kind === 'number') return str(expr.value);
	if (expr.kind === 'concat') {
		const parts = expr.parts.map((p) => value(p, ctx));
		return parts.every((p) => p !== undefined) ? parts.join(' + ') : undefined;
	}
	if (expr.kind === 'path') return pathValue(expr.segments, ctx);
	return undefined;
}

/**
 * A value of a lookup table by a key that comes from the script or the repository. Only the
 * table's own entries: `constructor` or `__proto__` as a key would otherwise find what every
 * object inherits.
 */
const own = <T>(table: Record<string, T>, key: string): T | undefined =>
	Object.hasOwn(table, key) ? table[key] : undefined;

const VB_CONSTANTS: Record<string, string> = {
	vbcrlf: "'\\r\\n'",
	vbnewline: "'\\r\\n'",
	vblf: "'\\n'",
	vbcr: "'\\r'",
	vbtab: "'\\t'"
};

function pathValue(segments: Segment[], ctx: Context): string | undefined {
	const [first, second, third] = segments;
	if (!first) return undefined;
	const head = first.name.toLowerCase();
	const args = first.args ?? [];
	// DataTable("Col", dtGlobalSheet), DataTable.Value("Col", "Action1"), DataTable.GetSheet(…).GetParameter("Col")[.Value]
	if (head === 'datatable') {
		if (segments.length === 1 && args.length > 0) {
			const key = literal(args[0]);
			const constant = sheetConstant(ctx, args[1]);
			return key && constant ? useData(ctx, constant, key) : undefined;
		}
		if (second?.name.toLowerCase() === 'value' && segments.length === 2) {
			const key = literal(second.args?.[0]);
			const constant = sheetConstant(ctx, second.args?.[1]);
			return key && constant ? useData(ctx, constant, key) : undefined;
		}
		if (second?.name.toLowerCase() === 'getsheet' && third?.name.toLowerCase() === 'getparameter') {
			const key = literal(third.args?.[0]);
			const constant = sheetConstant(ctx, second.args?.[0]);
			const rest = segments.slice(3);
			if (rest.length > 1 || (rest[0] && rest[0].name.toLowerCase() !== 'value')) return undefined;
			return key && constant ? useData(ctx, constant, key) : undefined;
		}
		return undefined;
	}
	// Parameter("x"), Parameter.Item("x"), TestArgs("x"): the action's or test's input parameters.
	if (head === 'parameter' || head === 'testargs') {
		const key =
			segments.length === 1
				? literal(args[0])
				: second?.name.toLowerCase() === 'item' && segments.length === 2
					? literal(second.args?.[0])
					: undefined;
		return key ? useData(ctx, 'PARAMETERS', key) : undefined;
	}
	// Environment("x"), Environment.Value("x"): UFT's environment variables.
	if (head === 'environment') {
		const key =
			segments.length === 1
				? literal(args[0])
				: second?.name.toLowerCase() === 'value' && segments.length === 2
					? literal(second.args?.[0])
					: undefined;
		return key ? useData(ctx, 'ENVIRONMENT', key) : undefined;
	}
	if (segments.length === 1 && !first.args) {
		const known = ctx.vars.get(head);
		if (known) return known;
		return own(VB_CONSTANTS, head);
	}
	return undefined;
}

// ---- Objects -----------------------------------------------------------------------------------

/** One object of a chain with what is known about it: from the repository or the script. */
interface TestObject {
	className: string;
	/** The logical name, for a repository object. */
	logical?: string;
	properties: Properties;
	patterns: string[];
	/** Found in an object repository or described in the script. */
	known: boolean;
}

/**
 * Objects inside one another that are looked up in the repository. UFT's objects are a handful
 * deep (session, window, field); a longer chain is no repository object, and looking each of its
 * parts up by the whole path before it would take the longer the longer it is.
 */
const MAX_CHAIN = 16;

function resolveChain(segments: Segment[], ctx: Context): TestObject[] | undefined {
	const objects: TestObject[] = [];
	const chain: { className: string; name: string }[] = [];
	let logicalPath = true;
	for (const segment of segments) {
		const args = (segment.args ?? []).map((a) => literal(a));
		const texts = args.filter((a) => a !== undefined);
		if (texts.length !== args.length) return undefined;
		const described = descriptive(texts);
		if (described) {
			logicalPath = false;
			objects.push({ className: segment.name, ...described, known: true });
			continue;
		}
		const logical = texts[0] ?? '';
		chain.push({ className: segment.name, name: logical });
		const found =
			logicalPath && chain.length <= MAX_CHAIN ? ctx.repo.get(objectKey(chain)) : undefined;
		objects.push({
			className: segment.name,
			logical,
			properties: found?.properties ?? {},
			patterns: found?.patterns ?? [],
			known: Boolean(found)
		});
	}
	return objects;
}

const isSapGui = (className: string) => /^sapgui/i.test(className);
const WEB_CLASSES =
	/^(?:browser|page|frame|web\w*|link|image|sapui\w*|sapweb\w*|sapedit|sapbutton|sapdropdownmenu|sapframe|saplist|sapcheckbox|sapradiogroup|saptable|saptabstrip|sapnavigationbar|sapcalendar|sapiview|sapportal|sapoaldropdownmenu|sapuibutton)$/i;
const isWeb = (className: string) => WEB_CLASSES.test(className);

// ---- SAP GUI → WebGUI --------------------------------------------------------------------------

/** SAP GUI Scripting's component types (GuiComponentType) as UFT stores them in `guicomponenttype`. */
const COMPONENT_TYPES: Record<string, string> = {
	'21': 'GuiMainWindow',
	'22': 'GuiModalWindow',
	'30': 'GuiLabel',
	'31': 'GuiTextField',
	'32': 'GuiCTextField',
	'33': 'GuiPasswordField',
	'34': 'GuiComboBox',
	'35': 'GuiOkCodeField',
	'40': 'GuiButton',
	'41': 'GuiRadioButton',
	'42': 'GuiCheckBox',
	'50': 'GuiCustomControl',
	'80': 'GuiTableControl',
	'90': 'GuiTabStrip',
	'91': 'GuiTab',
	'103': 'GuiStatusbar',
	'122': 'GuiShell'
};

/** The first part of a SID by component type, as SAP GUI Scripting names its IDs. */
const SID_PREFIX: Record<string, string> = {
	GuiTextField: 'txt',
	GuiCTextField: 'ctxt',
	GuiPasswordField: 'pwd',
	GuiComboBox: 'cmb',
	GuiOkCodeField: 'okcd',
	GuiButton: 'btn',
	GuiRadioButton: 'rad',
	GuiCheckBox: 'chk',
	GuiLabel: 'lbl',
	GuiTab: 'tabp',
	GuiTabStrip: 'tabs',
	GuiTableControl: 'tbl',
	GuiCustomControl: 'cntl'
};

/** The component type of a UFT SAP class when the object's properties do not name one. */
const CLASS_TYPE: Record<string, string> = {
	sapguibutton: 'GuiButton',
	sapguicheckbox: 'GuiCheckBox',
	sapguiradiobutton: 'GuiRadioButton',
	sapguicombobox: 'GuiComboBox',
	sapguiokcode: 'GuiOkCodeField',
	sapguilabel: 'GuiLabel',
	sapguitabstrip: 'GuiTabStrip',
	sapguitable: 'GuiTableControl'
};

/** The SID role names of the Playwright-SAP fork, by SID prefix (its isomorphic/sidPrefixMapping). */
const SID_ROLES: Record<string, string> = {
	box: 'box',
	btn: 'button',
	chk: 'checkBox',
	cntl: 'customControl',
	wnd: 'window',
	lbl: 'label',
	menu: 'menu',
	okcd: 'okCode',
	// oxlint-disable-next-line secure-coding/no-hardcoded-credentials -- UFT's abbreviation for the role of a password field, not a password
	pwd: 'password',
	rad: 'radioButton',
	ssub: 'scrollContainer',
	ses: 'session',
	sub: 'simpleContainer',
	sbar: 'statusBar',
	tabp: 'tab',
	tbl: 'table',
	tabs: 'tabStrip',
	txt: 'text',
	cmb: 'comboBox',
	con: 'connection',
	shellcont: 'shellContainer',
	ctxt: 'textField',
	mbar: 'menuBar',
	shell: 'shell',
	titl: 'titleBar',
	tbar: 'toolbar'
};

/**
 * The locator for a SID, written as the WebGUI recorder writes it (the fork's
 * javascriptSIDLocatorGenerator): `getByRoleSID(role, { name, pos, sub, wnd })` where that names
 * exactly this SID, else `locateSID(sid)`.
 */
export function sidLocator(sid: string): string {
	const fallback = `page.locateSID(${str(sid)})`;
	const parts = sid.split('/');
	if (parts.length !== 3) return fallback;
	const [wnd = '', sub = '', type = ''] = parts;
	const wndIndex = /^wnd\[(\d+)\]$/.exec(wnd)?.[1];
	if (wndIndex === undefined) return fallback;
	let role: string | undefined;
	let name: string | undefined;
	let pos: number | undefined;
	// oxlint-disable-next-line secure-coding/no-redos-vulnerable-regex -- (.*)$ takes the rest whatever comes before it: one pass
	const split = /^([^A-Z]*)(.*)$/.exec(type);
	if (split && !type.includes(':') && own(SID_ROLES, split[1] ?? '') && split[2]) {
		role = own(SID_ROLES, split[1] ?? '');
		name = split[2];
	}
	const indexed = /^([a-z]+)\[(\d+)\]$/.exec(type);
	if (!role && indexed && own(SID_ROLES, indexed[1] ?? '')) {
		role = own(SID_ROLES, indexed[1] ?? '');
		pos = Number(indexed[2]);
	}
	if (!role) return fallback;
	const prefix = Object.entries(SID_ROLES).find(([, r]) => r === role)?.[0] ?? '';
	const rebuilt = `wnd[${wndIndex}]/${sub}/${prefix}${name ?? ''}${pos === undefined ? '' : `[${pos}]`}`;
	if (rebuilt !== sid) return fallback;
	const options: string[] = [];
	if (pos !== undefined) options.push(`pos: ${pos}`);
	if (name) options.push(`name: ${str(name)}`);
	if (sub !== 'usr') options.push(`sub: ${str(sub)}`);
	if (wndIndex !== '0') options.push(`wnd: ${wndIndex}`);
	return `page.getByRoleSID(${str(role)}, { ${options.join(', ')} })`;
}

/** The window index of a SAPGuiWindow object: from its id or name, or its type (main window: 0). */
function windowIndex(window: TestObject | undefined): number | undefined {
	if (!window) return undefined;
	const { properties: p } = window;
	const fromId = /wnd\[(\d+)\]$/.exec(p.id ?? '')?.[1] ?? /^wnd\[(\d+)\]$/.exec(p.name ?? '')?.[1];
	if (fromId !== undefined) return Number(fromId);
	if (p.guicomponenttype === '21' || p.type === 'GuiMainWindow') return 0;
	return undefined;
}

type SapTarget =
	| { kind: 'sid'; sid: string; type: string; assumed?: string }
	/** A toolbar button known only by `btn[n]`: the function key it stands for. */
	| { kind: 'vkey'; vkey: number; type: string }
	| { kind: 'unknown'; reason: string; type: string };

function sapTarget(objects: TestObject[]): SapTarget {
	const control = objects.at(-1);
	if (!control) return { kind: 'unknown', reason: 'no object', type: '' };
	const p = control.properties;
	const type =
		p.type ||
		own(COMPONENT_TYPES, p.guicomponenttype ?? '') ||
		own(CLASS_TYPE, control.className.toLowerCase()) ||
		'';
	const label = control.logical ? `"${control.logical}"` : control.className;
	if (p.id && !control.patterns.includes('id')) {
		const sid = p.id.replace(/^\/?app\/con\[\d+\]\/ses\[\d+\]\//i, '');
		if (/^wnd\[\d+\]\//.test(sid)) return { kind: 'sid', sid, type };
	}
	const name = p.name;
	if (!name || control.patterns.includes('name')) {
		return {
			kind: 'unknown',
			type,
			reason: control.known
				? `${label} has no technical name in the object repository`
				: `${label} is not in an object repository the import could read: export the test's object repository to XML (Object Repository Manager › File › Export to XML) and import again`
		};
	}
	const prefix = own(SID_PREFIX, type);
	const vkey = /^btn\[(\d+)\]$/.exec(name)?.[1];
	if (vkey !== undefined) return { kind: 'vkey', vkey: Number(vkey), type: 'GuiButton' };
	if (name.includes('['))
		return {
			kind: 'unknown',
			type,
			reason: `${label} (${name}) is a cell of a table or an indexed control: its full ID (id in the object repository) is needed`
		};
	if (!prefix)
		return {
			kind: 'unknown',
			type,
			reason: `the kind of field ${label} (${name}) is not known: its repository entry has no type or guicomponenttype`
		};
	const window = windowIndex(objects.findLast((o) => /^sapguiwindow$/i.test(o.className)));
	const sid = `wnd[${window ?? 0}]/usr/${prefix}${name}`;
	const assumed =
		window === undefined
			? `UFT ${label} is ${prefix}${name}, assumed in the main window directly on the screen (wnd[0]/usr)`
			: `UFT ${label} is ${prefix}${name}, assumed directly on the screen (wnd[${window}]/usr), not in a subscreen`;
	return { kind: 'sid', sid, type, assumed };
}

/**
 * Function keys by SAP's virtual key number, as WebGUI takes them from the keyboard. VKey 11 is
 * Save, Ctrl+S in WebGUI.
 */
function vkeyName(vkey: number): string | undefined {
	if (vkey === 0) return 'Enter';
	if (vkey === 11) return 'Control+S';
	if (vkey >= 1 && vkey <= 12) return `F${vkey}`;
	if (vkey >= 13 && vkey <= 24) return `Shift+F${vkey - 12}`;
	if (vkey >= 25 && vkey <= 36) return `Control+F${vkey - 24}`;
	if (vkey >= 37 && vkey <= 48) return `Control+Shift+F${vkey - 36}`;
	return {
		71: 'Control+F',
		80: 'Control+PageUp',
		81: 'PageUp',
		82: 'PageDown',
		83: 'Control+PageDown',
		86: 'Control+P'
	}[vkey];
}

/** UFT's SendKey constants (ENTER, F8, SHIFT_F3, CTRL_S, …) as keys for pressKey. */
export function sendKeyName(key: string): string | undefined {
	const k = key.toUpperCase();
	if (k === 'ENTER') return 'Enter';
	if (k === 'CTRL_S' || k === 'F11') return 'Control+S';
	const f = /^(SHIFT_|CTRL_|CTRL_SHIFT_)?F(\d{1,2})$/.exec(k);
	if (f) {
		const n = Number(f[2]);
		if (n < 1 || n > 12) return undefined;
		const mod =
			{ SHIFT_: 'Shift+', CTRL_: 'Control+', CTRL_SHIFT_: 'Control+Shift+' }[f[1] ?? ''] ?? '';
		return `${mod}F${n}`;
	}
	return {
		PAGEUP: 'PageUp',
		PAGEDOWN: 'PageDown',
		CTRL_PAGEUP: 'Control+PageUp',
		CTRL_PAGEDOWN: 'Control+PageDown',
		CTRL_F: 'Control+F',
		CTRL_P: 'Control+P'
	}[k];
}

/** The fields of the SAP GUI logon screen (S000): page.SAPLogin signs in instead. */
const LOGON_FIELDS = /^(?:RSYST-(?:BNAME|BCODE|MANDT|LANGU|NEWCODE))$/i;

// ---- Statements --------------------------------------------------------------------------------

const done = (line: Line, code: string[], describe: string, check?: string): Item => {
	const item: Item = { kind: 'statement', line: line.line, source: line.source, code, describe };
	if (check) item.check = check;
	return item;
};
const open = (line: Line, reason: string): Item => ({
	kind: 'statement',
	line: line.line,
	source: line.source,
	code: [],
	open: reason,
	describe: `Not translated: \`${line.source}\``
});

// ---- Passwords ---------------------------------------------------------------------------------
//
// The test file and the plan are checked in and shown to every member, and the plan goes to the AI
// provider when the generator runs. A password a UFT script holds must reach neither: its string
// literals are replaced by "***" in whatever the import writes, and the statement is never turned
// into code. What counts as a password is decided by names (of the field, the variable, the
// function, its parameters) and by the kind of field: ordinary values stay as they are.

const SECRET_PARTS = new Set([
	'pass',
	'passwd',
	'password',
	'passwort',
	'passphrase',
	'passcode',
	'kennwort',
	'pw',
	'pwd',
	'psw',
	'pswd',
	'secret',
	'bcode',
	'newcode'
]);
/** Words that end in "pass" and are no password. */
const NOT_A_PASS = /(?:by|com|encom|sur|tres|under|over)pass$/;

/**
 * Whether a name says it holds a password: a variable (`strPassword`, `sPwd`, `user_pw`, `strPwd1`,
 * `USERPWD`), a parameter, a logical name ("Password"), a field (`RSYST-BCODE`) or a description
 * (`type:=password`). UFT's own `micPass` (a passed step) is none.
 */
export function isSecretName(name: string): boolean {
	if (name.length > 200 || /^mic/i.test(name)) return false;
	const lower = name.toLowerCase();
	if (/passw|passphrase|passcode|kennwort/.test(lower)) return true;
	if (/^[a-z]+pass$/.test(lower) && !NOT_A_PASS.test(lower)) return true;
	// The words of the name: split at everything that is no letter or digit, and at camelCase. A
	// number at the end of a word is a count (`strPwd1`, `PWD2`), and a word written in one case
	// may end in the short form (`USERPWD`, `userpw`, `strpswd`).
	const parts = name.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/);
	return parts.some((part) => {
		const word = part.toLowerCase().replace(/\d+$/, '');
		return SECRET_PARTS.has(word) || /[a-z](?:pw|pwd|pswd)$/.test(word);
	});
}

/**
 * A function or method that signs in or encrypts: its plain arguments are a user and a password.
 * Not the words that only hold the letters (CatalogInfo, DialogName, DesignInput, AssignIndex).
 */
const SIGN_IN_NAME =
	/(?<!cata|dia|ana|back|pro|epi|mono|b)log[io]n|(?<!de|as|re)sign_?in|anmeld|authenti|credential|crypt/i;

const takesSecrets = (name: string, ctx: Context) =>
	SIGN_IN_NAME.test(name) || isSecretName(name) || ctx.secretFunctions.has(name.toLowerCase());

/** What to leave out of a statement's text: literals by their value, and all from an offset on. */
interface Secrets {
	/** Literals with these values, wherever they stand. */
	values?: Set<string>;
	/** Every literal that starts at or after this offset of the source. */
	from?: number;
	/** Numbers from that offset on as well: `pw = 123456`. */
	numbers?: boolean;
	/**
	 * Every value from the offset on is a password (a variable, a field, a keyed value), not maybe
	 * a user or a client as in a sign-in call with several values.
	 */
	sure?: boolean;
}

interface Span {
	start: number;
	end: number;
	value: string;
}

/**
 * The string literals of a statement (`"…"`, with `""` for a quote inside), each found once from
 * left to right: no regular expression, which a line of nothing but quotes would hold up.
 */
function literalSpans(text: string): Span[] {
	const spans: Span[] = [];
	let at = 0;
	for (;;) {
		const start = text.indexOf('"', at);
		if (start < 0) return spans;
		let inner = '';
		let from = start + 1;
		let end = text.length;
		for (;;) {
			const quote = text.indexOf('"', from);
			if (quote < 0) {
				inner += text.slice(from);
				break;
			}
			if (text[quote + 1] === '"') {
				inner += text.slice(from, quote + 1);
				from = quote + 2;
				continue;
			}
			inner += text.slice(from, quote);
			end = quote + 1;
			break;
		}
		spans.push({ start, end, value: inner });
		at = end;
	}
}

/**
 * An address without the password in it: the part before `@` (`https://user:pw@host`) and the
 * value of a query parameter called like a password (`sap-password=`, `pwd=`).
 */
function withoutUrlSecret(address: string): string {
	if (!address.includes('=') && !address.includes('@')) return address;
	return address
		.replace(/^(\s*[A-Za-z][A-Za-z0-9+.-]{0,30}:\/\/)[^/?#@\s]+@/, '$1***@')
		.replaceAll(/(^|[?&;])([^=&;#?\s]{1,60})=([^&;#\s]+)/g, (all, lead: string, key: string) =>
			isSecretName(key) ? `${lead}${key}=***` : all
		);
}

/**
 * The name of a value read from the data sheet, a parameter or the environment: the literal
 * behind `DataTable(`, `Parameter(`, `Environment.Value(` names where the value is, it is none.
 */
const STORE_KEY =
	/(?:\b(?:datatable|parameter|environment|testargs)\s*(?:\.\s*\w+\s*)*|\.\s*(?:getparameter|getsheet)\s*)\(\s*$/i;

/** The spans of a statement that are left out, each with what is written in its place. */
function secretSpans(source: string, secrets: Secrets, keys: boolean): (Span & { put: string })[] {
	const found: (Span & { put: string })[] = [];
	const { from, values } = secrets;
	let at = 0;
	for (const span of literalSpans(source)) {
		const before = at;
		at = span.end;
		if (values?.has(span.value)) {
			found.push({ ...span, put: '"***"' });
			continue;
		}
		if (
			from !== undefined &&
			span.start >= from &&
			!(keys && STORE_KEY.test(source.slice(Math.max(before, span.start - 80), span.start)))
		) {
			found.push({ ...span, put: '"***"' });
			continue;
		}
		const address = withoutUrlSecret(span.value);
		if (address !== span.value) found.push({ ...span, put: `"${address.replaceAll('"', '""')}"` });
	}
	return found;
}

/**
 * The statement with its secret literals replaced by "***". With `keys`, the names of values read
 * from the data sheet, a parameter or the environment stay.
 */
function maskLiterals(source: string, secrets: Secrets, keys = false): string {
	const { from } = secrets;
	const code = (to: number, at: number) => {
		const piece = source.slice(at, to);
		if (!secrets.numbers || from === undefined || to <= from) return piece;
		return piece.replaceAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g, (n, index: number) =>
			at + index >= from ? '***' : n
		);
	};
	let out = '';
	let at = 0;
	for (const span of secretSpans(source, secrets, keys)) {
		out += code(span.start, at) + span.put;
		at = span.end;
	}
	return out + code(source.length, at);
}

/** The plain arguments of sign-in calls inside a value: `Login("user", "pw")`, `Crypt.Encrypt("pw")`. */
function signInArguments(expr: Expr, ctx: Context, out: Expr[]) {
	if (expr.kind === 'concat') for (const part of expr.parts) signInArguments(part, ctx, out);
	if (expr.kind !== 'path') return;
	for (const segment of expr.segments)
		for (const arg of segment.args ?? []) {
			if (takesSecrets(segment.name, ctx)) out.push(arg);
			signInArguments(arg, ctx, out);
		}
}

/** Whether the object a statement works on is a password field: by its kind, or by what it is called. */
function secretObject(segments: Segment[], ctx: Context): boolean {
	const last = segments.at(-1);
	if (!last) return false;
	// What the script itself calls it: a logical name or a description (`type:=password`).
	if ((last.args ?? []).some((arg) => isSecretName(literal(arg) ?? ''))) return true;
	const objects = resolveChain(segments, ctx);
	const control = objects?.at(-1);
	if (!objects || !control) return false;
	const p = control.properties;
	if ([p.name, p['html id'], p.placeholder, control.logical].some((n) => n && isSecretName(n)))
		return true;
	if (p.type?.toLowerCase() === 'password' || p.guicomponenttype === '33') return true;
	if (!objects.some((o) => isSapGui(o.className))) return false;
	const target = sapTarget(objects);
	return (
		target.type === 'GuiPasswordField' || (target.kind === 'sid' && target.sid.includes('/pwd'))
	);
}

interface Word {
	word: string;
	at: number;
	/** The character after the word and the blanks behind it, '' at the end. */
	next: string;
}

/** The words of a statement outside its literals, from left to right. */
function codeWords(text: string): Word[] {
	const words: Word[] = [];
	let at = 0;
	const scan = (to: number) => {
		for (const m of text.slice(at, to).matchAll(/[A-Za-z_]\w*\s*/g))
			words.push({
				word: m[0].trimEnd(),
				at: at + m.index,
				next: text[at + m.index + m[0].length] ?? ''
			});
	};
	for (const span of literalSpans(text)) {
		scan(span.start);
		at = span.end;
	}
	scan(text.length);
	return words;
}

const AFTER_OBJECT = /\s*\)\s*\.\s*[A-Za-z_]/y;
/** Behind the key of a keyed value that is assigned or compared: `("Password", sheet) = `. */
const KEY_ASSIGNED = /^[^"=]*\)\s*=/;
/** Between a value and the name it is compared with: `"pw" = strPassword`. */
const COMPARED = /^[\s()]*(?:=|<>|<=?|>=?)[\s()]*$/;

/**
 * For a statement the import cannot take apart (`If x Then Field.Set "pw"`, a condition, a loop, a
 * keyed value `Environment("Password") = "pw"`): the offset from which its literals are left out,
 * going by the words in it. A name that holds a password, a sign-in function or SetSecure: from
 * that word on, and from the value before it when the two are compared. A field or a key called
 * like a password with a method or `=` after it: from behind its name on.
 */
function secretFrom(text: string, ctx: Context, names: Set<string>): Secrets | undefined {
	const spans = literalSpans(text);
	let at = 0;
	// Where the literals joined with `&` that end at `at` begin.
	let run = -1;
	for (let i = 0; i <= spans.length; i++) {
		const span = spans[i];
		const piece = text.slice(at, span?.start ?? text.length);
		for (const m of piece.matchAll(/[A-Za-z_]\w*/g)) {
			const name = isSecretName(m[0]) || names.has(m[0].toLowerCase());
			if (!name && m[0].toLowerCase() !== 'setsecure' && !takesSecrets(m[0], ctx)) continue;
			if (run >= 0 && name && COMPARED.test(piece.slice(0, m.index)))
				return { from: run, numbers: true, sure: true };
			return {
				from: at + m.index,
				numbers: true,
				sure: name || m[0].toLowerCase() === 'setsecure'
			};
		}
		if (!span) break;
		if (run < 0 || !/^\s*&\s*$/.test(piece)) run = span.start;
		at = span.end;
		if (!isSecretName(span.value)) continue;
		AFTER_OBJECT.lastIndex = at;
		if (AFTER_OBJECT.test(text) || KEY_ASSIGNED.test(text.slice(at, at + 200)))
			return { from: at, sure: true };
	}
	return undefined;
}

/** Methods that put a value under a key: `dict.Add "password", "pw"`. */
const KEYED_METHOD = /^(?:add|item|put|set|setitem|setvalue|setproperty|value)$/i;

/** How a call takes passwords: as the values of an action, of the method, or behind a key. */
type Takes = 'action' | 'sign-in' | 'field' | 'key' | undefined;

function callTakes(statement: Extract<Statement, { kind: 'call' }>, ctx: Context): Takes {
	const { segments, method, args } = statement;
	const m = method.toLowerCase();
	// The values handed to an action that signs in: `RunAction "Login [Common]", oneIteration, "pw"`.
	if (m === 'runaction') return takesSecrets(literal(args[0]) ?? '', ctx) ? 'action' : undefined;
	if (m === 'setsecure' || isSecretName(method) || secretObject(segments, ctx)) return 'field';
	if (takesSecrets(method, ctx)) return 'sign-in';
	if (KEYED_METHOD.test(m) && args.length > 1 && isSecretName(literal(args[0]) ?? '')) return 'key';
	return undefined;
}

const hasNumber = (expr: Expr): boolean =>
	expr.kind === 'number' || (expr.kind === 'concat' && expr.parts.some((part) => hasNumber(part)));

/** What of a statement is a password, by its parts where the import could take it apart. */
function secretsOf(
	line: Line,
	statement: Statement | undefined,
	takes: Takes,
	ctx: Context,
	names: Set<string>
): Secrets {
	const source = line.source;
	if (!statement || statement.kind === 'other') {
		const found = secretFrom(source, ctx, names);
		if (found) return found;
		// The object of a `With` around the statement is in `text` only.
		const outer = line.text === source ? undefined : secretFrom(line.text, ctx, names);
		return outer ? { ...outer, from: 0 } : {};
	}
	const words = codeWords(source);
	/** The first sign-in call in the statement from an offset on: `Login(`, `Crypt.Encrypt(`. */
	const call = (start: number) =>
		words.find((w) => w.at >= start && w.next === '(' && takesSecrets(w.word, ctx))?.at;
	if (statement.kind === 'assign') {
		// The target is one name without arguments: the first `=` outside the literals follows it.
		// A name in brackets may hold anything, also a `=`: it ends at its bracket.
		const plain = /^[A-Za-z_]\w*$/.test(statement.target);
		const equals = source.indexOf('=', plain ? (words[0]?.at ?? 0) : source.indexOf(']') + 1);
		if (isSecretName(statement.target) || names.has(statement.target.toLowerCase()))
			return {
				from: Math.max(equals, 0),
				numbers: plain && hasNumber(statement.value),
				sure: true
			};
		const from = call(Math.max(equals, 0));
		return from === undefined ? {} : { from };
	}
	const method = statement.method.toLowerCase();
	const at = words.find((w) => w.word.toLowerCase() === method)?.at ?? 0;
	if (takes === 'field' || takes === 'sign-in')
		return {
			from: at,
			// A number is a password where a value is typed, not in `.Exist(10)`.
			numbers:
				(takes === 'sign-in' || /^(?:set|setsecure|type)$/.test(method)) &&
				statement.args.some((arg) => hasNumber(arg)),
			sure: takes === 'field'
		};
	const nested = call(0);
	if (takes) {
		// Behind the name of the action or the key, which stays.
		const first = literalSpans(source).find((span) => span.start >= at);
		const from = Math.min(first?.end ?? at, nested ?? Infinity);
		return { from, sure: takes === 'key' && nested === undefined };
	}
	return nested === undefined ? {} : { from: nested };
}

/** Words of a statement that are no variable of the script. */
const NO_VARIABLE =
	/^(?:mic\w*|dt\w*|vb\w*|true|false|nothing|empty|null|me|oneiteration|alliterations|and|or|not|xor|is|mod|then|else|elseif|end|if|call|set|new|to|step)$/i;

/** The variables handed over as they are: `sKey`, and those of a value joined with `&`. */
function variablesIn(expr: Expr, out: Set<string>) {
	if (expr.kind === 'concat') for (const part of expr.parts) variablesIn(part, out);
	if (expr.kind !== 'path' || expr.segments.length !== 1) return;
	const [only] = expr.segments;
	if (only && !only.args && !NO_VARIABLE.test(only.name)) out.add(only.name.toLowerCase());
}

/**
 * The variables a statement hands to a sign-in call, SetSecure, an action that signs in or a
 * password field: what they are set to elsewhere in the action is a password, whatever their name.
 */
function secretVariables(
	line: Line,
	statement: Statement | undefined,
	takes: Takes,
	ctx: Context,
	out: Set<string>
) {
	if (!statement || statement.kind === 'other') {
		if (/^(?:(?:public|private)\s+)?(?:function|sub)\b/i.test(line.source)) return;
		const found = secretFrom(line.source, ctx, out);
		if (found?.from === undefined) return;
		const words = codeWords(line.source);
		const start = words.findIndex((w) => w.at >= (found.from ?? 0));
		const trigger = words[start];
		// A name that is compared or assigned is no call that takes values.
		if (trigger?.at === found.from && /^[=<>&+\-*/),]?$/.test(trigger.next)) return;
		for (let i = start; i >= 0 && i < words.length; i++) {
			const w = words[i];
			if (!w || /^(?:then|else|elseif)$/i.test(w.word)) return;
			if (w === trigger && w.at === found.from) continue;
			if (w.next === '(' || w.next === '.' || line.source[w.at - 1] === '.') continue;
			if (!NO_VARIABLE.test(w.word)) out.add(w.word.toLowerCase());
		}
		return;
	}
	const handed: Expr[] = [];
	if (statement.kind === 'assign') {
		signInArguments(statement.value, ctx, handed);
	} else {
		if (takes === 'action') handed.push(...statement.args.slice(1));
		else if (takes === 'field' || takes === 'sign-in') handed.push(...statement.args);
		for (const arg of statement.args) signInArguments(arg, ctx, handed);
		for (const segment of statement.segments)
			for (const arg of segment.args ?? []) signInArguments(arg, ctx, handed);
	}
	for (const expr of handed) variablesIn(expr, out);
}

/** A value shorter than this is not looked for in other statements: "", "X" and "1" are everywhere. */
const MIN_SECRET_VALUE = 3;

/** Whether a comment of the script talks about a password: such a comment is not copied. */
function mentionsSecret(comment: string): boolean {
	return (comment.match(/[A-Za-z_][\w-]*/g) ?? []).some((word) => isSecretName(word));
}

const SECRET_REASON =
	'a password or sign-in value written in the script: put it into a setting and read it from there (fillSecret(locator, process.env.<SETTING>!) for a field), never a value in the code';

/**
 * An open statement on a password field or with an encrypted value: every value it sets is left
 * out of the comment in the test file and the plan, whatever its name.
 */
function openSecret(line: Line, reason: string): Item {
	// From the method on (`.Set`, `.SetSecure`); the names of the objects before it stay.
	let method = -1;
	let at = 0;
	const find = (code: string, offset: number) => {
		for (const m of code.matchAll(/\.\s*(?:set|setsecure|type)\b/gi)) method = offset + m.index;
	};
	for (const span of literalSpans(line.source)) {
		find(line.source.slice(at, span.start), at);
		at = span.end;
	}
	find(line.source.slice(at), at);
	const masked = maskLiterals(line.source, { from: Math.max(method, 0) });
	return {
		kind: 'statement',
		line: line.line,
		source: masked,
		code: [],
		open: reason,
		describe: `Not translated: \`${masked}\``
	};
}

/** UFT methods that only wait or tidy up: nothing to do in Playwright, which waits for each control. */
const NOTHING_TO_DO =
	/^(?:sync|maximize|minimize|restore|activate|resize|move|highlight|refreshobject|init)$/i;

const DECLARES = /^(?:option\s+explicit|dim\b|const\b)/i;

/** Translates the lines of one action. `next` lets a statement take the one after it (OK code + Enter). */
export function translateLines(lines: Line[], ctx: Context): Item[] {
	const items: Item[] = [];
	// For each line, the index of the next statement after it (no comment, no block line): found
	// once from the end, not searched for from each statement.
	const following = Array.from<number>({ length: lines.length }).fill(-1);
	let upcoming = -1;
	for (let i = lines.length - 1; i >= 0; i--) {
		following[i] = upcoming;
		const l = lines[i];
		if (l && l.comment === undefined && !l.structure) upcoming = i;
	}
	// Three passes, each once over the lines. The first takes the statements apart and collects the
	// variables handed to a sign-in: a password may be set to a variable with any name, lines before
	// the call that says what it is.
	const statements: (Statement | undefined)[] = [];
	const taking: Takes[] = [];
	const names = new Set<string>();
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (!l || l.comment !== undefined) continue;
		// Taken apart once, and never at the price of the whole import: a statement the parser
		// fails on is one the import does not understand.
		let statement: Statement | undefined;
		if (!l.structure) {
			try {
				statement = parseStatement(l.text);
			} catch {
				statement = { kind: 'other' };
			}
		}
		statements[i] = statement;
		taking[i] = statement?.kind === 'call' ? callTakes(statement, ctx) : undefined;
		secretVariables(l, statement, taking[i], ctx, names);
	}
	// The second finds what each statement holds, and collects the values that are passwords: the
	// same value written anywhere else in the action is left out as well.
	const found: (Secrets | undefined)[] = [];
	const values = new Set<string>();
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		if (!l || l.comment !== undefined) continue;
		const secrets = secretsOf(l, statements[i], taking[i], ctx, names);
		found[i] = secrets;
		if (secrets.from === undefined) continue;
		const spans = secretSpans(l.source, secrets, true).filter(
			(s) => s.start >= (secrets.from ?? 0)
		);
		// A sign-in call with several values has a user and a client among them: only its own text
		// goes without them.
		if (secrets.sure || spans.length === 1)
			for (const span of spans)
				if (span.value.trim().length >= MIN_SECRET_VALUE) values.add(span.value);
	}
	for (let i = 0; i < lines.length; i++) {
		const written = lines[i];
		if (!written) continue;
		if (written.comment !== undefined) {
			if (written.blocks.length === 0 && written.comment)
				items.push({
					kind: 'comment',
					line: written.line,
					text: mentionsSecret(written.comment)
						? '(a comment of the UFT script that mentions a password was left out)'
						: written.comment
				});
			continue;
		}
		const statement = statements[i];
		// From here on only the statement without its passwords: whatever is written about it (a
		// comment in the test file, a step of the plan) is written from `line`.
		const masked = maskLiterals(written.source, { ...found[i], values }, true);
		const secret = masked !== written.source;
		const line: Line = secret ? { ...written, source: masked } : written;
		if (line.structure) {
			// The lines that open a block are what a person has to translate by hand, with what is inside.
			if (/^(?:if|for|do|while|select)\b/i.test(line.source) && line.blocks.length === 0)
				items.push(
					open(
						line,
						'control flow (conditions and loops) is translated by hand, with the statements inside'
					)
				);
			else if (/^(?:function|sub)\b/i.test(line.source) && line.blocks.length === 0)
				items.push(
					open(line, 'a function of the action: write it as a helper in sap-tests/helpers')
				);
			continue;
		}
		if (line.blocks.length > 0) {
			const block = line.blocks.at(-1) ?? 'a block';
			items.push({
				kind: 'statement',
				line: line.line,
				source: line.source,
				code: [],
				open: `inside ${block}`,
				describe: `(inside ${block}) \`${line.source}\``
			});
			continue;
		}
		if (!statement) continue;
		// A password a variable is set to never becomes a variable of the test.
		if (secret && statement.kind === 'assign') {
			items.push(open(line, SECRET_REASON));
			continue;
		}
		// The statement after this one, which it may take (OK code + Enter), when only comments and
		// declarations stand between them: a block or a loop between them must not be skipped.
		const nextIndex = following[i] ?? -1;
		let nextLine = lines[nextIndex];
		for (let k = i + 1; k < nextIndex && nextLine; k++) {
			const between = lines[k];
			if (between && between.comment === undefined && !DECLARES.test(between.source))
				nextLine = undefined;
		}
		let result: { item: Item; consumedNext?: boolean };
		try {
			result = translateStatement(line, statement, ctx, nextLine);
		} catch {
			result = { item: open(line, 'not understood by the import') };
		}
		// Translated, but with a password in the code: it stays for a person, without the value.
		if (
			secret &&
			result.item.kind === 'statement' &&
			!result.item.open &&
			result.item.code.length > 0
		)
			result = { item: open(line, SECRET_REASON) };
		items.push(result.item);
		if (result.consumedNext && nextLine) i = nextIndex;
	}
	return items;
}

function translateStatement(
	line: Line,
	statement: Statement,
	ctx: Context,
	next: Line | undefined
): { item: Item; consumedNext?: boolean } {
	if (statement.kind === 'other') {
		if (/^on\s+error\s+resume\s+next$/i.test(line.text))
			return {
				item: open(
					line,
					'UFT went on after errors from here on; a Playwright test stops at the first one. Remove this once the steps below are checked'
				)
			};
		if (/^on\s+error\s+goto\s+0$/i.test(line.text))
			return { item: done(line, [], 'Errors stop the test again (as in Playwright)') };
		return { item: open(line, 'not understood by the import') };
	}
	if (statement.kind === 'assign') return { item: translateAssign(line, statement, ctx) };
	const { segments, method, args } = statement;
	const m = method.toLowerCase();

	// Statements without an object.
	if (segments.length === 0) {
		if (m === 'runaction') {
			const name = literal(args[0]);
			if (!name)
				return { item: open(line, 'RunAction with an action name that is not a plain string') };
			const ref = /^([^[]*)\[(.+)\]$/.exec(name.trimEnd());
			const item: Item = {
				kind: 'runAction',
				line: line.line,
				source: line.source,
				name: (ref?.[1] ?? name).trim()
			};
			if (ref?.[2]) item.test = ref[2].trim();
			const iterations = args[1] ? (bareName(args[1]) ?? literal(args[1])) : undefined;
			if (iterations && iterations.toLowerCase() !== 'oneiteration') item.iterations = iterations;
			return { item };
		}
		if (m === 'wait')
			return {
				item: done(line, [], 'A fixed wait in UFT: not needed, Playwright waits for each control')
			};
		if (m === 'msgbox' || m === 'print')
			return {
				item: done(line, [], `${method}: shows a text while UFT runs, not needed in a test`)
			};
		if (/^(?:exittest|exitaction|exitactioniteration|exittestiteration)$/.test(m))
			return {
				item: open(
					line,
					`${method} ends the test or action early: translate it with the condition around it`
				)
			};
		const library = ctx.functions.get(m);
		if (library)
			return {
				item: open(
					line,
					`calls ${method} from the function library ${library}: translate the function into a helper in sap-tests/helpers and call that`
				)
			};
		return {
			item: open(
				line,
				`calls ${method}, which the import does not know (a function from a library that was not part of the import?)`
			)
		};
	}

	const root = segments[0]?.name.toLowerCase() ?? '';
	if (root === 'reporter') {
		if (m === 'reportevent') {
			const step = args[1] ? value(args[1], ctx) : undefined;
			const status = bareName(args[0])?.toLowerCase();
			if (status === 'micfail')
				return {
					item: open(line, 'reports a failure: write the check that should fail here with expect')
				};
			return {
				item: done(
					line,
					step
						? [
								`// UFT reported: ${flat(
									args
										.slice(1)
										.map((a) => literal(a) ?? '…')
										.join(' – ')
								)}`
							]
						: [],
					'A report line of UFT (kept as a comment)'
				)
			};
		}
		return { item: done(line, [], `Reporter.${method}: reporting settings of UFT, not needed`) };
	}
	if (root === 'datatable')
		return {
			item: open(
				line,
				'works on the data sheet itself: write the data the test needs into the DATA constant, or one test per row'
			)
		};
	if (root === 'systemutil') {
		const program = literal(args[0])?.toLowerCase() ?? '';
		if (m === 'run' && /(?:iexplore|chrome|msedge|firefox)(?:\.exe)?$/.test(program)) {
			const url = literal(args[1]);
			if (url) return { item: navigate(line, url, ctx) };
		}
		if (m === 'run' && program.includes('saplogon'))
			return {
				item: done(
					line,
					[],
					'Starts SAP Logon: the test signs in to WebGUI with page.SAPLogin instead'
				)
			};
		if (m.startsWith('closeprocessby') || m === 'closedescendentprocesses')
			return {
				item: done(line, [], 'Closes programs after UFT: Playwright closes its browser itself')
			};
		return {
			item: open(line, `SystemUtil.${method} starts or stops programs on the UFT computer`)
		};
	}
	if (root === 'sapguiutil') {
		if (/^autologon/i.test(m))
			return {
				item: done(line, [], 'Signs in to SAP: done by page.SAPLogin at the start of the test')
			};
		if (/^close/i.test(m))
			return { item: done(line, [], 'Closes the SAP GUI connections: not needed in the browser') };
		return { item: open(line, `SAPGuiUtil.${method} has no counterpart in WebGUI`) };
	}

	const objects = resolveChain(segments, ctx);
	if (!objects)
		return { item: open(line, 'an object is named with something other than a plain string') };
	const classes = objects.map((o) => o.className);
	if (classes.some((c) => isSapGui(c))) {
		ctx.surface.sapgui++;
		return translateSapGui(line, objects, method, args, ctx, next);
	}
	if (classes.some((c) => isWeb(c))) {
		ctx.surface.fiori++;
		return { item: translateWeb(line, objects, method, args, ctx) };
	}
	return { item: open(line, `${classes.join('.')} is not an SAP GUI or web object`) };
}

function translateAssign(
	line: Line,
	statement: Extract<Statement, { kind: 'assign' }>,
	ctx: Context
): Item {
	const target = statement.target;
	const name = varName(target);
	if (!name) return open(line, 'a variable name that is not a plain identifier');
	const known = ctx.vars.get(target.toLowerCase());
	const declare = (expression: string, describe: string) => {
		if (known) return done(line, [`${known} = ${expression};`], describe);
		ctx.vars.set(target.toLowerCase(), name);
		return done(line, [`let ${name} = ${expression};`], describe);
	};
	const direct = value(statement.value, ctx);
	if (direct !== undefined) return declare(direct, `Remember ${target}`);
	// x = <object>.GetROProperty("…"): a value read from the screen.
	if (statement.value.kind === 'path') {
		const segments = [...statement.value.segments];
		const last = segments.pop();
		if (last?.name.toLowerCase() === 'getroproperty') {
			const property = literal(last.args?.[0])?.toLowerCase();
			const objects = resolveChain(segments, ctx);
			if (property && objects) {
				const read = readProperty(objects, property, ctx);
				if (read) return declare(read.expression, `Read ${read.describe} into ${target}`);
			}
		}
	}
	return open(line, 'a value the import cannot translate');
}

/** An expression that reads a property of a screen object, as GetROProperty does. */
function readProperty(
	objects: TestObject[],
	property: string,
	ctx: Context
): { expression: string; describe: string } | undefined {
	const control = objects.at(-1);
	if (!control) return undefined;
	if (/^sapguistatusbar$/i.test(control.className)) {
		ctx.surface.sapgui++;
		ctx.webgui.add('readStatusBar');
		if (property === 'text')
			return { expression: '(await readStatusBar(page)).text', describe: 'the status bar text' };
		if (property === 'messagetype')
			return {
				expression: '(await readStatusBar(page)).type',
				describe: 'the status bar message type'
			};
		return undefined;
	}
	if (objects.some((o) => isSapGui(o.className))) {
		ctx.surface.sapgui++;
		const target = sapTarget(objects);
		if (target.kind !== 'sid' || target.assumed) return undefined;
		const locator = sidLocator(target.sid);
		if (property === 'value' || property === 'text')
			return {
				expression: `await ${locator}.inputValue()`,
				describe: `the value of ${target.sid}`
			};
	}
	return undefined;
}

function translateSapGui(
	line: Line,
	objects: TestObject[],
	method: string,
	args: Expr[],
	ctx: Context,
	next: Line | undefined
): { item: Item; consumedNext?: boolean } {
	// Signing in counts only at the start: everything else SAP GUI does before it is a step.
	const before = ctx.sapSteps;
	ctx.sapSteps++;
	const m = method.toLowerCase();
	const control = objects.at(-1);
	const cls = control?.className.toLowerCase() ?? '';
	if (NOTHING_TO_DO.test(m))
		return { item: done(line, [], `${method}: not needed, Playwright waits for each control`) };

	if (cls === 'sapguisession') {
		if (m === 'reset')
			return {
				item: done(line, [], 'Back to the start: each Playwright test starts on its own anyway')
			};
		return { item: open(line, `SAPGuiSession.${method} has no counterpart in WebGUI`) };
	}
	if (cls === 'sapguiwindow') {
		if (m === 'sendkey') {
			const key = bareName(args[0]) ?? literal(args[0]);
			const name = key ? sendKeyName(key) : undefined;
			if (!name)
				return { item: open(line, `the key ${key ?? '?'} has no counterpart the import knows`) };
			ctx.webgui.add('pressKey');
			return { item: done(line, [`await pressKey(page, ${str(name)});`], `Press ${name}`) };
		}
		if (m === 'close')
			return {
				item: open(
					line,
					'closes an SAP GUI window: in WebGUI, use the button or key that closes it (often F12 or F3)'
				)
			};
		return { item: open(line, `SAPGuiWindow.${method} has no counterpart the import knows`) };
	}
	if (cls === 'sapguistatusbar') {
		if (m === 'checkproperty') {
			const property = literal(args[0])?.toLowerCase();
			const expected = args[1] ? value(args[1], ctx) : undefined;
			if (property === 'messagetype' && args[1]) {
				const type = literal(args[1])?.toUpperCase();
				if (type && /^[SWEAI]$/.test(type)) {
					ctx.webgui.add('expectStatusBar');
					return {
						item: done(
							line,
							[`await expectStatusBar(page, ${str(type)});`],
							`The status bar shows a message of type ${type}`
						)
					};
				}
			}
			if (property === 'text' && expected)
				return {
					item: open(
						line,
						`checks the whole status bar text: write expectStatusBar(page, <type S, W or E>, <its fixed part, without document numbers>), from ${expected}`
					)
				};
		}
		if (m === 'check')
			return {
				item: open(
					line,
					'a checkpoint: what it checks is in the binary Resource.mtr. Write it with expectStatusBar(page, type, text)'
				)
			};
		return { item: open(line, `SAPGuiStatusBar.${method} has no counterpart the import knows`) };
	}

	// OK code: `/nVA01` with Enter right after is a transaction start.
	if (cls === 'sapguiokcode' && m === 'set') {
		const code = literal(args[0]);
		const tcode =
			code === undefined ? undefined : /^(?:\/n)?([A-Za-z]\w*)$/i.exec(code.trim())?.[1];
		const nextStatement = next ? parseStatement(next.text) : undefined;
		const enterNext =
			nextStatement?.kind === 'call' &&
			nextStatement.method.toLowerCase() === 'sendkey' &&
			/^enter$/i.test(bareName(nextStatement.args[0]) ?? literal(nextStatement.args[0]) ?? '') &&
			next?.blocks.length === 0;
		if (tcode && enterNext) {
			ctx.webgui.add('runTransaction');
			return {
				item: done(
					line,
					[`await runTransaction(page, ${str(tcode.toUpperCase())});`],
					`Start transaction ${tcode.toUpperCase()}`
				),
				consumedNext: true
			};
		}
		const v = args[0] ? value(args[0], ctx) : undefined;
		if (!v) return { item: open(line, 'a value the import cannot translate') };
		return {
			item: done(
				line,
				[`await page.getByRoleSID('okCode', {}).fill(${v});`],
				'Type into the command field'
			)
		};
	}

	const target = sapTarget(objects);
	if (target.kind === 'unknown') return { item: open(line, target.reason) };
	if (target.kind === 'vkey') {
		const key = vkeyName(target.vkey);
		if (!key || !/^(?:click|press)$/.test(m))
			return {
				item: open(
					line,
					`the toolbar button btn[${target.vkey}] without its full ID: give its id in the object repository`
				)
			};
		ctx.webgui.add('pressKey');
		return {
			item: done(
				line,
				[`await pressKey(page, ${str(key)});`],
				`Press toolbar button btn[${target.vkey}] (${key})`,
				`UFT ${control?.logical ? `"${control.logical}"` : 'button'} is btn[${target.vkey}]; pressed as its function key ${key}`
			)
		};
	}
	const name = target.sid.split('/').at(-1) ?? '';
	if (LOGON_FIELDS.test(name.replace(/^[a-z]+/, ''))) {
		// At the start, the sign-in page.SAPLogin does anyway. Later in the test, another user.
		ctx.sapSteps = before;
		if (before === 0)
			return {
				item: done(
					line,
					[],
					'The SAP logon screen: page.SAPLogin signs in at the start of the test'
				)
			};
		return {
			item: openSecret(
				line,
				'signs in again in the middle of the test, maybe as another user: sign in with page.SAPLogin and that user from a setting (a second user), and check that the test means it'
			)
		};
	}
	const locator = sidLocator(target.sid);
	const what = control?.logical ? `"${control.logical}" (${target.sid})` : target.sid;
	const isPassword = target.type === 'GuiPasswordField' || target.sid.includes('/pwd');

	if (target.type === 'GuiComboBox' && (m === 'set' || m === 'select'))
		return {
			item: open(
				line,
				'a combo box: in WebGUI it is a list to open and pick from; record this step once to see how'
			)
		};
	if (m === 'set') {
		if (isPassword)
			return {
				item: openSecret(
					line,
					'a password field: use fillSecret(locator, process.env.<SETTING>!) with the password from a setting, never a value in the code'
				)
			};
		const type = target.type;
		if (type === 'GuiCheckBox') {
			const on = (literal(args[0]) ?? '').toUpperCase();
			if (on !== 'ON' && on !== 'OFF')
				return { item: open(line, 'a check box set to a value that is not ON or OFF') };
			return {
				item: done(
					line,
					[`await ${locator}.${on === 'ON' ? 'check' : 'uncheck'}();`],
					`${on === 'ON' ? 'Tick' : 'Untick'} ${what}`,
					target.assumed
				)
			};
		}
		if (type === 'GuiRadioButton')
			return { item: done(line, [`await ${locator}.click();`], `Choose ${what}`, target.assumed) };
		const v = args[0] ? value(args[0], ctx) : undefined;
		if (!v) return { item: open(line, 'a value the import cannot translate') };
		return {
			item: done(
				line,
				[`await ${locator}.fill(${v});`],
				`Enter ${describeValue(args[0])} in ${what}`,
				target.assumed
			)
		};
	}
	if (m === 'setsecure')
		return {
			item: openSecret(
				line,
				'an encrypted value (SetSecure): put it into a setting and use fillSecret(locator, process.env.<SETTING>!)'
			)
		};
	if (m === 'select' && target.type === 'GuiRadioButton')
		return { item: done(line, [`await ${locator}.click();`], `Choose ${what}`, target.assumed) };
	if (m === 'select' && target.type === 'GuiTab')
		return {
			item: done(line, [`await ${locator}.click();`], `Open the tab ${what}`, target.assumed)
		};
	if (/^(?:click|press)$/.test(m))
		return { item: done(line, [`await ${locator}.click();`], `Click ${what}`, target.assumed) };
	if (m === 'setfocus')
		return {
			item: done(line, [`await ${locator}.focus();`], `Put the cursor in ${what}`, target.assumed)
		};
	if (m === 'checkproperty') {
		const property = literal(args[0])?.toLowerCase();
		const expected = args[1] ? value(args[1], ctx) : undefined;
		if ((property === 'value' || property === 'text') && expected)
			return {
				item: done(
					line,
					[`await expect(${locator}).toHaveValue(${expected});`],
					`${what} shows ${describeValue(args[1])}`,
					target.assumed
				)
			};
		if (property === 'enabled' || property === 'changeable') {
			const on = (bareName(args[1]) ?? literal(args[1]) ?? '').toLowerCase();
			if (on === 'true' || on === 'false')
				return {
					item: done(
						line,
						[`await expect(${locator}).${on === 'true' ? 'toBeEditable' : 'not.toBeEditable'}();`],
						`${what} is ${on === 'true' ? '' : 'not '}changeable`,
						target.assumed
					)
				};
		}
		return {
			item: open(
				line,
				`checks the property ${property ?? '?'}, which the import does not translate`
			)
		};
	}
	if (m === 'check')
		return {
			item: open(
				line,
				'a checkpoint: what it checks is in the binary Resource.mtr. Write it with expect'
			)
		};
	if (m === 'output')
		return {
			item: open(
				line,
				'an output value into the data sheet: read the value into a variable instead'
			)
		};
	return {
		item: open(
			line,
			`${control?.className ?? 'SAPGui'}.${method} has no counterpart the import knows`
		)
	};
}

function describeValue(expr: Expr | undefined): string {
	if (!expr) return 'a value';
	if (expr.kind === 'string' || expr.kind === 'number') return `"${expr.value}"`;
	if (expr.kind === 'concat') return expr.parts.map(describeValue).join(' and ');
	if (expr.kind !== 'path') return 'a value';
	const [first, second] = expr.segments;
	const head = first?.name.toLowerCase();
	const key = literal(first?.args?.[0]) ?? literal(second?.args?.[0]);
	if (head === 'datatable' && key) return `the data sheet value "${key}"`;
	if ((head === 'parameter' || head === 'testargs') && key) return `the parameter "${key}"`;
	if (head === 'environment' && key) return `the environment value "${key}"`;
	return expr.segments.map((s) => s.name).join('.');
}

// ---- Web and SAPUI5 → Fiori --------------------------------------------------------------------

function navigate(line: Line, url: string, ctx: Context): Item {
	ctx.surface.fiori++;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return open(line, 'an address the import cannot read');
	}
	// A password in the address stays out of the code and the plan: the sign-in is page.SAPLogin's.
	if (
		parsed.username ||
		parsed.password ||
		[...parsed.searchParams.keys()].some((key) => isSecretName(key))
	)
		return open(line, SECRET_REASON);
	// One leading slash: `//host/x` would be another host, not a path on SAP_URL.
	const path = `/${parsed.pathname.replace(/^\/+/, '')}${parsed.search}${parsed.hash}`;
	return done(
		line,
		[`await page.goto(new URL(${str(path)}, process.env.SAP_URL).href);`],
		`Open ${path}`,
		`UFT opened ${parsed.origin}; the test opens the same path on SAP_URL`
	);
}

/** The text a web or UI5 object shows, from the properties UFT keeps for it. */
function shownText(o: TestObject): { text: string; assumed?: string } | undefined {
	const p = o.properties;
	for (const key of ['text', 'innertext', 'name', 'value', 'title']) {
		const v = p[key];
		if (v && !o.patterns.includes(key)) return { text: v.trim() };
	}
	if (o.logical && !o.known)
		return {
			text: o.logical,
			assumed: `the text "${o.logical}" is the logical name in UFT; no object repository named the control's text`
		};
	return undefined;
}

function translateWeb(
	line: Line,
	objects: TestObject[],
	method: string,
	args: Expr[],
	ctx: Context
): Item {
	const m = method.toLowerCase();
	const control = objects.at(-1);
	const cls = control?.className.toLowerCase() ?? '';
	if (NOTHING_TO_DO.test(m))
		return done(line, [], `${method}: not needed, Playwright waits for each control`);
	if (cls === 'browser') {
		if (m === 'navigate' || m === 'openurl') {
			const url = literal(args[0]);
			return url ? navigate(line, url, ctx) : open(line, 'an address the import cannot translate');
		}
		if (/^(?:close|closealltabs)$/.test(m))
			return done(line, [], 'Closes the browser: Playwright closes it after the test');
		if (m === 'back') return done(line, ['await page.goBack();'], 'Go back in the browser');
		if (m === 'refresh') return done(line, ['await page.reload();'], 'Reload the page');
		return open(line, `Browser.${method} has no counterpart the import knows`);
	}
	if (cls === 'page' || cls === 'frame') {
		if (m === 'checkproperty' && literal(args[0])?.toLowerCase() === 'title' && args[1]) {
			const expected = value(args[1], ctx);
			if (expected)
				return done(
					line,
					[`await expect(page).toHaveTitle(${expected});`],
					'The page has the title'
				);
		}
		return open(line, `${control?.className}.${method} has no counterpart the import knows`);
	}
	if (!control) return open(line, 'no object');
	const shown = shownText(control);

	const isButton = /^(?:webbutton|sapuibutton|sapbutton)$/.test(cls);
	const isLink = cls === 'link' || cls === 'sapuilink';
	if ((isButton || isLink) && m === 'click') {
		if (!shown) return open(line, 'a button or link the import knows no text of');
		if (isButton) {
			ctx.fiori.add('button');
			return done(
				line,
				[`await button(page, ${str(shown.text)}).click();`],
				`Click the button "${shown.text}"`,
				shown.assumed
			);
		}
		return done(
			line,
			[`await page.getByRoleUI5('Link', { text: ${str(shown.text)} }).click();`],
			`Click the link "${shown.text}"`,
			shown.assumed
		);
	}
	if (cls === 'sapuitile' && m === 'click') {
		const header = control.properties.header || control.properties.title || shown?.text;
		if (!header) return open(line, 'a tile the import knows no header of');
		ctx.fiori.add('tile');
		return done(
			line,
			[`await tile(page, ${str(header)}).click();`],
			`Open the tile "${header}"`,
			control.properties.header || control.properties.title ? undefined : shown?.assumed
		);
	}
	if (/^(?:webedit|sapuiedit|sapuitextedit|sapedit|sapuitextarea)$/.test(cls) && m === 'set') {
		const placeholder = control.properties.placeholder;
		// A password field: by its type in the repository, or by what it is called.
		const names = [
			placeholder,
			control.properties.name,
			control.properties['html id'],
			control.logical
		];
		if (
			control.properties.type?.toLowerCase() === 'password' ||
			names.some((n) => n !== undefined && /pass(?:word|wort)|kennwort|\bpwd\b/i.test(n))
		)
			return openSecret(
				line,
				'a password field: use fillSecret(locator, process.env.<SETTING>!) with the password from a setting, never a value in the code'
			);
		const v = args[0] ? value(args[0], ctx) : undefined;
		if (!v) return open(line, 'a value the import cannot translate');
		if (placeholder)
			return done(
				line,
				[`await page.getByRoleUI5('Input', { placeholder: ${str(placeholder)} }).fill(${v});`],
				`Enter ${describeValue(args[0])} in the field "${placeholder}"`
			);
		return open(
			line,
			'an input field without a placeholder in the object repository: record this step once to get its UI5 locator (label, binding path)'
		);
	}
	if (m === 'setsecure')
		return openSecret(
			line,
			'an encrypted value (SetSecure): put it into a setting and use fillSecret(locator, process.env.<SETTING>!)'
		);
	return open(line, `${control.className}.${method}: record this step once to get its UI5 locator`);
}
