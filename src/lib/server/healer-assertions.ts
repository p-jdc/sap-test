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
 * value: a literal, a property of an object constant (`INVOICE.street`) and a constant inside a
 * template string. What only says which control it is may change: the control type of
 * `getByRoleUI5` and `getByRoleSID` and the identifying properties of their options, `nth()`, the
 * address of `locateSID` and `locateUI5`, and the shape of the locator.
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

/** Whitespace and trailing commas aside, as the formatter leaves them. */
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

/**
 * The initializer of the `const` a name stands for: the nearest block around it that declares it,
 * unless a function's parameter of that name comes first.
 */
function declared(name: ts.Identifier): ts.Expression | undefined {
	for (let at: ts.Node = name.parent; ; at = at.parent) {
		if (
			ts.isFunctionLike(at) &&
			at.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name.text)
		)
			return undefined;
		if (ts.isBlock(at) || ts.isSourceFile(at))
			for (const statement of at.statements) {
				if (!ts.isVariableStatement(statement)) continue;
				if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
				for (const d of statement.declarationList.declarations)
					if (ts.isIdentifier(d.name) && d.name.text === name.text && d.initializer)
						return bare(d.initializer);
			}
		if (ts.isSourceFile(at)) return undefined;
	}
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

/** What a name or a property of an object constant stands for (`row`, `INVOICE.street`). */
function initializerOf(node: ts.Expression): ts.Expression | undefined {
	const at = bare(node);
	if (ts.isIdentifier(at)) return declared(at);
	if (ts.isPropertyAccessExpression(at)) {
		const owner = bare(at.expression);
		const object = ts.isObjectLiteralExpression(owner) ? owner : initializerOf(owner);
		return object && ts.isObjectLiteralExpression(object)
			? property(object, at.name.text)
			: undefined;
	}
	return undefined;
}

/**
 * The value of an expression made of literals and constants of the file, or undefined: a literal,
 * a constant, a property of an object constant, a template string or an array of these.
 */
function valueOf(node: ts.Expression, seen = new Set<ts.Node>()): string | undefined {
	const at = bare(node);
	if (seen.has(at)) return undefined;
	seen.add(at);
	if (isLiteral(at)) return normal(at.getText());
	if (ts.isTemplateExpression(at)) {
		let text = at.head.text;
		for (const span of at.templateSpans)
			text += `${valueOf(span.expression, seen) ?? `\${${normal(span.expression.getText())}}`}${span.literal.text}`;
		return `\`${normal(text)}\``;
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
			found.push(normal(node.getText()));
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
	const replace = (node: ts.Node, text: string) => {
		spans.push({ from: node.getStart(), to: node.getEnd(), text });
	};
	const visit = (node: ts.Node): void => {
		if (node === subject) {
			replace(node, '□');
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
			if (known !== undefined) replace(node, `${node.name.text}:${known}`);
			return;
		}
		node.forEachChild(visit);
	};
	visit(chain);
	let text = chain.getText();
	for (const span of spans.toSorted((a, b) => b.from - a.from))
		text = text.slice(0, span.from - start) + span.text + text.slice(span.to - start);
	return normal(text);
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
				key: `${checkText(node, subject)} ${texts.join(' ')}`,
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

/** `old_string` replaced by `new_string` in the file, as Claude Code's Edit does, or why not. */
function edited(current: string, edit: ToolInput): { after: string } | { error: string } {
	const from = str(edit, 'old_string');
	const to = str(edit, 'new_string');
	if (from === undefined || to === undefined || from === '')
		return { error: 'an edit needs old_string and new_string' };
	const count = current.split(from).length - 1;
	if (count === 0) return { error: 'old_string is not in the file, letter for letter' };
	if (edit.replace_all === true) return { after: current.replaceAll(from, () => to) };
	if (count > 1) return { error: 'old_string is in the file more than once' };
	return { after: current.replace(from, () => to) };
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

/** Why a change to a test file is refused: it loses an assertion, or the app cannot tell. */
export type Refusal = { why: 'loses an assertion' | 'cannot be checked'; reason: string };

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
