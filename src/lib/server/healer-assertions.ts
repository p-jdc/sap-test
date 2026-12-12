import ts from 'typescript';
import { toolInput, type ToolInput } from './healer-rules.js';

/*
 * The healer may repair how a test finds a control, never what it expects of it (its agent file,
 * "Never weaken a test"). This holds it to that in code: a change to a test file is refused when an
 * assertion of the file as it was before the healer would no longer be there, unchanged in what it
 * checks.
 *
 * An assertion is every `expect(...)` chain, also one inside `test.step`, `Promise.all` or a
 * `return`. What it checks: its matcher with its modifiers (`.not`, `expect.soft`, `expect.poll`)
 * and arguments, and every text or number its locator looks for (`{ text: 'Jack Smith' }`,
 * `getByText(...)`, `filter({ hasText })`), also where the locator was kept in a constant before
 * (`const row = page.getByRoleUI5(...)`, then `expect(row)`). Constants of the file count by their
 * value, spaces included: a literal, a property of an object constant (`INVOICE.street`, also
 * destructured) and a constant inside a template string. Where it stands counts as well (a `try`,
 * an `if`, a loop, a function around it, an exit before it), and a change may not add `test.skip`,
 * `test.fixme`, `test.fail` or `test.slow`. What only says which control it is may change: the control type of
 * `getByRoleUI5` and `getByRoleSID` and the identifying properties of their options, `nth()`, the
 * address of `locateSID` (and of `locateUI5` in a spec from before sap-plugin dropped it, so that
 * the healer can replace it), and the shape of the locator.
 */

/**
 * Properties of the options of `getByRoleUI5` and `getByRoleSID` that say which control it is, not
 * what the test expects of it. Elsewhere (`getByRole('button', { name })`) they are texts.
 */
const IDENTIFYING = new Set([
	'key',
	'id',
	'icon',
	'bindingPath',
	'name',
	'pos',
	'wnd',
	'sub',
	'type'
]);
/** Calls whose arguments only say which control: an address or a position. */
const LOCATING_CALLS = new Set(['locateSID', 'locateUI5', 'nth']);
/** Calls whose first argument is the control type. */
const TYPED_CALLS = new Set(['getByRoleUI5', 'getByRoleSID']);

/** Whitespace and trailing commas aside, as the formatter leaves them. Only for code: a literal's own text keeps its spaces. */
const normal = (text: string) => text.replaceAll(/\s+/g, '').replaceAll(/,([)\]}])/g, '$1');

const source = (code: string) =>
	ts.createSourceFile('test.spec.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const isLiteral = (node: ts.Node) =>
	ts.isStringLiteral(node) ||
	ts.isNoSubstitutionTemplateLiteral(node) ||
	ts.isNumericLiteral(node) ||
	ts.isRegularExpressionLiteral(node) ||
	node.kind === ts.SyntaxKind.TrueKeyword ||
	node.kind === ts.SyntaxKind.FalseKeyword ||
	(ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand));

/** The expression without `( )`, `as`, `satisfies` and `!`. */
function bare(node: ts.Expression): ts.Expression {
	let at = node;
	while (
		ts.isParenthesizedExpression(at) ||
		ts.isAsExpression(at) ||
		ts.isSatisfiesExpression(at) ||
		ts.isNonNullExpression(at)
	)
		at = at.expression;
	return at;
}

/** The identifier in a binding that declares the name, or the binding element it is in. */
function bindingOf(
	binding: ts.BindingName,
	name: string
): ts.Identifier | ts.BindingElement | undefined {
	if (ts.isIdentifier(binding)) return binding.text === name ? binding : undefined;
	for (const element of binding.elements) {
		if (ts.isOmittedExpression(element)) continue;
		if (ts.isIdentifier(element.name)) {
			if (element.name.text === name) return element;
		} else {
			const inner = bindingOf(element.name, name);
			if (inner) return inner;
		}
	}
	return undefined;
}

/** The property of an object literal by its name. */
function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
	for (const p of object.properties) {
		if (!ts.isPropertyAssignment(p)) continue;
		if ((ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name)
			return bare(p.initializer);
	}
	return undefined;
}

/** The object literal an expression stands for: written out, or a constant of one. */
function objectOf(node: ts.Expression): ts.ObjectLiteralExpression | undefined {
	const at = bare(node);
	if (ts.isObjectLiteralExpression(at)) return at;
	const init = initializerOf(at);
	return init && ts.isObjectLiteralExpression(init) ? init : undefined;
}

/**
 * What a declaration gives the name: its initializer, or for `const { street } = INVOICE` the
 * property of the object. `{}` when the name is declared here but its value cannot be told.
 */
function givenBy(
	declaration: ts.VariableDeclaration,
	hit: ts.Identifier | ts.BindingElement
): { init?: ts.Expression } {
	if (!declaration.initializer) return {};
	if (ts.isIdentifier(hit)) return { init: bare(declaration.initializer) };
	if (hit.parent !== declaration.name || !ts.isObjectBindingPattern(hit.parent)) return {};
	const key = hit.propertyName ?? hit.name;
	if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return {};
	const object = objectOf(declaration.initializer);
	const init = object ? property(object, key.text) : undefined;
	return init ? { init } : {};
}

/**
 * Whether a statement of a block declares the name, and what it gives it: a variable (`const`,
 * `let`, `var`, also destructured), or a function, class or import, which give no value.
 */
function declaresIn(statement: ts.Statement, name: string): { init?: ts.Expression } | undefined {
	if (ts.isVariableStatement(statement))
		for (const d of statement.declarationList.declarations) {
			const hit = bindingOf(d.name, name);
			if (hit) return givenBy(d, hit);
		}
	if (
		(ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
		statement.name?.text === name
	)
		return {};
	if (ts.isImportDeclaration(statement)) {
		const clause = statement.importClause;
		const bindings = clause?.namedBindings;
		const names = [
			clause?.name?.text,
			bindings && ts.isNamespaceImport(bindings) ? bindings.name.text : undefined,
			...(bindings && ts.isNamedImports(bindings) ? bindings.elements.map((e) => e.name.text) : [])
		];
		if (names.includes(name)) return {};
	}
	return undefined;
}

/** Whether a loop, a catch or a function binds the name itself, before any block around it. */
function bindsItself(at: ts.Node, name: string): boolean {
	if (ts.isFunctionLike(at)) return at.parameters.some((p) => bindingOf(p.name, name));
	if (ts.isForOfStatement(at) || ts.isForInStatement(at) || ts.isForStatement(at)) {
		const init = at.initializer;
		return (
			!!init &&
			ts.isVariableDeclarationList(init) &&
			init.declarations.some((d) => bindingOf(d.name, name))
		);
	}
	if (ts.isCatchClause(at))
		return !!at.variableDeclaration && !!bindingOf(at.variableDeclaration.name, name);
	return false;
}

/**
 * What a name stands for: the value of the nearest declaration around it, in its block or an
 * outer one, unless a parameter, a loop, a catch or an import binds it first.
 */
function declared(name: ts.Identifier): ts.Expression | undefined {
	for (let at: ts.Node = name.parent; ; at = at.parent) {
		if (bindsItself(at, name.text)) return undefined;
		if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isCaseClause(at) || ts.isDefaultClause(at))
			for (const statement of at.statements) {
				const found = declaresIn(statement, name.text);
				if (found) return found.init;
			}
		if (ts.isSourceFile(at)) return undefined;
	}
}

/** What a name or a property of an object constant stands for (`row`, `INVOICE.street`). */
function initializerOf(node: ts.Expression): ts.Expression | undefined {
	const at = bare(node);
	if (ts.isIdentifier(at)) return declared(at);
	if (ts.isPropertyAccessExpression(at)) {
		const object = objectOf(at.expression);
		return object ? property(object, at.name.text) : undefined;
	}
	return undefined;
}

/**
 * The value of an expression made of literals and constants of the file, as written (spaces in a
 * text count), or undefined: a literal, a constant, a property of an object constant, a template
 * string or an array of these.
 */
function valueOf(node: ts.Expression, seen = new Set<ts.Node>()): string | undefined {
	const at = bare(node);
	if (seen.has(at)) return undefined;
	seen.add(at);
	if (isLiteral(at)) return at.getText();
	if (ts.isTemplateExpression(at)) {
		let text = at.head.text;
		for (const span of at.templateSpans)
			text += `${valueOf(span.expression, seen) ?? `\${${normal(span.expression.getText())}}`}${span.literal.text}`;
		return `\`${text}\``;
	}
	if (ts.isArrayLiteralExpression(at)) {
		const items = at.elements.map((e) => valueOf(e, seen));
		return items.every((item) => item !== undefined) ? `[${items.join(',')}]` : undefined;
	}
	const init = initializerOf(at);
	return init ? valueOf(init, seen) : undefined;
}

/** The name of a call: `getByRoleUI5` in `page.getByRoleUI5(...)`. */
function calleeName(call: ts.CallExpression): string | undefined {
	const callee = call.expression;
	if (ts.isIdentifier(callee)) return callee.text;
	if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
	return undefined;
}

/** The name of a property assignment or shorthand: `text` in `{ text: X }` and `{ text }`. */
function propertyName(node: ts.ObjectLiteralElementLike): string | undefined {
	if (ts.isShorthandPropertyAssignment(node)) return node.name.text;
	if (
		ts.isPropertyAssignment(node) &&
		(ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))
	)
		return node.name.text;
	return undefined;
}

/**
 * The texts and numbers a locator looks for, each with where it stands (`text=…`, `getByText(…)`),
 * sorted: what the locator expects of the control, without what only says which control it is.
 * A constant it is built from (`expect(row)`, `row.getByRoleUI5(...)`) is followed to its
 * declaration.
 */
function lookedFor(subject: ts.Expression): string[] {
	const found: string[] = [];
	const followed = new Set<ts.Node>();
	/** A value where it stands, or the expression it is made of, looked into. */
	const value = (node: ts.Expression, where: string, options: boolean) => {
		const known = valueOf(node);
		if (known !== undefined) found.push(`${where}${known}`);
		else if (initializerOf(node)) visit(node, options);
		else if (ts.isIdentifier(bare(node)) || ts.isPropertyAccessExpression(bare(node)))
			found.push(`${where}${normal(node.getText())}`);
		else visit(node, options);
	};
	/** `options`: the object is the options of a SAP locator, whose identifying properties may change. */
	const visit = (node: ts.Node, options = false) => {
		if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
			const init = initializerOf(node);
			if (init && !followed.has(init)) {
				followed.add(init);
				visit(init, options);
			} else if (ts.isPropertyAccessExpression(node)) visit(node.expression);
			return;
		}
		if (ts.isObjectLiteralExpression(node)) {
			for (const element of node.properties) {
				const name = propertyName(element);
				if (options && name !== undefined && IDENTIFYING.has(name)) continue;
				if (ts.isShorthandPropertyAssignment(element)) value(element.name, `${name}=`, false);
				else if (ts.isPropertyAssignment(element))
					value(element.initializer, `${name ?? '?'}=`, false);
				else visit(element);
			}
			return;
		}
		if (ts.isCallExpression(node)) {
			visit(node.expression);
			const name = calleeName(node);
			node.arguments.forEach((arg, at) => {
				if (name !== undefined && LOCATING_CALLS.has(name)) return;
				const typed = name !== undefined && TYPED_CALLS.has(name);
				if (typed && at === 0) return;
				value(arg, `${name ?? '?'}:`, typed);
			});
			return;
		}
		if (ts.isTemplateExpression(node)) {
			found.push(valueOf(node) ?? normal(node.getText()));
			return;
		}
		if (isLiteral(node)) {
			found.push(node.getText());
			return;
		}
		node.forEachChild((child) => {
			visit(child);
		});
	};
	visit(subject);
	return found.toSorted();
}

/** The identifier a chain of calls and property accesses starts with: `expect` in `expect(a).b.c()`. */
function chainRoot(node: ts.Expression): ts.Expression {
	let at = node;
	while (ts.isCallExpression(at) || ts.isPropertyAccessExpression(at) || ts.isNonNullExpression(at))
		at = at.expression;
	return at;
}

/** Whether the node is the end of an `expect(...)` chain: `expect(a).not.toBe(b)` as a whole. */
function isAssertion(node: ts.Node): node is ts.CallExpression {
	if (!ts.isCallExpression(node)) return false;
	const root = chainRoot(node);
	if (!ts.isIdentifier(root) || root.text !== 'expect') return false;
	const parent = node.parent;
	const goesOn =
		(ts.isPropertyAccessExpression(parent) && parent.expression === node) ||
		(ts.isCallExpression(parent) && parent.expression === node) ||
		(ts.isNonNullExpression(parent) && parent.expression === node);
	return !goesOn;
}

/** The `expect(...)` call of an assertion, the innermost call of its chain. */
function expectCall(chain: ts.CallExpression): ts.CallExpression {
	let at: ts.Expression = chain;
	let deepest = chain;
	while (
		ts.isCallExpression(at) ||
		ts.isPropertyAccessExpression(at) ||
		ts.isNonNullExpression(at)
	) {
		if (ts.isCallExpression(at)) deepest = at;
		at = at.expression;
	}
	return deepest;
}

/**
 * The text of the assertion with its subject left out and the constants it names written as their
 * values: its matcher, modifiers and arguments.
 */
function checkText(chain: ts.CallExpression, subject: ts.Expression | undefined): string {
	const start = chain.getStart();
	const spans: { from: number; to: number; text: string }[] = [];
	/** What stands in the text for a value until the code around it is normalized. */
	const values: string[] = [];
	const replace = (node: ts.Node, text: string, raw = true) => {
		if (raw) values.push(text);
		spans.push({
			from: node.getStart(),
			to: node.getEnd(),
			text: raw ? `\uE000${values.length - 1}\uE000` : text
		});
	};
	const visit = (node: ts.Node): void => {
		if (node === subject) {
			replace(node, '□', false);
			return;
		}
		if (isLiteral(node)) {
			replace(node, node.getText());
			return;
		}
		if (
			ts.isIdentifier(node) ||
			ts.isPropertyAccessExpression(node) ||
			ts.isTemplateExpression(node)
		) {
			const known = valueOf(node);
			if (known !== undefined) replace(node, known);
			else if (ts.isPropertyAccessExpression(node)) visit(node.expression);
			else node.forEachChild(visit);
			return;
		}
		if (ts.isPropertyAssignment(node)) {
			visit(node.initializer);
			return;
		}
		if (ts.isShorthandPropertyAssignment(node)) {
			const known = valueOf(node.name);
			if (known === undefined) replace(node, node.name.text, false);
			else replace(node, `${node.name.text}:${known}`);
			return;
		}
		node.forEachChild(visit);
	};
	visit(chain);
	let text = chain.getText();
	for (const span of spans.toSorted((a, b) => b.from - a.from))
		text = text.slice(0, span.from - start) + span.text + text.slice(span.to - start);
	return normal(text).replaceAll(/\uE000(\d+)\uE000/g, (_, at: string) => values[Number(at)] ?? '');
}

/** Calls a test's code runs in that do not change whether its assertions run. */
const RUNS_ITS_BODY = new Set([
	'test',
	'step',
	'describe',
	'serial',
	'parallel',
	'beforeEach',
	'afterEach',
	'beforeAll',
	'afterAll'
]);

/** Whether a statement leaves its block, also from inside an `if` (not from a function in it). */
function leaves(statement: ts.Node): boolean {
	if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement)) return true;
	if (ts.isFunctionLike(statement)) return false;
	return !!statement.forEachChild((child) => (leaves(child) ? true : undefined));
}

/**
 * Where an assertion stands: each `try`, `if`, loop, `switch`, condition, function and earlier
 * exit around it. A repair that wraps an assertion in a `try`, puts it under an `if`, behind a
 * `return` or into a function nobody calls switches it off without changing its text.
 */
function contextOf(chain: ts.Node): string {
	const parts: string[] = [];
	let child: ts.Node = chain;
	for (let at: ts.Node = chain.parent; !ts.isSourceFile(at); child = at, at = at.parent) {
		if (ts.isTryStatement(at))
			parts.push(child === at.tryBlock ? 'try' : child === at.finallyBlock ? 'finally' : 'catch');
		else if (ts.isIfStatement(at) && child !== at.expression)
			parts.push(
				`if(${normal(at.expression.getText())})${child === at.thenStatement ? '' : 'else'}`
			);
		else if (ts.isConditionalExpression(at) && child !== at.condition)
			parts.push(`?(${normal(at.condition.getText())})${child === at.whenTrue ? '' : 'else'}`);
		else if (
			ts.isBinaryExpression(at) &&
			child === at.right &&
			[
				ts.SyntaxKind.AmpersandAmpersandToken,
				ts.SyntaxKind.BarBarToken,
				ts.SyntaxKind.QuestionQuestionToken
			].includes(at.operatorToken.kind)
		)
			parts.push(`${normal(at.left.getText())}${at.operatorToken.getText()}`);
		else if (ts.isIterationStatement(at, false)) parts.push('loop');
		else if (ts.isCaseClause(at)) parts.push(`case(${normal(at.expression.getText())})`);
		else if (ts.isFunctionLike(at)) {
			const call = at.parent;
			const name = ts.isCallExpression(call) ? calleeName(call) : undefined;
			if (name === undefined || !RUNS_ITS_BODY.has(name)) parts.push('function');
		}
		if (ts.isBlock(at) || ts.isCaseClause(at) || ts.isDefaultClause(at)) {
			const inner = child;
			const index = at.statements.findIndex((statement) => statement === inner);
			if (at.statements.slice(0, Math.max(index, 0)).some((statement) => leaves(statement)))
				parts.push('after an exit');
		}
	}
	return parts.join('/');
}

/** Ways to switch a test off or let it fail: `test.skip`, `test.fixme`, `test.fail`, `test.slow`. */
const SWITCHES = new Set(['skip', 'fixme', 'fail', 'slow']);

/** The calls of the file that switch a test off, as they read. */
function switchesOf(code: string): string[] {
	const found: string[] = [];
	const visit = (node: ts.Node) => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			SWITCHES.has(node.expression.name.text)
		) {
			const root = chainRoot(node.expression.expression);
			if (ts.isIdentifier(root) && root.text === 'test')
				found.push(normal(node.expression.getText()));
		}
		node.forEachChild(visit);
	};
	visit(source(code));
	return found;
}

/** The `test.skip`, `test.fixme`, `test.fail` and `test.slow` that `after` has more than `before`. */
export function addedSwitches(before: string, after: string): string[] {
	const left = switchesOf(before);
	const added: string[] = [];
	for (const call of switchesOf(after)) {
		const at = left.indexOf(call);
		if (at === -1) added.push(call);
		else left.splice(at, 1);
	}
	return added;
}

type Assertion = { key: string; text: string };

/** The assertions of a test file: what each checks (`key`) and how it reads (`text`). */
function assertionsOf(code: string): Assertion[] {
	const found: Assertion[] = [];
	const visit = (node: ts.Node) => {
		if (isAssertion(node)) {
			const subject = expectCall(node).arguments[0];
			const texts = subject ? lookedFor(subject) : [];
			found.push({
				key: `${contextOf(node)} ${checkText(node, subject)} ${texts.join(' ')}`,
				text: node.getText().replaceAll(/\s+/g, ' ')
			});
		}
		node.forEachChild(visit);
	};
	visit(source(code));
	return found;
}

/**
 * The assertions of `before` that `after` no longer holds, unchanged in what they check, as they
 * read in `before`. Each assertion of `after` stands for one of `before` at most.
 */
export function lostAssertions(before: string, after: string): string[] {
	const left = assertionsOf(after).map((a) => a.key);
	const lost: string[] = [];
	for (const assertion of assertionsOf(before)) {
		const at = left.indexOf(assertion.key);
		if (at === -1) lost.push(assertion.text);
		else left.splice(at, 1);
	}
	return lost;
}

const str = (input: ToolInput, key: string) =>
	typeof input[key] === 'string' ? input[key] : undefined;

/** Where a text is in another, without overlaps. */
function places(text: string, part: string): number[] {
	const found: number[] = [];
	for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length))
		found.push(at);
	return found;
}

/** The text with CRLF line ends. */
const crlf = (text: string) => text.replaceAll(/\r?\n/g, '\r\n');

/** Curly quotes as straight ones, one character for one, so places stay where they are. */
const straight = (text: string) =>
	text
		.replaceAll(/[\u2018\u2019\u201A\u201B]/g, "'")
		.replaceAll(/[\u201C\u201D\u201E\u201F]/g, '"');

/**
 * `old_string` replaced by `new_string` in the file, as Claude Code's Edit does, or why not. As it
 * does, an `old_string` written with LF finds the text in a file with CRLF, and one written with
 * straight quotes finds it written with curly ones.
 */
function edited(current: string, edit: ToolInput): { after: string } | { error: string } {
	const from = str(edit, 'old_string');
	const to = str(edit, 'new_string');
	if (from === undefined || to === undefined || from === '')
		return { error: 'an edit needs old_string and new_string' };
	const ways = [
		{ find: from, put: to, among: current },
		...(current.includes('\r\n') ? [{ find: crlf(from), put: crlf(to), among: current }] : []),
		{ find: straight(from), put: to, among: straight(current) }
	];
	for (const way of ways) {
		const found = places(way.among, way.find);
		if (found.length === 0) continue;
		if (found.length > 1 && edit.replace_all !== true)
			return { error: 'old_string is in the file more than once' };
		let after = current;
		for (const at of found.toReversed())
			after = after.slice(0, at) + way.put + after.slice(at + way.find.length);
		return { after };
	}
	return { error: 'old_string is not in the file, letter for letter' };
}

/** What the file holds after a Write, Edit or MultiEdit, or why that cannot be told. */
export function fileAfterChange(
	tool: string,
	input: ToolInput,
	current: string | null
): { after: string } | { error: string } {
	if (tool === 'Write') {
		const content = str(input, 'content');
		return content === undefined ? { error: 'Write needs content' } : { after: content };
	}
	if (current === null) return { error: 'the file does not exist; create it with Write' };
	if (tool === 'Edit') return edited(current, input);
	if (tool === 'MultiEdit') {
		if (!Array.isArray(input.edits)) return { error: 'MultiEdit needs edits' };
		let text = current;
		for (const edit of input.edits as unknown[]) {
			if (typeof edit !== 'object' || edit === null) return { error: 'an edit is not an object' };
			const result = edited(text, toolInput(edit));
			if ('error' in result) return result;
			text = result.after;
		}
		return { after: text };
	}
	return { error: `${tool} does not change files` };
}

/** Why a change to a test file is refused: it loses an assertion, switches the test off, or the app cannot tell. */
export type Refusal = {
	why: 'loses an assertion' | 'switches the test off' | 'cannot be checked';
	reason: string;
};

/**
 * Why the healer may not make this change to a test file, or undefined. `original` is the file
 * before the healer (before its first session, for a repair it goes on with), `current` what it
 * holds now.
 */
export function weakensTest(
	tool: string,
	input: ToolInput,
	original: string | null,
	current: string | null
): Refusal | undefined {
	if (original === null) return undefined;
	const result = fileAfterChange(tool, input, current);
	if ('error' in result)
		return {
			why: 'cannot be checked',
			reason: `The app checks that a change keeps every assertion, and cannot apply this one: ${result.error}. Read the file again and give its text exactly.`
		};
	const switches = addedSwitches(original, result.after);
	if (switches.length > 0)
		return {
			why: 'switches the test off',
			reason: `This change adds ${switches.join(', ')}: a test is not repaired by skipping it, marking it as failing or giving it more time. Repair the cause, or leave the test as it is and report it.`
		};
	const lost = lostAssertions(original, result.after);
	if (lost.length === 0) return undefined;
	const list = lost.map((text) => `- ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`);
	const one = lost.length === 1;
	return {
		why: 'loses an assertion',
		reason: [
			`This change would remove or change what ${one ? 'an assertion' : `${lost.length} assertions`} of the test check${one ? 's' : ''}:`,
			...list,
			'Keep the matcher, its expected values and the texts its locator looks for, also where the locator or the value is a constant. Repair only how the control is found (its type, key, id or position). If the application shows something else than the test expects, leave the test as it is and report it.'
		].join('\n')
	};
}
