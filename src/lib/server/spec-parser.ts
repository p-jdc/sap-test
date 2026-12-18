import ts from 'typescript';
import { PROCESS_LINK_TEXT } from '#lib/shared/signavio.js';
import type {
	FlowStep,
	Issue,
	LocatorInfo,
	LocatorKind,
	ProcessLink,
	SpecFile,
	SpecTest,
	Surface
} from '#lib/shared/types.js';

/**
 * helper name → locator kind it wraps, built from sap-tests/helpers (e.g. `button` → ui5), and
 * for a business block of sap-tests/blocks the name it declares.
 */
export type HelperMap = Record<
	string,
	{ locator?: LocatorKind; isAction: boolean; block?: string }
>;

const LOCATOR_METHODS: Record<string, LocatorKind> = {
	getByRoleUI5: 'ui5',
	locateUI5Control: 'ui5',
	getByRoleSID: 'sid',
	locateSID: 'sid-path',
	getByRole: 'role',
	getByLabel: 'label',
	getByText: 'text',
	getByTestId: 'testid',
	getByPlaceholder: 'placeholder',
	getByTitle: 'text',
	getByAltText: 'text',
	locator: 'css'
};
/**
 * A record's own entry for a name from the parsed source. Plain lookups would also find what every object
 * inherits: `.toString()` in a spec would come back as Object.prototype.toString, a function the page then
 * cannot send to the browser.
 */
function own<T>(record: Record<string, T>, name: string): T | undefined {
	return Object.hasOwn(record, name) ? record[name] : undefined;
}

const ACTIONS = new Set([
	'click',
	'dblclick',
	'fill',
	'press',
	'type',
	'pressSequentially',
	'check',
	'uncheck',
	'selectOption',
	'hover',
	'focus',
	'blur',
	'clear',
	'setInputFiles',
	'tap',
	'dragTo'
]);
const NAVIGATION = new Set(['goto', 'setContent', 'reload', 'goBack', 'goForward']);
const WAITS = new Set([
	'waitForTimeout',
	'waitForURL',
	'waitForLoadState',
	'waitForSelector',
	'waitForResponse',
	'waitForUI5'
]);
/** The plugin's reads of UI5 model state; their first argument is the control to read from. */
const MODEL_READS = new Set(['ui5BoundData', 'ui5ModelProperty', 'ui5HasPendingChanges']);
/** What a request built with a generated OData client does, by the builder method that says so. */
const ODATA_OPERATIONS = ['batch', 'getAll', 'getByKey', 'create', 'update', 'delete'] as const;
/** Clicks on these labels change data, so the guide wants an assertion right after them (§5.2). */
const DATA_CHANGING =
	/\b(save|post|submit|confirm|approve|delete|sichern|speichern|buchen|löschen|genehmigen)\b/i;

const SAP_SURFACES = new Set<Surface>(['fiori', 'webgui']);

/**
 * A number as SAP writes a document, customer or material number: with leading zeros (at least
 * seven digits), or ten digits. Dates (eight digits), quantities and prices do not match.
 */
const SAP_NUMBER = /(?<![\d.,'])(?:0\d{6,}|[1-9]\d{9})(?![\d.,'])/;
/** The control type (or role) of a row of a list or table. */
const ROW_TYPE =
	/^(?:ColumnListItem|StandardListItem|ObjectListItem|CustomListItem|DisplayListItem|InputListItem|TreeItem|GridListItem|row)$/;
/** A word of a name that says the value is a document number (`salesOrder`, `VBELN`, `idocNumber`). */
const DOCUMENT_WORD =
	/^(?:vbeln|belnr|docnum|order|beleg\w*|auftrag\w*|delivery|liefer\w*|invoice|rechnung\w*|billing|faktura\w*|document|idoc|hu|handlingunit)$/;
/** A word of a name that says the value is an amount, not a number of a document (`orderQuantity`). */
const AMOUNT_WORD =
	/^(?:quantity|qty|amount|count|price|value|total|sum|weight|size|length|index|menge|betrag|preis|anzahl|wert|summe)$/;
/** Clicks that store what the test entered; a delete or an approval stores nothing to read back. */
const SAVING = /\b(save|post|submit|sichern|speichern|buchen)\b/i;
/** Steps after a save that look at what was stored: an API call, an address or a transaction. */
const REOPENS = new Set(['goto', 'runTransaction', 'SAPLogin']);

function surfaceFromPath(file: string): Surface | undefined {
	const top = file.split('/')[0];
	if (top === 'fiori' || top === 'webgui' || top === 'api') return top;
	if (top === '_demo') return 'demo';
	// The plugin's own tests mix UI5 and WebGUI stand-ins; they are no business flow of a surface.
	if (top === '_plugin') return 'other';
	return undefined;
}

/**
 * What the rule check needs to know about a step beyond its display fields, read from the syntax
 * tree instead of the code text. Kept out of FlowStep so it never reaches the client.
 */
type Facts = {
	/** A password given as a literal (or a literal constant) instead of an env value. */
	literalSecret: boolean;
	/** A password typed with fill, which writes it into the step titles (report, run data). */
	secretFill: boolean;
	nth: boolean;
	/** Calls `locateUI5`, which sap-plugin no longer has, itself or through a locator constant. */
	locateUI5: boolean;
	/** An SAP number written into the step (`SAP_NUMBER`): typed, opened or looked for. */
	literalNumber?: string;
	/** Picks a list row by its place (`.first()`, `.last()`, `rows[0]`) without a filter. */
	rowByPlace: boolean;
	/** Steps inside a control-flow statement, which the flow shows as one opaque node. */
	inner: FlowStep[];
};

type Ctx = {
	sf: ts.SourceFile;
	consts: Map<string, string>;
	/** Top-level `const NAMES = ['a', 'b']`, for tests generated in a loop over it. */
	arrays: Map<string, string[]>;
	helpers: HelperMap;
	seq: number;
	/** Keyed by step id. */
	facts: Map<string, Facts>;
	/** Constants that hold a `locateUI5` locator (`const nav = page.locateUI5('//A')`). */
	locateUI5Names: Set<string>;
	/**
	 * The recorder's name for the element of the last step that had one. The recorder writes it
	 * once for a run of steps on the same element; the steps after the first share it.
	 */
	lastShown?: { display: string; shown: string };
};

function lineOf(ctx: Ctx, pos: number) {
	return ctx.sf.getLineAndCharacterOfPosition(pos).line + 1;
}

/** Human-readable value of an argument: literals verbatim, constants resolved, env vars as `$NAME`. */
function argText(ctx: Ctx, node: ts.Expression): string {
	if (ts.isStringLiteralLike(node)) return node.text;
	if (ts.isNumericLiteral(node)) return node.text;
	if (ts.isNonNullExpression(node)) return argText(ctx, node.expression);
	if (ts.isIdentifier(node)) {
		return ctx.consts.get(node.text) ?? node.text;
	}
	if (
		ts.isPropertyAccessExpression(node) &&
		ts.isPropertyAccessExpression(node.expression) &&
		node.expression.getText(ctx.sf) === 'process.env'
	) {
		return '$' + node.name.text;
	}
	if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		return argText(ctx, node.left) + argText(ctx, node.right);
	}
	return node.getText(ctx.sf);
}

/**
 * A block's inputs as a person reads them: `{ salesOrder: order, mode: 'change' }` as
 * "salesOrder order, mode change", a shorthand `{ soldToParty }` as its name.
 */
function blockInputsText(ctx: Ctx, node: ts.Expression): string {
	if (!ts.isObjectLiteralExpression(node)) return argText(ctx, node);
	return node.properties
		.map((p) => {
			if (ts.isShorthandPropertyAssignment(p)) return p.name.text;
			if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)))
				return `${p.name.text} ${argText(ctx, p.initializer)}`;
			return p.getText(ctx.sf);
		})
		.join(', ');
}

/** True when the value is written into the spec: a literal, or a constant holding one. */
function isLiteral(ctx: Ctx, node: ts.Expression | undefined): boolean {
	if (!node) return false;
	if (
		ts.isNonNullExpression(node) ||
		ts.isParenthesizedExpression(node) ||
		ts.isAsExpression(node)
	) {
		return isLiteral(ctx, node.expression);
	}
	if (ts.isStringLiteralLike(node)) return node.text !== '';
	if (ts.isIdentifier(node)) return Boolean(ctx.consts.get(node.text));
	if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		return isLiteral(ctx, node.left) && isLiteral(ctx, node.right);
	}
	return false;
}

/**
 * The first SAP number (`SAP_NUMBER`) written into `node`: in a string or template, or in a
 * constant that holds one. A name of a property (`{ text: … }`) is no value.
 */
function literalNumber(ctx: Ctx, node: ts.Node): string | undefined {
	let text: string | undefined;
	if (ts.isStringLiteralLike(node)) text = node.text;
	else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))
		text = node.text;
	else if (ts.isIdentifier(node)) {
		const parent = node.parent;
		const label =
			(ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) &&
			parent.name === node;
		if (!label) text = ctx.consts.get(node.text);
	}
	const found = text === undefined ? undefined : SAP_NUMBER.exec(text)?.[0];
	return found ?? ts.forEachChild(node, (child) => literalNumber(ctx, child));
}

/**
 * Whether `node` stands for all rows of a list, none picked out: `getByRoleUI5('ColumnListItem')`
 * or `getByRole('row')` without a name, text or other property. A variable is not followed.
 */
function allRows(node: ts.Expression): boolean {
	if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
	const [role, properties] = node.arguments;
	return (
		['getByRoleUI5', 'getByRole'].includes(node.expression.name.text) &&
		role !== undefined &&
		ts.isStringLiteralLike(role) &&
		ROW_TYPE.test(role.text) &&
		properties === undefined
	);
}

/**
 * Whether a statement picks a list row by its place: `.first()` or `.last()` on all rows of a list
 * (`allRows`), or the first or last of a table's `rows`. The test's own document is then whichever
 * came first or last, not the one it created.
 */
function rowByPlace(ctx: Ctx, node: ts.Node): boolean {
	const visit = (child: ts.Node): boolean => {
		if (
			ts.isCallExpression(child) &&
			ts.isPropertyAccessExpression(child.expression) &&
			['first', 'last'].includes(child.expression.name.text) &&
			child.arguments.length === 0 &&
			allRows(child.expression.expression)
		)
			return true;
		// rows[0], rows.at(0), rows.at(-1)
		if (
			ts.isElementAccessExpression(child) &&
			ts.isPropertyAccessExpression(child.expression) &&
			child.expression.name.text === 'rows' &&
			child.argumentExpression.getText(ctx.sf) === '0'
		)
			return true;
		if (
			ts.isCallExpression(child) &&
			ts.isPropertyAccessExpression(child.expression) &&
			child.expression.name.text === 'at' &&
			ts.isPropertyAccessExpression(child.expression.expression) &&
			child.expression.expression.name.text === 'rows' &&
			['0', '-1'].includes(child.arguments[0]?.getText(ctx.sf) ?? '')
		)
			return true;
		return ts.forEachChild(child, visit) ?? false;
	};
	return visit(node);
}

/** The value an assertion looks at: the argument of `expect(…)`, `expect.soft(…)` or `expect.poll(…)`. */
function expectTarget(node: ts.Node): ts.Expression | undefined {
	if (ts.isCallExpression(node)) {
		const callee = node.expression;
		const expects =
			(ts.isIdentifier(callee) && callee.text === 'expect') ||
			(ts.isPropertyAccessExpression(callee) &&
				ts.isIdentifier(callee.expression) &&
				callee.expression.text === 'expect');
		if (expects) return node.arguments[0];
	}
	return ts.forEachChild(node, expectTarget);
}

/** The name a value is read by: `orderNumber`, `result.vbeln`, `numbers['delivery']`; none for a call or a sum. */
function nameOf(node: ts.Expression): string | undefined {
	if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node))
		return nameOf(node.expression);
	if (ts.isIdentifier(node)) return node.text;
	if (ts.isPropertyAccessExpression(node)) return node.name.text;
	if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
		return node.argumentExpression.text;
	return undefined;
}

/** Whether a name says it holds a document number, by its words (`salesOrder`, `VBELN`). */
function documentName(name: string): boolean {
	const words = name
		.split(/(?<=[a-z\d])(?=[A-Z])|[^A-Za-z\d]+/)
		.filter(Boolean)
		.map((word) => word.toLowerCase());
	return (
		words.some((word) => DOCUMENT_WORD.test(word)) && !words.some((word) => AMOUNT_WORD.test(word))
	);
}

/** `Number`, `parseInt`, `parseFloat`, `Number.parseInt` or `Number.parseFloat`. */
function convertsToNumber(callee: ts.Expression): boolean {
	if (ts.isIdentifier(callee)) return ['Number', 'parseInt', 'parseFloat'].includes(callee.text);
	return (
		ts.isPropertyAccessExpression(callee) &&
		ts.isIdentifier(callee.expression) &&
		callee.expression.text === 'Number' &&
		['parseInt', 'parseFloat'].includes(callee.name.text)
	);
}

/**
 * The calls in `body` that turn a document number into a number (`Number(orderNumber)`,
 * `parseInt(vbeln)`): SAP numbers are text, and the leading zeros are lost. Known by the name of
 * what is converted.
 */
function numbersAsNumbers(ctx: Ctx, body: ts.Node | undefined): number[] {
	const lines: number[] = [];
	const visit = (node: ts.Node) => {
		const [value] = ts.isCallExpression(node) ? node.arguments : [];
		if (
			ts.isCallExpression(node) &&
			convertsToNumber(node.expression) &&
			value &&
			documentName(nameOf(value) ?? '')
		)
			lines.push(lineOf(ctx, node.getStart(ctx.sf)));
		ts.forEachChild(node, visit);
	};
	if (body) visit(body);
	return lines;
}

/** Whether a statement calls `.nth()` anywhere in it. */
function callsNth(node: ts.Node): boolean {
	if (
		ts.isCallExpression(node) &&
		ts.isPropertyAccessExpression(node.expression) &&
		node.expression.name.text === 'nth'
	) {
		return true;
	}
	return ts.forEachChild(node, callsNth) ?? false;
}

/** Whether `node` calls `locateUI5` or reads one of `names`, the constants that hold such a locator. */
function usesLocateUI5(node: ts.Node, names: Set<string>): boolean {
	if (
		ts.isCallExpression(node) &&
		ts.isPropertyAccessExpression(node.expression) &&
		node.expression.name.text === 'locateUI5'
	) {
		return true;
	}
	if (ts.isIdentifier(node) && names.has(node.text)) {
		// `data.row` and `{ row: 1 }` only share the name with a constant `row`.
		const parent = node.parent;
		const label =
			(ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent)) &&
			parent.name === node;
		if (!label) return true;
	}
	return ts.forEachChild(node, (child) => usesLocateUI5(child, names)) ?? false;
}

/** `node` is absent for property-access segments such as `keyboard` in `page.keyboard.press()`. */
type Segment = { name: string; args: readonly ts.Expression[]; node?: ts.CallExpression };

/**
 * Flattens `page.getByRoleUI5('Button', {...}).click()` into
 * root=`page`, segments=[getByRoleUI5(...), click()].
 */
function flatten(expr: ts.Expression): { root: ts.Expression; segments: Segment[] } {
	const segments: Segment[] = [];
	let cur: ts.Expression = expr;
	for (;;) {
		if (ts.isNonNullExpression(cur) || ts.isParenthesizedExpression(cur)) {
			cur = cur.expression;
		} else if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
			segments.unshift({ name: cur.expression.name.text, args: cur.arguments, node: cur });
			cur = cur.expression.expression;
		} else if (ts.isPropertyAccessExpression(cur)) {
			// `page.keyboard.press` – keep the property as an argument-less segment
			segments.unshift({ name: cur.name.text, args: [] });
			cur = cur.expression;
		} else {
			break;
		}
	}
	return { root: cur, segments };
}

/** sap-plugin functions that build the selector string for `locator()`, as recorded inside iframes. */
const SELECTOR_BUILDERS: Record<string, LocatorKind> = {
	ui5ControlSelector: 'ui5',
	ui5ChartPointSelector: 'ui5',
	locateSIDSelector: 'sid-path'
};

function classifyCss(ctx: Ctx, arg: ts.Expression | undefined): LocatorKind {
	if (arg && ts.isCallExpression(arg) && ts.isIdentifier(arg.expression)) {
		const built = own(SELECTOR_BUILDERS, arg.expression.text);
		if (built) return built;
	}
	const text = arg ? argText(ctx, arg) : '';
	return /^(xpath=|\/\/|\.\.\/|\(\/\/)/.test(text) ? 'xpath' : 'css';
}

function describeLocator(
	ctx: Ctx,
	root: ts.Expression,
	segments: Segment[]
): LocatorInfo | undefined {
	let info: LocatorInfo | undefined;
	if (ts.isCallExpression(root) && ts.isIdentifier(root.expression)) {
		const name = root.expression.text;
		const helper = own(ctx.helpers, name);
		const args = root.arguments.slice(1).map((a) => JSON.stringify(argText(ctx, a)));
		info = {
			kind: helper?.locator ?? 'other',
			display: `${name}(${args.join(', ')})`,
			helper: name
		};
	}
	for (const seg of segments) {
		const kind = own(LOCATOR_METHODS, seg.name);
		if (kind && seg.node && (!info || seg.name !== 'locator')) {
			const k = seg.name === 'locator' ? classifyCss(ctx, seg.args[0]) : kind;
			info = {
				kind: k,
				display: seg.node
					.getText(ctx.sf)
					.replace(/^page\./, '')
					.replaceAll(/\s+/g, ' ')
			};
			// Strip trailing action from display: `getByLabel('X').fill('1')` → `getByLabel('X')`
			const idx = info.display.lastIndexOf(').');
			if (idx > -1 && ACTIONS.has(info.display.slice(idx + 2).split('(')[0] ?? '')) {
				info.display = info.display.slice(0, idx + 1);
			}
		} else if (info && (seg.name === 'filter' || (kind && seg.name === 'locator'))) {
			// chained .locator() on an existing locator: refine kind only if it is css/xpath.
			// .filter({ hasText }) narrows it down by what it shows (a toast: getByRole('alert')).
			info = {
				...info,
				display: info.display + `.${seg.name}(${seg.args.map((a) => a.getText(ctx.sf)).join(', ')})`
			};
		}
	}
	return info;
}

// The comment the recorder writes above a step whose selector does not name the control:
// `// the "Search" field`, `// the "Show Value Help" icon of the "Supplier" field`.
// The kind is what the recorder writes: a few words of a control type or an ARIA role
// ("object page header action button"), not a sentence that happens to start the same way.
const PART = String.raw`the "[^"]+"(?: [A-Za-z]+(?: [A-Za-z]+){0,4})?`;
const SHOWN_COMMENT = new RegExp(String.raw`^//\s*(${PART}(?: of ${PART})?)\s*$`);

/** The recorder's comment on the line right above the statement, if there is one. */
function shownAbove(ctx: Ctx, stmt: ts.Node): string | undefined {
	const comment = ts.getLeadingCommentRanges(ctx.sf.text, stmt.getFullStart())?.at(-1);
	if (!comment || comment.kind !== ts.SyntaxKind.SingleLineCommentTrivia) return undefined;
	if (lineOf(ctx, comment.pos) !== lineOf(ctx, stmt.getStart(ctx.sf)) - 1) return undefined;
	return SHOWN_COMMENT.exec(ctx.sf.text.slice(comment.pos, comment.end))?.[1];
}

/** The SAP number a step types, opens or looks for (`literalNumber`): in an assertion, in what it looks at. */
function lookedFor(ctx: Ctx, stmt: ts.Node, kind: FlowStep['kind']): string | undefined {
	if (['action', 'navigate', 'helper'].includes(kind)) return literalNumber(ctx, stmt);
	if (kind !== 'assert') return undefined;
	const target = expectTarget(stmt);
	return target && literalNumber(ctx, target);
}

function makeStep(
	ctx: Ctx,
	stmt: ts.Node,
	partial: Omit<FlowStep, 'id' | 'line' | 'endLine' | 'code' | 'issues'>,
	facts: { literalSecret?: boolean; secretFill?: boolean; inner?: FlowStep[] } = {}
): FlowStep {
	const id = `s${++ctx.seq}`;
	// A group or control-flow statement contains other steps, which are scanned on their own.
	const container = partial.kind === 'group' || facts.inner !== undefined;
	ctx.facts.set(id, {
		literalSecret: facts.literalSecret ?? false,
		secretFill: facts.secretFill ?? false,
		inner: facts.inner ?? [],
		nth: !container && callsNth(stmt),
		locateUI5: !container && usesLocateUI5(stmt, ctx.locateUI5Names),
		// Opening a row: an assertion on the first row (the order of a list) picks nothing.
		rowByPlace: !container && ['action', 'helper'].includes(partial.kind) && rowByPlace(ctx, stmt),
		// What a step types, opens or looks for; an assertion's expected value is no input, but what
		// it looks at is.
		...(container ? {} : { literalNumber: lookedFor(ctx, stmt, partial.kind) })
	});
	const display = partial.locator?.display;
	const above = partial.locator && shownAbove(ctx, stmt);
	const shown = above ?? (display === ctx.lastShown?.display ? ctx.lastShown?.shown : undefined);
	if (above && display) ctx.lastShown = { display, shown: above };
	return {
		id,
		line: lineOf(ctx, stmt.getStart(ctx.sf)),
		endLine: lineOf(ctx, stmt.getEnd()),
		code: stmt.getText(ctx.sf).replaceAll(/\s+/g, ' ').trim(),
		issues: [],
		...partial,
		...(shown && partial.locator ? { locator: { ...partial.locator, shown } } : {})
	};
}

/**
 * Recognises an assertion chain: `expect(x).…`, `expect.soft(x).…` and `expect.poll(fn).…`.
 * Returns what is asserted on and the matcher segments after it.
 */
function expectChain(
	root: ts.Expression,
	segments: Segment[]
): { target: ts.Expression | undefined; matchers: Segment[] } | undefined {
	if (ts.isCallExpression(root) && ts.isIdentifier(root.expression)) {
		return root.expression.text === 'expect'
			? { target: root.arguments[0], matchers: segments }
			: undefined;
	}
	const [first, ...rest] = segments;
	if (
		ts.isIdentifier(root) &&
		root.text === 'expect' &&
		first?.node &&
		(first.name === 'soft' || first.name === 'poll')
	) {
		return { target: first.args[0], matchers: rest };
	}
	return undefined;
}

/** What an expression points at: a locator if it is one, otherwise its source text. */
function subjectOf(ctx: Ctx, node: ts.Expression): LocatorInfo {
	const { root, segments } = flatten(node);
	return describeLocator(ctx, root, segments) ?? { kind: 'other', display: node.getText(ctx.sf) };
}

/** Turns one awaited expression into a flow step, or undefined if it is not test-relevant. */
function analyzeAwait(ctx: Ctx, stmt: ts.Node, expr: ts.Expression): FlowStep | undefined {
	const { root, segments } = flatten(expr);
	const last = segments.at(-1);

	// expect(locator).toBeVisible() / expect.soft(...) / expect.poll(...)
	const assertion = expectChain(root, segments);
	if (assertion) {
		const { target } = assertion;
		const locator = target ? subjectOf(ctx, target) : undefined;
		const matcher = assertion.matchers.findLast((s) => s.name !== 'not');
		const firstArg = matcher?.args[0];
		const negated = assertion.matchers.some((s) => s.name === 'not');
		return makeStep(ctx, stmt, {
			kind: 'assert',
			action: (negated ? 'not.' : '') + (matcher?.name ?? 'expect'),
			locator,
			value:
				firstArg && !ts.isObjectLiteralExpression(firstArg) ? argText(ctx, firstArg) : undefined
		});
	}

	// test.step groups are handled by the caller (collectSteps).

	// fillSecret(field, process.env.SAP_PASSWORD!) from sap-plugin: types a password unrecorded.
	if (
		segments.length === 0 &&
		ts.isCallExpression(root) &&
		ts.isIdentifier(root.expression) &&
		root.expression.text === 'fillSecret'
	) {
		const [field, value] = root.arguments;
		return makeStep(
			ctx,
			stmt,
			{
				kind: 'action',
				action: 'fillSecret',
				locator: field ? subjectOf(ctx, field) : undefined,
				value: value ? argText(ctx, value) : undefined
			},
			{ literalSecret: isLiteral(ctx, value) }
		);
	}

	// Bare helper call: runTransaction(page, 'VA03'), or a block: openSalesOrder({ page }, { … })
	if (segments.length === 0 && ts.isCallExpression(root) && ts.isIdentifier(root.expression)) {
		const name = root.expression.text;
		const helper = own(ctx.helpers, name);
		const [inputs] = root.arguments.slice(1);
		const args = helper?.block
			? inputs
				? [blockInputsText(ctx, inputs)]
				: []
			: root.arguments.slice(1).map((a) => argText(ctx, a));
		const helperLocator = helper?.locator;
		return makeStep(ctx, stmt, {
			kind: 'helper',
			action: name,
			...(helper?.block ? { block: helper.block } : {}),
			value: args.join(', ') || undefined,
			locator: helperLocator ? { kind: helperLocator, display: name, helper: name } : undefined
		});
	}

	if (!last) return undefined;
	const lastArgs = last.args.map((a) => argText(ctx, a));

	if (last.name === 'SAPLogin') {
		// SAPLogin(username, password, url)
		return makeStep(
			ctx,
			stmt,
			{ kind: 'login', action: 'SAPLogin', value: lastArgs[0] },
			{ literalSecret: isLiteral(ctx, last.args[1]) }
		);
	}
	if (NAVIGATION.has(last.name) && segments.length === 1) {
		const value = last.name === 'setContent' ? 'inline HTML' : lastArgs[0];
		return makeStep(ctx, stmt, { kind: 'navigate', action: last.name, value });
	}
	if (WAITS.has(last.name) && segments.length === 1) {
		return makeStep(ctx, stmt, { kind: 'wait', action: last.name, value: lastArgs[0] });
	}
	if (segments.length === 2 && segments[0]?.name === 'keyboard') {
		return makeStep(ctx, stmt, {
			kind: 'action',
			action: 'keyboard.' + last.name,
			value: lastArgs[0]
		});
	}
	if (ACTIONS.has(last.name)) {
		const locator = describeLocator(ctx, root, segments.slice(0, -1));
		const password =
			last.name === 'fill' &&
			(/pass|kennwort/i.test(locator?.display ?? '') ||
				/^\$\w*(PASS|KENNWORT)/i.test(lastArgs[0] ?? ''));
		const literalSecret = password && isLiteral(ctx, last.args[0]);
		return makeStep(
			ctx,
			stmt,
			{
				kind: 'action',
				action: last.name,
				locator,
				value: ['fill', 'press', 'type', 'pressSequentially', 'selectOption'].includes(last.name)
					? lastArgs[0]
					: undefined
			},
			{ literalSecret, secretFill: password && !literalSecret }
		);
	}
	if (MODEL_READS.has(last.name) && segments.length === 1) {
		const [control] = last.args;
		return makeStep(ctx, stmt, {
			kind: 'other',
			action: last.name,
			locator: control ? subjectOf(ctx, control) : undefined
		});
	}
	// products.requestBuilder().getAll().top(5).execute(sapApi) / gwsample.batch(…).execute(sapApi)
	if (last.name === 'execute') {
		const operation = ODATA_OPERATIONS.find((name) => segments.some((s) => s.name === name));
		if (operation || segments.some((s) => s.name === 'requestBuilder')) {
			return makeStep(ctx, stmt, {
				kind: 'other',
				action: `odata.${operation ?? 'request'}`,
				// The entity API the request goes to, as the spec names it: `products`.
				value: operation !== 'batch' && ts.isIdentifier(root) ? root.text : undefined
			});
		}
	}
	return makeStep(ctx, stmt, { kind: 'other', action: last.name });
}

function isControlFlow(stmt: ts.Statement): boolean {
	return (
		ts.isIfStatement(stmt) ||
		ts.isIterationStatement(stmt, false) ||
		ts.isTryStatement(stmt) ||
		ts.isSwitchStatement(stmt)
	);
}

/** The statements a control-flow statement runs, from all of its branches, in source order. */
function branchStatements(stmt: ts.Statement): ts.Statement[] {
	const found: ts.Statement[] = [];
	const visit = (n: ts.Node) => {
		if (ts.isFunctionLike(n)) return;
		if (ts.isBlock(n)) found.push(...n.statements);
		else if (ts.isStatement(n)) found.push(n);
		else ts.forEachChild(n, visit);
	};
	ts.forEachChild(stmt, visit);
	return found;
}

function collectSteps(ctx: Ctx, body: ts.ConciseBody | undefined, out: FlowStep[]) {
	if (!body || !ts.isBlock(body)) return;
	collectStatements(ctx, body.statements, out);
}

function collectStatements(ctx: Ctx, statements: readonly ts.Statement[], out: FlowStep[]) {
	for (const stmt of statements) {
		let expr: ts.Expression | undefined;
		if (ts.isExpressionStatement(stmt)) expr = stmt.expression;
		else if (ts.isVariableStatement(stmt)) {
			const declaration = stmt.declarationList.declarations[0];
			expr = declaration?.initializer;
			if (declaration && expr && ts.isIdentifier(declaration.name)) {
				// The same name declared again, in another block, holds what it is given there.
				if (usesLocateUI5(expr, ctx.locateUI5Names)) ctx.locateUI5Names.add(declaration.name.text);
				else ctx.locateUI5Names.delete(declaration.name.text);
			}
		} else if (isControlFlow(stmt)) {
			// Control flow inside a test is rare in recordings; show it as one opaque node. Its steps
			// are still collected, so the rule check sees what the node hides.
			const inner: FlowStep[] = [];
			collectStatements(ctx, branchStatements(stmt), inner);
			out.push(
				makeStep(
					ctx,
					stmt,
					{ kind: 'other', action: stmt.getText(ctx.sf).split(/[\s(]/)[0] ?? '' },
					{ inner }
				)
			);
			continue;
		}
		if (!expr) continue;
		const inner = ts.isAwaitExpression(expr) ? expr.expression : expr;
		if (!ts.isAwaitExpression(expr)) {
			// Not awaited: only value assertions such as `expect(await page.title()).toBe('x')` are steps.
			const chain = flatten(inner);
			if (!expectChain(chain.root, chain.segments)) continue;
		}
		// await test.step('title', async () => { ... })
		if (
			ts.isCallExpression(inner) &&
			ts.isPropertyAccessExpression(inner.expression) &&
			inner.expression.getText(ctx.sf) === 'test.step'
		) {
			const title = inner.arguments[0] ? argText(ctx, inner.arguments[0]) : 'step';
			out.push(makeStep(ctx, stmt, { kind: 'group', action: 'test.step', value: title }));
			const fn = inner.arguments[1];
			if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)))
				collectSteps(ctx, fn.body, out);
			continue;
		}
		const step = analyzeAwait(ctx, stmt, inner);
		if (step) out.push(step);
	}
}

function testCallKind(
	ctx: Ctx,
	call: ts.CallExpression
): 'test' | 'describe' | 'beforeEach' | undefined {
	const callee = call.expression.getText(ctx.sf);
	if (/^test(\.(only|skip|fixme|fail|slow))?$/.test(callee)) {
		// `test.skip(condition, 'reason')` and `test.skip(() => condition)` are not tests: a test has
		// a title first and a function last.
		const [title] = call.arguments;
		return title && call.arguments.length > 1 && !ts.isFunctionLike(title) && fnArg(call)
			? 'test'
			: undefined;
	}
	if (/^test\.describe(\.(only|skip|serial|parallel|fixme))*$/.test(callee)) return 'describe';
	if (callee === 'test.beforeEach') return 'beforeEach';
	return undefined;
}

function fnArg(call: ts.CallExpression) {
	const fn = call.arguments.at(-1);
	return fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) ? fn : undefined;
}

function detectSurface(file: string, steps: FlowStep[]): Surface {
	const byPath = surfaceFromPath(file);
	if (byPath) return byPath;
	if (steps.some((s) => s.locator?.kind === 'ui5')) return 'fiori';
	if (steps.some((s) => s.locator?.kind === 'sid' || s.locator?.kind === 'sid-path'))
		return 'webgui';
	if (steps.some((s) => s.action.startsWith('odata.'))) return 'api';
	return 'other';
}

/** Guide §5.2 / §9 rules, applied per test. */
function checkRules(ctx: Ctx, test: Pick<SpecTest, 'surface' | 'steps'>): Issue[] {
	const issues: Issue[] = [];
	const sap = SAP_SURFACES.has(test.surface);
	// An object, so TypeScript does not narrow it to `false` across the closure below.
	const seen = { assert: false };

	/**
	 * `shown` is the flow node that carries the findings: the step itself, or the control-flow node
	 * it sits in. `after` is the step that follows the enclosing node, for the last step of a branch.
	 */
	const check = (steps: FlowStep[], shown?: FlowStep, after?: FlowStep) => {
		steps.forEach((step, i) => {
			const node = shown ?? step;
			const next = steps[i + 1] ?? after;
			const facts = ctx.facts.get(step.id);
			const add = (
				rule: string,
				severity: Issue['severity'],
				message: string,
				selector?: string
			) => {
				const issue: Issue = { rule, severity, message, line: step.line };
				if (selector) issue.selector = selector;
				node.issues.push(issue);
				issues.push(issue);
			};
			const kind = step.locator?.kind;
			if (step.kind === 'assert') seen.assert = true;
			if (step.action === 'waitForTimeout') {
				add('no-fixed-wait', 'error', 'Fixed wait. Wait for a control or status message instead.');
			}
			if (facts?.locateUI5) {
				add(
					'no-locate-ui5',
					'error',
					'locateUI5 is no longer part of the SAP plugin. Use getByRoleUI5 or locateUI5Control.'
				);
			}
			if (sap && (kind === 'css' || kind === 'xpath')) {
				add(
					'no-css-xpath',
					'error',
					`${kind.toUpperCase()} selector on an SAP screen. Use getByRoleUI5 / getByRoleSID / locateSID.`,
					kind
				);
			}
			if (facts?.nth) {
				add('avoid-nth', 'info', '.nth() only when no property identifies the control uniquely.');
			}
			if (sap && facts?.literalNumber) {
				add(
					'literal-number',
					'warning',
					'SAP number written into the test (document, customer or material). Use the number the test created or read, or testData() for master data.'
				);
			}
			if (sap && facts?.rowByPlace) {
				add(
					'latest-row',
					'warning',
					"Picks a list row by its place (first or last). Find the test's own document by the reference it created (newReference) or its number."
				);
			}
			if (
				sap &&
				step.kind === 'action' &&
				(kind === 'role' || kind === 'label' || kind === 'text')
			) {
				add(
					'prefer-sap-locator',
					'info',
					'Standard locator on an SAP screen. Prefer the SAP locator or a helper.'
				);
			}
			if (facts?.literalSecret) {
				add('no-literal-secret', 'error', 'Password typed as a literal. Read it from .env.');
			}
			if (facts?.secretFill) {
				add(
					'no-secret-fill',
					'warning',
					'fill writes the password into the report and the step list. Use fillSecret from sap-plugin.'
				);
			}
			if (
				step.kind === 'action' &&
				step.action === 'click' &&
				DATA_CHANGING.test(step.locator?.display ?? '') &&
				next?.kind !== 'assert'
			) {
				add(
					'assert-after-change',
					'warning',
					'Data-changing step without an assertion right after it.'
				);
			}
			if (facts?.inner.length) check(facts.inner, node, next);
		});
	};

	const actionable = test.steps.filter((s) => !s.hook);
	check(actionable);
	if (sap) readBack(ctx, actionable, issues);
	const last = actionable.at(-1);
	if (last && !seen.assert) {
		const issue: Issue = {
			rule: 'has-assertion',
			severity: 'warning',
			message: 'Test has no assertion.',
			line: last.line
		};
		last.issues.push(issue);
		issues.push(issue);
	}
	return issues;
}

/** A click that saves, posts or submits (SAVING). */
const saves = (step: FlowStep) =>
	step.kind === 'action' && step.action === 'click' && SAVING.test(step.locator?.display ?? '');

/**
 * On an SAP screen, a test that saves must look at what was stored: through the API, or by opening
 * the document again with the number it read. A message or a screen after the save says only that
 * SAP took it. One finding per test, at its last save that nothing reads back. Steps inside a
 * control-flow statement count in their place.
 */
function readBack(ctx: Ctx, steps: FlowStep[], issues: Issue[]) {
	const flat: { step: FlowStep; shown: FlowStep }[] = [];
	const visit = (list: FlowStep[], shown?: FlowStep) => {
		for (const step of list) {
			flat.push({ step, shown: shown ?? step });
			const inner = ctx.facts.get(step.id)?.inner;
			if (inner?.length) visit(inner, shown ?? step);
		}
	};
	visit(steps);
	// A public page opened by its address (a UI5 demo) has nothing stored to read back; a test of
	// an SAP system takes the system's address from the settings.
	if (flat.some(({ step }) => step.kind === 'navigate' && /^https?:\/\//i.test(step.value ?? '')))
		return;
	const last = flat.findLastIndex(({ step }) => saves(step));
	if (last === -1) return;
	const read = flat.slice(last + 1).some(
		({ step }) =>
			step.action.startsWith('odata.') ||
			// A helper that reads through the API fixture (findSalesOrderByReference(…, sapApi, …)).
			/\bsapApi\b/.test(step.code) ||
			step.kind === 'navigate' ||
			REOPENS.has(step.action)
	);
	if (read) return;
	const { step, shown } = flat[last] ?? {};
	if (!step || !shown) return;
	const issue: Issue = {
		rule: 'read-back',
		severity: 'warning',
		message:
			'Saves without reading back what was stored. Check it through the API, or open the document again with the number the test read.',
		line: step.line
	};
	shown.issues.push(issue);
	issues.push(issue);
}

function collectConsts(sf: ts.SourceFile): Map<string, string> {
	const consts = new Map<string, string>();
	for (const stmt of sf.statements) {
		if (!ts.isVariableStatement(stmt)) continue;
		for (const d of stmt.declarationList.declarations) {
			if (
				ts.isIdentifier(d.name) &&
				d.initializer &&
				(ts.isStringLiteralLike(d.initializer) || ts.isNumericLiteral(d.initializer))
			) {
				consts.set(d.name.text, d.initializer.text);
			}
		}
	}
	return consts;
}

function unwrap(node: ts.Expression): ts.Expression {
	return ts.isAsExpression(node) ||
		ts.isParenthesizedExpression(node) ||
		ts.isNonNullExpression(node) ||
		ts.isSatisfiesExpression(node)
		? unwrap(node.expression)
		: node;
}

/** The values of `['a', 'b']`, or undefined when an element is not a plain literal. */
function literalElements(node: ts.Expression): string[] | undefined {
	const array = unwrap(node);
	if (!ts.isArrayLiteralExpression(array)) return undefined;
	const values: string[] = [];
	for (const el of array.elements) {
		if (!ts.isStringLiteralLike(el) && !ts.isNumericLiteral(el)) return undefined;
		values.push(el.text);
	}
	return values;
}

function collectArrays(sf: ts.SourceFile): Map<string, string[]> {
	const arrays = new Map<string, string[]>();
	for (const stmt of sf.statements) {
		if (!ts.isVariableStatement(stmt)) continue;
		for (const d of stmt.declarationList.declarations) {
			const values = d.initializer && literalElements(d.initializer);
			if (ts.isIdentifier(d.name) && values) arrays.set(d.name.text, values);
		}
	}
	return arrays;
}

/**
 * A test or describe title. Constants and resolved loop variables are filled in; anything else
 * stays as `${source}` and makes the title dynamic (only known when the test runs).
 */
function titleText(ctx: Ctx, node: ts.Expression): { text: string; dynamic: boolean } {
	const inner = unwrap(node);
	if (ts.isStringLiteralLike(inner) || ts.isNumericLiteral(inner)) {
		return { text: inner.text, dynamic: false };
	}
	if (ts.isIdentifier(inner)) {
		const value = ctx.consts.get(inner.text);
		if (value !== undefined) return { text: value, dynamic: false };
	}
	if (ts.isTemplateExpression(inner)) {
		let text = inner.head.text;
		let dynamic = false;
		for (const span of inner.templateSpans) {
			const part = titleText(ctx, span.expression);
			text += part.text + span.literal.text;
			dynamic ||= part.dynamic;
		}
		return { text, dynamic };
	}
	if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		const left = titleText(ctx, inner.left);
		const right = titleText(ctx, inner.right);
		return { text: left.text + right.text, dynamic: left.dynamic || right.dynamic };
	}
	return { text: '${' + inner.getText(ctx.sf) + '}', dynamic: true };
}

/** A loop that may declare tests: its body, and the loop variable with its values when known. */
type Loop = { body: readonly ts.Statement[]; name?: string; values?: string[] };

function bodyStatements(body: ts.Node): readonly ts.Statement[] {
	if (ts.isBlock(body)) return body.statements;
	if (ts.isStatement(body)) return [body];
	// `(n) => test(...)`: only `.expression` of this statement is read, so it needs no position.
	return ts.isExpression(body) ? [ts.factory.createExpressionStatement(body)] : [];
}

function loopOf(ctx: Ctx, stmt: ts.Statement): Loop | undefined {
	const valuesOf = (list: ts.Expression) => {
		const node = unwrap(list);
		return ts.isIdentifier(node) ? ctx.arrays.get(node.text) : literalElements(node);
	};
	if (ts.isForOfStatement(stmt)) {
		const declared =
			ts.isVariableDeclarationList(stmt.initializer) && stmt.initializer.declarations[0]?.name;
		const name = declared && ts.isIdentifier(declared) ? declared.text : undefined;
		return { body: bodyStatements(stmt.statement), name, values: valuesOf(stmt.expression) };
	}
	if (ts.isIterationStatement(stmt, false)) return { body: bodyStatements(stmt.statement) };
	// ['a', 'b'].forEach((n) => { test(...) })
	if (
		ts.isExpressionStatement(stmt) &&
		ts.isCallExpression(stmt.expression) &&
		ts.isPropertyAccessExpression(stmt.expression.expression) &&
		stmt.expression.expression.name.text === 'forEach'
	) {
		const fn = stmt.expression.arguments[0];
		if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return undefined;
		const param = fn.parameters[0]?.name;
		return {
			body: bodyStatements(fn.body),
			name: param && ts.isIdentifier(param) ? param.text : undefined,
			values: valuesOf(stmt.expression.expression.expression)
		};
	}
	return undefined;
}

/** The annotation type that links a test to a process imported from Signavio. */
const PROCESS_LINK = 'signavio';

/** A property of an object literal by name: `name: value`, or `name` alone for a variable of that name. */
function propertyOf(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
	for (const property of object.properties) {
		if (ts.isShorthandPropertyAssignment(property) && property.name.text === name)
			return property.name;
		if (
			ts.isPropertyAssignment(property) &&
			(ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) &&
			property.name.text === name
		)
			return unwrap(property.initializer);
	}
	return undefined;
}

/** The details object of a `test` or `describe` call: `test('title', { annotation: … }, fn)`. */
function detailsOf(call: ts.CallExpression): ts.ObjectLiteralExpression | undefined {
	for (const argument of call.arguments.slice(1)) {
		const inner = unwrap(argument);
		if (ts.isObjectLiteralExpression(inner)) return inner;
	}
	return undefined;
}

/**
 * The process links a `test` or `describe` call carries in its annotations. A link the parser
 * cannot read (computed when the test runs, or not `<model ID>#<step ID>`) is reported, so that
 * a test does not silently count for nothing. The findings go to the file with the line of the
 * annotation: the pages print the messages of a file's findings, those of a test only on its steps.
 */
function processLinks(
	ctx: Ctx,
	call: ts.CallExpression
): { links: ProcessLink[]; issues: Issue[] } {
	const links: ProcessLink[] = [];
	const issues: Issue[] = [];
	const details = detailsOf(call);
	const annotation = details && propertyOf(details, 'annotation');
	if (!annotation) return { links, issues };
	const entries = ts.isArrayLiteralExpression(annotation) ? annotation.elements : [annotation];
	for (const entry of entries) {
		const inner = unwrap(entry);
		if (!ts.isObjectLiteralExpression(inner)) continue;
		const type = propertyOf(inner, 'type');
		if (!type || titleText(ctx, type).text !== PROCESS_LINK) continue;
		const description = propertyOf(inner, 'description');
		const text = description ? titleText(ctx, description) : undefined;
		const match = text && !text.dynamic ? PROCESS_LINK_TEXT.exec(text.text.trim()) : null;
		if (match?.[1]) {
			const link: ProcessLink = { model: match[1] };
			if (match[2]) link.step = match[2];
			links.push(link);
		} else {
			issues.push({
				rule: 'process-link',
				severity: 'warning',
				message:
					'This link to a Signavio process cannot be read. Write the description as text in the file: the model ID, "#" and the BPMN ID of the step, as the Processes from Signavio page copies it.',
				line: lineOf(ctx, inner.getStart(ctx.sf))
			});
		}
	}
	return { links, issues };
}

/** Playwright's tags in a title: every word that starts with "@". */
const TITLE_TAG = /@\S+/g;

/** Says why a test's tags, or details that may hold them, are not read from the file. */
const TAG_UNREAD =
	'The tags of this test cannot be read. Write them as text in the call ({ tag: "@destructive" }): the Test Lab app reads tags from the file to know which tests a run on a protected system leaves out.';

/**
 * The tags of a `test` or `describe` call: those in its title and those of its `tag` detail
 * (`{ tag: '@destructive' }` or a list). Tags the parser cannot read are reported: one computed
 * when the test runs, details held in a variable or spread in. The app reads @destructive from the
 * file to name the tests a run on a protected landscape leaves out (destructive.ts), while
 * Playwright leaves them out anyway.
 */
function tagsOf(
	ctx: Ctx,
	call: ts.CallExpression,
	title: string
): { tags: string[]; issues: Issue[] } {
	const tags: string[] = [...(title.match(TITLE_TAG) ?? [])];
	const issues: Issue[] = [];
	const unread = (node: ts.Node) =>
		issues.push({
			rule: 'tag',
			severity: 'warning',
			message: TAG_UNREAD,
			line: lineOf(ctx, node.getStart(ctx.sf))
		});
	// `test('title', details, body)` with the details in a variable or call; the body comes last.
	const elsewhere = call.arguments
		.slice(1, -1)
		.find((argument) => !ts.isObjectLiteralExpression(unwrap(argument)));
	if (elsewhere) unread(elsewhere);
	const details = detailsOf(call);
	if (!details) return { tags, issues };
	const tag = propertyOf(details, 'tag');
	const spread = details.properties.find((property) => ts.isSpreadAssignment(property));
	if (spread && !tag) unread(spread);
	if (!tag) return { tags, issues };
	const entries = ts.isArrayLiteralExpression(tag) ? tag.elements : [tag];
	for (const entry of entries) {
		const text = ts.isSpreadElement(entry) ? undefined : titleText(ctx, entry);
		if (text && !text.dynamic && text.text.startsWith('@')) tags.push(text.text);
		else unread(entry);
	}
	return { tags, issues };
}

export function parseSpec(file: string, source: string, helpers: HelperMap = {}): SpecFile {
	const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const ctx: Ctx = {
		sf,
		consts: collectConsts(sf),
		arrays: collectArrays(sf),
		helpers,
		seq: 0,
		facts: new Map(),
		locateUI5Names: new Set()
	};
	const tests: SpecTest[] = [];
	const fileIssues: Issue[] = [];

	/**
	 * `dynamic`: an enclosing describe title is only known at run time. `covers`: the process links
	 * of the enclosing describe blocks, which every test in them carries; `tags` their tags.
	 */
	const walk = (
		statements: readonly ts.Statement[],
		titles: string[],
		hooks: FlowStep[],
		dynamic: boolean,
		covers: ProcessLink[],
		tags: string[]
	) => {
		const scopeHooks = [...hooks];
		// beforeEach applies to the whole scope regardless of position, so collect hooks first.
		for (const stmt of statements) {
			if (!ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) continue;
			if (testCallKind(ctx, stmt.expression) === 'beforeEach') {
				const steps: FlowStep[] = [];
				ctx.locateUI5Names.clear();
				collectSteps(ctx, fnArg(stmt.expression)?.body, steps);
				// Copies on purpose: every test gets its own step objects (checkRules mutates issues).
				// oxlint-disable-next-line oxc/no-map-spread
				scopeHooks.push(...steps.map((s) => ({ ...s, hook: true })));
			}
		}
		for (const stmt of statements) {
			// Tests generated in a loop: one set per value when the values are literals in this file,
			// otherwise one entry with a dynamic title.
			const loop = loopOf(ctx, stmt);
			if (loop) {
				const { name, values } = loop;
				if (name && values) {
					const outer = ctx.consts.get(name);
					for (const value of values) {
						ctx.consts.set(name, value);
						walk(loop.body, titles, scopeHooks, dynamic, covers, tags);
					}
					if (outer === undefined) ctx.consts.delete(name);
					else ctx.consts.set(name, outer);
				} else {
					// The loop variable hides a constant of the same name.
					const outer = name === undefined ? undefined : ctx.consts.get(name);
					if (name !== undefined) ctx.consts.delete(name);
					walk(loop.body, titles, scopeHooks, dynamic, covers, tags);
					if (name !== undefined && outer !== undefined) ctx.consts.set(name, outer);
				}
				continue;
			}
			if (!ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) continue;
			const call = stmt.expression;
			const kind = testCallKind(ctx, call);
			const first = call.arguments[0];
			if (kind === 'describe') {
				const title =
					first && !ts.isFunctionLike(first) && !ts.isObjectLiteralExpression(first)
						? titleText(ctx, first)
						: { text: '', dynamic: false };
				const fn = fnArg(call);
				if (fn && ts.isBlock(fn.body)) {
					const carried = processLinks(ctx, call);
					const tagged = tagsOf(ctx, call, title.text);
					fileIssues.push(...carried.issues, ...tagged.issues);
					walk(
						fn.body.statements,
						title.text ? [...titles, title.text] : titles,
						scopeHooks,
						dynamic || title.dynamic,
						[...covers, ...carried.links],
						[...tags, ...tagged.tags]
					);
				}
			} else if (kind === 'test' && first) {
				const title = titleText(ctx, first);
				// oxlint-disable-next-line oxc/no-map-spread -- per-test copies, see scopeHooks above
				const steps: FlowStep[] = scopeHooks.map((h) => ({ ...h, issues: [] }));
				// A constant belongs to the test that declares it.
				ctx.locateUI5Names.clear();
				collectSteps(ctx, fnArg(call)?.body, steps);
				const titlePath = [...titles, title.text];
				const surface = detectSurface(file, steps);
				const test: SpecTest = {
					key: `${file}::${titlePath.join(' › ')}`,
					file,
					title: title.text,
					titlePath,
					line: lineOf(ctx, call.getStart(sf)),
					surface,
					steps,
					issues: []
				};
				if (dynamic || title.dynamic) test.dynamic = true;
				const carried = processLinks(ctx, call);
				const links = [...covers, ...carried.links];
				if (links.length > 0) test.covers = links;
				const tagged = tagsOf(ctx, call, title.text);
				const allTags = [...new Set([...tags, ...tagged.tags])];
				if (allTags.length > 0) test.tags = allTags;
				test.issues = checkRules(ctx, test);
				for (const line of numbersAsNumbers(ctx, fnArg(call)?.body)) {
					const issue: Issue = {
						rule: 'number-as-number',
						severity: 'warning',
						message:
							'Document number turned into a number, which drops its leading zeros. SAP numbers are text: keep them as strings.',
						line
					};
					steps.find((step) => step.line <= line && line <= step.endLine)?.issues.push(issue);
					test.issues.push(issue);
				}
				fileIssues.push(...carried.issues, ...tagged.issues);
				tests.push(test);
			}
		}
	};
	walk(sf.statements, [], [], false, [], []);

	// The name must be on the marker's own line: an empty name is not filled by the next line.
	const marker = /KI-generiert,\s*geprüft von:[ \t]*(.*)/.exec(source);
	const reviewer = marker?.[1]?.trim() ?? '';
	if (marker && (!reviewer || /<name>/i.test(reviewer))) {
		const line = source.slice(0, marker.index).split('\n').length;
		fileIssues.push({
			rule: 'ai-review',
			severity: 'warning',
			message:
				'AI-generated test without a named reviewer. Whoever reviewed it puts their name in the comment at the top of the file.',
			line
		});
	}
	// A test translated from UFT (the Move from UFT page) carries its own marker for the same review.
	const uft = /Aus UFT übersetzt,\s*geprüft von:[ \t]*(.*)/.exec(source);
	const uftReviewer = uft?.[1]?.trim() ?? '';
	if (uft && (!uftReviewer || /<name>/i.test(uftReviewer))) {
		fileIssues.push({
			rule: 'uft-review',
			severity: 'warning',
			message:
				'Test translated from UFT without a named reviewer. Whoever checked the translation puts their name in the comment at the top of the file.',
			line: source.slice(0, uft.index).split('\n').length
		});
	}
	const surface = surfaceFromPath(file) ?? tests[0]?.surface ?? 'other';
	// A describe block in a loop is read once per value, and one line can carry two unreadable
	// links: each rule is reported once per line.
	const issues = [...new Map(fileIssues.map((i) => [`${i.rule}:${i.line}`, i])).values()];
	return { file, surface, tests, issues };
}

/** The locators a block of a channel stands for, so a test made of blocks keeps its surface. */
const CHANNEL_LOCATOR: Record<string, LocatorKind> = { fiori: 'ui5', webgui: 'sid' };

/**
 * The name and channel a block declares: `block({ name: 'Create sales order in Fiori', channel:
 * 'fiori', … }, …)`.
 */
function blockDeclaration(node: ts.Node): { name: string; channel?: string } | undefined {
	if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return undefined;
	const [info] = node.arguments;
	if (node.expression.text !== 'block' || !info || !ts.isObjectLiteralExpression(info))
		return undefined;
	const text = (key: string) => {
		const found = info.properties.find(
			(p): p is ts.PropertyAssignment =>
				ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === key
		);
		return found && ts.isStringLiteralLike(found.initializer) ? found.initializer.text : undefined;
	};
	const name = text('name');
	if (name === undefined) return undefined;
	const channel = text('channel');
	return channel === undefined ? { name } : { name, channel };
}

/**
 * Reads the files of sap-tests/helpers and sap-tests/blocks and records, per exported function,
 * which locator it wraps, and per block the name it declares.
 */
export function parseHelpers(files: { file: string; source: string }[]): HelperMap {
	const map: HelperMap = {};
	for (const { file, source } of files) {
		const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
		const record = (name: string, body: ts.Node) => {
			let locator: LocatorKind | undefined;
			let isAction = false;
			const visit = (n: ts.Node) => {
				if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
					const m = n.expression.name.text;
					const kind = own(LOCATOR_METHODS, m);
					if (!locator && kind) locator = kind;
					if (ACTIONS.has(m)) isAction = true;
				}
				ts.forEachChild(n, visit);
			};
			visit(body);
			const block = blockDeclaration(body);
			// A block stands for the screens of its channel, not for the first locator in its body
			// (a Fiori block may look for a text, an OData block for none).
			if (block)
				locator = block.channel === undefined ? undefined : own(CHANNEL_LOCATOR, block.channel);
			// oxlint-disable-next-line secure-coding/detect-object-injection -- the key is a function or variable name from the helpers in this repository
			map[name] = { locator, isAction, ...(block ? { block: block.name } : {}) };
		};
		for (const stmt of sf.statements) {
			if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body)
				record(stmt.name.text, stmt.body);
			if (ts.isVariableStatement(stmt)) {
				for (const d of stmt.declarationList.declarations) {
					if (ts.isIdentifier(d.name) && d.initializer) record(d.name.text, d.initializer);
				}
			}
		}
	}
	return map;
}
