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

/** The `expect` statements of a test file, in their order, parsed with their file. */
export function expectStatements(code: string): ts.ExpressionStatement[] {
	const found: ts.ExpressionStatement[] = [];
	walk(source(code), (node) => {
		if (isExpect(node)) found.push(node);
	});
	return found;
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
 * The assertions of a test file as text, in their order, without white space and trailing commas:
 * two versions of a file hold the same assertion when its text is the same after formatting.
 */
export function assertionTexts(code: string): string[] {
	return expectStatements(code).map((node) =>
		node
			.getText()
			.replaceAll(/\s+/g, '')
			.replaceAll(/,([)\]}])/g, '$1')
	);
}

/**
 * The errors of one file in the output of `tsc --pretty false`, started in the repository root:
 * tsc names each file from the directory it runs in, so `file` is the path from that root.
 */
export function typeErrors(output: string, file: string): string[] {
	return output.split('\n').filter((line) => line.startsWith(`${file}(`));
}

/** What `breakLastAssertion` appends to an expected value. */
export const BROKEN = ' (changed to see the test fail)';

/**
 * The test with the expected value of its last assertion changed (the last that expects
 * something to be there), so that a test which checks
 * what it claims to must now fail. The value is the last text in that assertion that is no
 * control type: a matcher's argument or a property of the locator. Null when no assertion holds
 * such a text, written out or as a constant of the file; then nobody can tell. `line` is where
 * the changed value stands, `first` and `last` the lines of the assertion it belongs to.
 */
export function breakLastAssertion(
	code: string
): { code: string; line: number; first: number; last: number } | null {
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
		// So does one of two alternatives (`.or(`), and what a polled function returns is no text
		// of the assertion.
		if (
			/\.not\.|\.toHaveCount\(0\)|\.toBeHidden\(|\.or\(|\bexpect\s*\.\s*poll\(/.test(
				assertion.getText()
			)
		)
			continue;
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
			// A key such as `controlType` holds no expected value either, nor does the message of
			// the assertion or a text that must be absent.
			if (
				ts.isPropertyAssignment(parent) &&
				/^(controlType|interaction|message|hasNotText)$/.test(parent.name.getText())
			)
				return;
			values.push(node);
		});
		const last = values.at(-1);
		if (!last) continue;
		const lineOf = (position: number) => file.getLineAndCharacterOfPosition(position).line + 1;
		const where = {
			line: lineOf(last.getStart()),
			first: lineOf(assertion.getStart()),
			last: lineOf(assertion.getEnd())
		};
		if (ts.isIdentifier(last))
			return {
				code: `${code.slice(0, last.getStart())}(${last.text} + '${BROKEN}')${code.slice(last.getEnd())}`,
				...where
			};
		// Inside the quotes, before the closing one; nothing here needs escaping.
		const at = last.getEnd() - 1;
		return { code: code.slice(0, at) + BROKEN + code.slice(at), ...where };
	}
	return null;
}

/** What the benchmark found for one scenario. */
export interface ScenarioResult {
	/** `<plan>#<number>`. */
	id: string;
	title: string;
	/** Which repeat of the scenario this is, from 1; absent in a run without repeats. */
	attempt?: number;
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
	// With repeats every count below is one of attempts, several per scenario.
	const repeated = results.some((r) => r.attempt !== undefined);
	return [
		`# Generator benchmark: ${label}`,
		'',
		...(repeated
			? [
					`Counted in attempts: ${byScenario(results).length} scenarios, ${s.scenarios} attempts.`,
					''
				]
			: []),
		`- Tests written: ${of(s.written, s.scenarios)}`,
		`- Pass the type check and the linter: ${of(s.clean, s.scenarios)}`,
		`- Pass on the first run: ${of(s.passed, s.scenarios)}`,
		`- Fail when the last expected value is changed: ${of(s.canFail, s.canFailTried)}`,
		`- Planned expectations with an assertion: ${Math.round(s.coverage * 100)} %`,
		`- Cost: $${s.costUsd.toFixed(2)} ($${(s.costUsd / Math.max(1, s.scenarios)).toFixed(2)} per ${repeated ? 'attempt' : 'scenario'})`,
		`- Time: ${Math.round(s.seconds / 60)} min`,
		'',
		'| Scenario | Written | Clean | Passed | Can fail | Assertions / planned | Cost | Quality findings | Where it failed |',
		'| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
		...results.map((r) =>
			[
				'',
				cell(`${r.id}${r.attempt === undefined ? '' : ` (${r.attempt})`} ${r.title}`),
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
		'',
		...(repeated ? [...rateTable(results), ''] : [])
	].join('\n');
}

/** What a comparison needs of a result: also read from the saved results of an earlier run. */
export type ScoredResult = Pick<
	ScenarioResult,
	'id' | 'title' | 'written' | 'clean' | 'passed' | 'costUsd'
>;

/** One scenario over all its attempts. */
export interface ScenarioRate {
	id: string;
	title: string;
	attempts: number;
	written: number;
	clean: number;
	passed: number;
}

/** The attempts of each scenario added up, in the order the scenarios first appear. */
export function byScenario(results: readonly ScoredResult[]): ScenarioRate[] {
	const rates = new Map<string, ScenarioRate>();
	for (const r of results) {
		const rate = rates.get(r.id) ?? {
			id: r.id,
			title: r.title,
			attempts: 0,
			written: 0,
			clean: 0,
			passed: 0
		};
		rate.attempts += 1;
		if (r.written) rate.written += 1;
		if (r.clean) rate.clean += 1;
		if (r.passed) rate.passed += 1;
		rates.set(r.id, rate);
	}
	return [...rates.values()];
}

function rateTable(results: readonly ScoredResult[]): string[] {
	return [
		'| Scenario | Attempts | Written | Clean | Passed |',
		'| --- | --- | --- | --- | --- |',
		...byScenario(results).map(
			(r) =>
				`| ${cell(`${r.id} ${r.title}`)} | ${r.attempts} | ${r.written} | ${r.clean} | ${r.passed} |`
		)
	];
}

function logFactorial(n: number): number {
	let sum = 0;
	for (let i = 2; i <= n; i++) sum += Math.log(i);
	return sum;
}
const logChoose = (n: number, k: number) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);

/**
 * How often two generators that are equally good would differ at least as much as these counts
 * do (Fisher's exact test, two-sided): `passedA` of `allA` against `passedB` of `allB`.
 * 1 means no difference at all; below 0.05 chance alone is an unlikely explanation.
 */
export function byChance(passedA: number, allA: number, passedB: number, allB: number): number {
	if (allA === 0 || allB === 0) return 1;
	const passed = passedA + passedB;
	/** The chance of `a` passes on side A when the passes fall on the two sides at random. */
	const chance = (a: number) =>
		Math.exp(logChoose(allA, a) + logChoose(allB, passed - a) - logChoose(allA + allB, passed));
	const seen = chance(passedA);
	let p = 0;
	for (let a = Math.max(0, passed - allB); a <= Math.min(allA, passed); a++) {
		const one = chance(a);
		// Every split that is no more likely than the one seen (with room for rounding).
		if (one <= seen * (1 + 1e-9)) p += one;
	}
	return Math.min(1, p);
}

export interface BenchSide {
	/** The labels of the runs added up, e.g. `baseline + baseline-2`. */
	label: string;
	results: readonly ScoredResult[];
}

/** A chance as "n of 100", with "fewer than 1" for the small ones. */
function chanceIn100(p: number): string {
	return p < 0.01 ? 'fewer than 1' : String(Math.round(p * 100));
}

function totals(results: readonly ScoredResult[]) {
	return {
		all: results.length,
		written: results.filter((r) => r.written).length,
		clean: results.filter((r) => r.clean).length,
		passed: results.filter((r) => r.passed).length,
		cost: results.reduce((sum, r) => sum + (r.costUsd ?? 0), 0)
	};
}

function verdict(shared: number, p: number): string {
	if (shared === 0) return 'The two sides share no scenario: there is nothing to compare.';
	return p < 0.05
		? `Passed tests differ by more than chance explains: two equally good generators would differ this much in about ${chanceIn100(p)} of 100 comparisons.`
		: `The difference in passed tests cannot be told from chance: two equally good generators would differ this much in about ${chanceIn100(p)} of 100 comparisons. More attempts per scenario narrow this down.`;
}

const share = (n: number, all: number) =>
	`${of(n, all)}${all === 0 ? '' : ` (${Math.round((n / all) * 100)} %)`}`;
const each = (cost: number, all: number) => `$${(cost / Math.max(1, all)).toFixed(2)}`;
const passedOf = (r: ScenarioRate | undefined) => (r ? of(r.passed, r.attempts) : '–');

/**
 * Two sides compared, each one run or several runs added up: the totals, whether the difference
 * in passed tests is more than chance, and the scenarios side by side.
 */
export function compare(before: BenchSide, after: BenchSide): string {
	const beforeRates = byScenario(before.results);
	const afterRates = new Map(byScenario(after.results).map((r) => [r.id, r]));
	// Only scenarios both sides tried count: an easy or a hard one on one side alone would look
	// like a difference between the generators.
	const shared = new Set(beforeRates.filter((r) => afterRates.has(r.id)).map((r) => r.id));
	const a = totals(before.results.filter((r) => shared.has(r.id)));
	const b = totals(after.results.filter((r) => shared.has(r.id)));
	const p = byChance(a.passed, a.all, b.passed, b.all);
	const alone = new Set([...before.results, ...after.results].map((r) => r.id)).size - shared.size;
	const rows = [
		...beforeRates.map((r) => ({
			title: `${r.id} ${r.title}`,
			before: r,
			after: afterRates.get(r.id)
		})),
		...[...afterRates.values()]
			.filter((r) => !beforeRates.some((other) => other.id === r.id))
			.map((r) => ({ title: `${r.id} ${r.title}`, before: undefined, after: r }))
	];
	return [
		`# Generator benchmark: ${before.label} against ${after.label}`,
		'',
		...(alone === 0
			? []
			: [
					`${alone} ${alone === 1 ? 'scenario is' : 'scenarios are'} on one side only and left out of the numbers and of the verdict (a "–" in the table below).`,
					''
				]),
		`| Measure | ${cell(before.label)} | ${cell(after.label)} |`,
		'| --- | --- | --- |',
		`| Tests written | ${share(a.written, a.all)} | ${share(b.written, b.all)} |`,
		`| Pass the type check and the linter | ${share(a.clean, a.all)} | ${share(b.clean, b.all)} |`,
		`| Pass on the first run | ${share(a.passed, a.all)} | ${share(b.passed, b.all)} |`,
		`| Cost per attempt | ${each(a.cost, a.all)} | ${each(b.cost, b.all)} |`,
		'',
		verdict(shared.size, p),
		'',
		`| Scenario | Passed: ${cell(before.label)} | Passed: ${cell(after.label)} |`,
		'| --- | --- | --- |',
		...rows.map((r) => `| ${cell(r.title)} | ${passedOf(r.before)} | ${passedOf(r.after)} |`),
		''
	].join('\n');
}
