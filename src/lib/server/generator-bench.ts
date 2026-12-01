// Scoring for the generator benchmark (scripts/bench-generator.ts, bench/generator/README.md):
// what a plan asks for, what a written test holds, a changed copy of a test that must fail, and
// the numbers of one benchmark run. Nothing here starts a session or a test.
import ts from 'typescript';

/** One scenario of a plan: a `#### ` heading under "Test Scenarios" with its numbered steps. */
export interface PlanScenario {
	/** The heading without its number, e.g. `demo kit: check out with credit card`. */
	title: string;
	/** The number in the heading, e.g. `1.2`. */
	number: string;
	/** The test file the plan names for it, from the repository root. */
	file?: string;
	steps: number;
	/** How many `expect:` the steps hold. */
	expectations: number;
}

/** The scenarios of a plan as the planner writes it (.claude/agents/playwright-test-planner.md). */
export function planScenarios(plan: string): PlanScenario[] {
	const scenarios: PlanScenario[] = [];
	let current: PlanScenario | undefined;
	for (const line of plan.split('\n')) {
		const heading = /^####\s+(\d+(?:\.\d+)*)\.?\s+(.+?)\s*$/.exec(line);
		if (heading) {
			current = { number: heading[1]!, title: heading[2]!, steps: 0, expectations: 0 };
			scenarios.push(current);
			continue;
		}
		// A heading of a higher level ends the scenario.
		if (/^#{1,3}\s/.test(line)) current = undefined;
		if (!current) continue;
		const file = /^\*\*File:\*\*\s*`?([^`\s]+)`?/.exec(line);
		if (file) current.file = file[1]!;
		if (/^\s*\d+\.\s/.test(line)) current.steps += 1;
		current.expectations += line.split(/\bexpect:/).length - 1;
	}
	return scenarios;
}

/** What a written test holds, counted in its code. */
export interface TestShape {
	tests: number;
	/** Statements that start with `expect(`, `expect.soft(` or `expect.poll(`. */
	assertions: number;
	/** `test.step(...)` calls. */
	steps: number;
}

const source = (code: string) =>
	ts.createSourceFile('test.spec.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/** The identifier a chain of calls and property accesses starts with: `expect` in `expect(a).b.c()`. */
function root(node: ts.Expression): ts.Expression {
	let at = node;
	for (;;) {
		if (ts.isCallExpression(at) || ts.isPropertyAccessExpression(at) || ts.isNonNullExpression(at))
			at = at.expression;
		else if (ts.isAwaitExpression(at) || ts.isParenthesizedExpression(at)) at = at.expression;
		else return at;
	}
}

const isExpect = (statement: ts.Node): statement is ts.ExpressionStatement =>
	ts.isExpressionStatement(statement) &&
	((r) => ts.isIdentifier(r) && r.text === 'expect')(root(statement.expression));

function walk(node: ts.Node, visit: (node: ts.Node) => void) {
	visit(node);
	node.forEachChild((child) => {
		walk(child, visit);
	});
}

/** Counts tests, assertions and steps in a test file's code. */
export function testShape(code: string): TestShape {
	const shape: TestShape = { tests: 0, assertions: 0, steps: 0 };
	walk(source(code), (node) => {
		if (isExpect(node)) shape.assertions += 1;
		if (!ts.isCallExpression(node)) return;
		const callee = node.expression;
		if (ts.isIdentifier(callee) && callee.text === 'test') shape.tests += 1;
		if (
			ts.isPropertyAccessExpression(callee) &&
			ts.isIdentifier(callee.expression) &&
			callee.expression.text === 'test'
		) {
			if (callee.name.text === 'step') shape.steps += 1;
			// `test.skip('title', fn)` declares a test; `test.skip()` and `test.slow()` do not.
			if (
				['only', 'fixme', 'skip', 'fail', 'slow'].includes(callee.name.text) &&
				node.arguments.length >= 2
			)
				shape.tests += 1;
		}
	});
	return shape;
}

/**
 * The errors of one file in the output of `tsc --pretty false`, started in the repository root:
 * tsc names each file from the directory it runs in, so `file` is the path from that root.
 */
export function typeErrors(output: string, file: string): string[] {
	return output.split('\n').filter((line) => line.startsWith(`${file}(`));
}

/** What `breakLastAssertion` appends to an expected value. */
export const BROKEN = ' (changed by the benchmark)';

/**
 * The test with the expected value of its last assertion changed (the last that expects
 * something to be there), so that a test which checks
 * what it claims to must now fail. The value is the last text in that assertion that is no
 * control type: a matcher's argument or a property of the locator. Null when no assertion holds
 * such a text, written out or as a constant of the file; then the benchmark cannot tell.
 */
export function breakLastAssertion(code: string): { code: string; line: number } | null {
	const file = source(code);
	const assertions: ts.ExpressionStatement[] = [];
	walk(file, (node) => {
		if (isExpect(node)) assertions.push(node);
	});
	// Texts kept in a constant of the file: `const TITLE = 'Cart'`, used as `{ text: TITLE }`.
	const constants = new Set<string>();
	for (const statement of file.statements) {
		if (!ts.isVariableStatement(statement)) continue;
		for (const declared of statement.declarationList.declarations)
			if (
				ts.isIdentifier(declared.name) &&
				declared.initializer &&
				ts.isStringLiteralLike(declared.initializer)
			)
				constants.add(declared.name.text);
	}
	for (const assertion of assertions.toReversed()) {
		// That something is absent stays true for a changed value: take the assertion before it.
		if (/\.not\.|\.toHaveCount\(0\)|\.toBeHidden\(/.test(assertion.getText())) continue;
		const values: (ts.StringLiteralLike | ts.Identifier)[] = [];
		walk(assertion, (node) => {
			const parent = node.parent;
			// The first argument of a locator call names the control type or role, not a value.
			if (
				ts.isCallExpression(parent) &&
				parent.arguments[0] === node &&
				ts.isPropertyAccessExpression(parent.expression) &&
				/^(getByRole\w*|locate\w+)$/.test(parent.expression.name.text)
			)
				return;
			// The second argument of `expect(locator, 'message')` is the message of the assertion.
			if (
				ts.isCallExpression(parent) &&
				parent.arguments[1] === node &&
				ts.isIdentifier(parent.expression) &&
				parent.expression.text === 'expect'
			)
				return;
			// A quoted name of a property, as in `{ 'aria-label': … }`.
			if (ts.isPropertyAssignment(parent) && parent.name === node) return;
			if (ts.isIdentifier(node)) {
				// Only where a value stands: an argument, or what a property is set to.
				const isValue =
					(ts.isCallExpression(parent) && parent.arguments.includes(node)) ||
					(ts.isPropertyAssignment(parent) && parent.initializer === node);
				if (isValue && constants.has(node.text)) values.push(node);
				return;
			}
			if (!ts.isStringLiteralLike(node) || node.text === '') return;
			// A key such as `controlType` holds no expected value either.
			if (
				ts.isPropertyAssignment(parent) &&
				/^(controlType|interaction)$/.test(parent.name.getText())
			)
				return;
			values.push(node);
		});
		const last = values.at(-1);
		if (!last) continue;
		const line = file.getLineAndCharacterOfPosition(last.getStart()).line + 1;
		if (ts.isIdentifier(last))
			return {
				code: `${code.slice(0, last.getStart())}(${last.text} + '${BROKEN}')${code.slice(last.getEnd())}`,
				line
			};
		// Inside the quotes, before the closing one; nothing here needs escaping.
		const at = last.getEnd() - 1;
		return { code: code.slice(0, at) + BROKEN + code.slice(at), line };
	}
	return null;
}

/** What the benchmark found for one scenario. */
export interface ScenarioResult {
	/** `<plan>#<number>`. */
	id: string;
	title: string;
	/** The session ended with a test file. */
	written: boolean;
	/** Why there is no result for the rest: the session failed, or wrote nothing. */
	error?: string;
	costUsd?: number;
	seconds?: number;
	/** The file type-checks and passes the linter with the rules for SAP tests. */
	clean?: boolean;
	/** Findings of the app's quality check (rule names). */
	issues?: string[];
	/** The test passed when it first ran. */
	passed?: boolean;
	/** Where it failed: the first line of the error. */
	failure?: string;
	/** With its last expected value changed, the test failed; undefined when that was not tried. */
	canFail?: boolean;
	plan: { steps: number; expectations: number };
	shape?: TestShape;
}

export interface BenchSummary {
	scenarios: number;
	written: number;
	clean: number;
	passed: number;
	/** Of the tests that passed and could be changed: how many then failed. */
	canFail: number;
	canFailTried: number;
	/** Assertions written per expectation planned, over the written tests; at most 1 per test. */
	coverage: number;
	costUsd: number;
	seconds: number;
}

/** The numbers of one benchmark run. */
export function summarize(results: readonly ScenarioResult[]): BenchSummary {
	const written = results.filter((r) => r.written);
	const tried = results.filter((r) => r.canFail !== undefined);
	const covered = written.filter((r) => r.shape && r.plan.expectations > 0);
	return {
		scenarios: results.length,
		written: written.length,
		clean: results.filter((r) => r.clean).length,
		passed: results.filter((r) => r.passed).length,
		canFail: tried.filter((r) => r.canFail).length,
		canFailTried: tried.length,
		coverage:
			covered.length === 0
				? 0
				: covered.reduce(
						(sum, r) => sum + Math.min(1, r.shape!.assertions / r.plan.expectations),
						0
					) / covered.length,
		costUsd: results.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
		seconds: results.reduce((sum, r) => sum + (r.seconds ?? 0), 0)
	};
}

const of = (n: number, all: number) => `${n} of ${all}`;
const mark = (value: boolean | undefined) => (value === undefined ? '–' : value ? 'yes' : 'no');
const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

/** The run as a Markdown report: the numbers, then one row per scenario. */
export function report(label: string, results: readonly ScenarioResult[]): string {
	const s = summarize(results);
	return [
		`# Generator benchmark: ${label}`,
		'',
		`- Tests written: ${of(s.written, s.scenarios)}`,
		`- Pass the type check and the linter: ${of(s.clean, s.scenarios)}`,
		`- Pass on the first run: ${of(s.passed, s.scenarios)}`,
		`- Fail when the last expected value is changed: ${of(s.canFail, s.canFailTried)}`,
		`- Planned expectations with an assertion: ${Math.round(s.coverage * 100)} %`,
		`- Cost: $${s.costUsd.toFixed(2)} ($${(s.costUsd / Math.max(1, s.scenarios)).toFixed(2)} per scenario)`,
		`- Time: ${Math.round(s.seconds / 60)} min`,
		'',
		'| Scenario | Written | Clean | Passed | Can fail | Assertions / planned | Cost | Quality findings | Where it failed |',
		'| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
		...results.map((r) =>
			[
				'',
				cell(`${r.id} ${r.title}`),
				mark(r.written),
				mark(r.clean),
				mark(r.passed),
				mark(r.canFail),
				r.shape ? `${r.shape.assertions} / ${r.plan.expectations}` : '–',
				r.costUsd === undefined ? '–' : `$${r.costUsd.toFixed(2)}`,
				// Every test the generator wrote carries `ai-review`: it says nothing about this one.
				cell([...new Set(r.issues)].filter((rule) => rule !== 'ai-review').join(', ')),
				cell(r.error ?? r.failure ?? ''),
				''
			]
				.join(' | ')
				.trim()
		),
		''
	].join('\n');
}
