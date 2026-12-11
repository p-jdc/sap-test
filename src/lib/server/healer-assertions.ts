import ts from 'typescript';
import { expectStatements } from './generator-bench.js';
import { toolInput, type ToolInput } from './healer-rules.js';

/*
 * The healer may repair how a test finds a control, never what it expects of it (its agent file,
 * "Never weaken a test"). This holds it to that in code: a change to a test file is refused when an
 * assertion of the file as it was before the healer would no longer be there, unchanged in what it
 * checks.
 *
 * What an assertion checks: its matcher with its modifiers (`.not`, `expect.soft`, `expect.poll`)
 * and arguments, and every text or number its locator looks for (`{ text: 'Jack Smith' }`,
 * `getByText(...)`, `filter({ hasText })`). A constant of the file counts by its value, so changing
 * the constant changes the assertion. What only says which control it is may change: the control
 * type of `getByRoleUI5` and `getByRoleSID` and the identifying properties of their options,
 * `nth()`, the address
 * of `locateSID` and `locateUI5`, and the shape of the locator.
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

const isLiteral = (node: ts.Node) =>
	ts.isStringLiteral(node) ||
	ts.isNoSubstitutionTemplateLiteral(node) ||
	ts.isNumericLiteral(node) ||
	ts.isRegularExpressionLiteral(node) ||
	ts.isTemplateExpression(node) ||
	node.kind === ts.SyntaxKind.TrueKeyword ||
	node.kind === ts.SyntaxKind.FalseKeyword ||
	(ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand));

/**
 * The constants of the file with a literal value, by name. A name declared twice with different
 * values is left out: which one an assertion means is not clear without scopes.
 */
function constants(file: ts.SourceFile): Map<string, string> {
	const found = new Map<string, string | null>();
	const visit = (node: ts.Node) => {
		if (
			ts.isVariableDeclarationList(node) &&
			(node.flags & ts.NodeFlags.Const) !== 0 &&
			node.declarations.length > 0
		)
			for (const d of node.declarations) {
				if (!ts.isIdentifier(d.name) || !d.initializer) continue;
				const init = ts.isAsExpression(d.initializer) ? d.initializer.expression : d.initializer;
				if (!isLiteral(init)) continue;
				const value = normal(init.getText());
				const known = found.get(d.name.text);
				found.set(d.name.text, known === undefined || known === value ? value : null);
			}
		node.forEachChild(visit);
	};
	visit(file);
	const values = new Map<string, string>();
	for (const [name, value] of found) if (value !== null) values.set(name, value);
	return values;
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
 */
function lookedFor(subject: ts.Expression, values: Map<string, string>): string[] {
	const found: string[] = [];
	/** The value a node stands for, or null when it is an expression to look into. */
	const valueOf = (node: ts.Node): string | null => {
		if (isLiteral(node)) return normal(node.getText());
		if (ts.isIdentifier(node)) return values.get(node.text) ?? node.text;
		return null;
	};
	/** `options`: the object is the options of a SAP locator, whose identifying properties may change. */
	const visit = (node: ts.Node, options = false) => {
		if (ts.isObjectLiteralExpression(node)) {
			for (const element of node.properties) {
				const name = propertyName(element);
				if (options && name !== undefined && IDENTIFYING.has(name)) continue;
				if (ts.isShorthandPropertyAssignment(element)) {
					found.push(`${name}=${valueOf(element.name)}`);
					continue;
				}
				if (ts.isPropertyAssignment(element)) {
					const value = valueOf(element.initializer);
					if (value === null) visit(element.initializer);
					else found.push(`${name ?? '?'}=${value}`);
					continue;
				}
				visit(element);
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
				const value = valueOf(arg);
				if (value === null) visit(arg, typed);
				else found.push(`${name ?? '?'}(${value})`);
			});
			return;
		}
		if (isLiteral(node)) {
			found.push(normal(node.getText()));
			return;
		}
		node.forEachChild(visit);
	};
	visit(subject);
	return found.toSorted();
}

/** The `expect(...)` call of an assertion, the innermost call of its chain. */
function expectCall(statement: ts.ExpressionStatement): ts.CallExpression | undefined {
	let at: ts.Expression = statement.expression;
	let deepest: ts.CallExpression | undefined;
	for (;;) {
		if (ts.isCallExpression(at)) {
			deepest = at;
			at = at.expression;
		} else if (
			ts.isPropertyAccessExpression(at) ||
			ts.isNonNullExpression(at) ||
			ts.isAwaitExpression(at) ||
			ts.isParenthesizedExpression(at)
		)
			at = at.expression;
		else return deepest;
	}
}

/**
 * The text of the assertion with its subject left out and the constants it names written as their
 * values: its matcher, modifiers and arguments.
 */
function checkText(
	statement: ts.ExpressionStatement,
	subject: ts.Expression | undefined,
	values: Map<string, string>
): string {
	const start = statement.getStart();
	const spans: { from: number; to: number; text: string }[] = [];
	const visit = (node: ts.Node) => {
		if (node === subject) {
			spans.push({ from: node.getStart(), to: node.getEnd(), text: '□' });
			return;
		}
		if (ts.isIdentifier(node) && values.has(node.text)) {
			const parent = node.parent;
			const isName =
				(ts.isPropertyAccessExpression(parent) && parent.name === node) ||
				(ts.isPropertyAssignment(parent) && parent.name === node);
			if (!isName) {
				const value = values.get(node.text) ?? '';
				const text = ts.isShorthandPropertyAssignment(parent) ? `${node.text}:${value}` : value;
				spans.push({ from: node.getStart(), to: node.getEnd(), text });
			}
		}
		node.forEachChild(visit);
	};
	visit(statement);
	let text = statement.getText();
	for (const span of spans.toSorted((a, b) => b.from - a.from))
		text = text.slice(0, span.from - start) + span.text + text.slice(span.to - start);
	return normal(text);
}

type Assertion = { key: string; text: string };

/** The assertions of a test file: what each checks (`key`) and how it reads (`text`). */
function assertionsOf(code: string): Assertion[] {
	const statements = expectStatements(code);
	const file = statements[0]?.getSourceFile();
	if (!file) return [];
	const values = constants(file);
	return statements.map((statement) => {
		const subject = expectCall(statement)?.arguments[0];
		const texts = subject ? lookedFor(subject, values) : [];
		return {
			key: `${checkText(statement, subject, values)} ${texts.join(' ')}`,
			text: statement.getText().replaceAll(/\s+/g, ' ')
		};
	});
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
): string | undefined {
	if (original === null) return undefined;
	const result = fileAfterChange(tool, input, current);
	if ('error' in result)
		return `The app checks that a change keeps every assertion, and cannot apply this one: ${result.error}. Read the file again and give its text exactly.`;
	const lost = lostAssertions(original, result.after);
	if (lost.length === 0) return undefined;
	const list = lost.map((text) => `- ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`);
	return [
		`This change would remove or change what ${lost.length === 1 ? 'an assertion' : `${lost.length} assertions`} of the test check${lost.length === 1 ? 's' : ''}:`,
		...list,
		'Keep the matcher, its expected values and the texts its locator looks for. Repair only how the control is found (its type, key, id or position). If the application shows something else than the test expects, leave the test as it is and report it.'
	].join('\n');
}
