import { describe, expect, test } from 'vitest';
import {
	breakLastAssertion,
	BROKEN,
	byChance,
	byScenario,
	compare,
	planScenarios,
	report,
	summarize,
	testShape,
	typeErrors,
	type ScenarioResult
} from './generator-bench.js';

const PLAN = `# Cart

## Application Overview

1. This numbered line is no step - expect: nothing

## Test Scenarios

### 1. Cart

**Seed:** \`sap-tests/tests/_agents/seed.spec.ts\`

#### 1.1. demo kit: add a product

**File:** \`sap-tests/tests/fiori/demokit/add-a-product.spec.ts\`

**Steps:**

1. Open the address - expect: the list is visible
2. Click "Add" - expect: one item - expect: the total
3. Close the cart

#### 1.2. demo kit: remove a product

**Steps:**

  1. Click "Remove"
    - expect: the cart is empty

### 2. Other

Text that belongs to no scenario - expect: not counted
`;

describe('planScenarios', () => {
	test('reads each scenario with its file, steps and expectations', () => {
		expect(planScenarios(PLAN)).toEqual([
			{
				number: '1.1',
				title: 'demo kit: add a product',
				file: 'sap-tests/tests/fiori/demokit/add-a-product.spec.ts',
				steps: 3,
				expectations: 3
			},
			{ number: '1.2', title: 'demo kit: remove a product', steps: 1, expectations: 1 }
		]);
	});

	test('reads the scenarios of a plan saved with Windows line endings', () => {
		const titles = planScenarios(PLAN.replaceAll('\n', '\r\n')).map((s) => [s.number, s.title]);
		expect(titles).toEqual([
			['1.1', 'demo kit: add a product'],
			['1.2', 'demo kit: remove a product']
		]);
	});
});

const TEST = `import { expect, test } from '../../../sap-plugin';

test.describe('Cart', () => {
	test('add a product', async ({ page }) => {
		await test.step('open', async () => {
			await page.goto('https://example.org');
			await expect(page.getByRoleUI5('Title', { text: 'Cart' })).toBeVisible();
		});
		await page.getByRoleUI5('Button', { text: 'Add' }).click();
		await expect(page.getByRoleUI5('Text', { text: 'Total: 1' })).toHaveText('Total: 1');
		await expect(page.getByRoleUI5('Button')).toHaveCount(0);
	});
});
`;

describe('testShape', () => {
	test('counts tests, assertions and steps', () => {
		expect(testShape(TEST)).toEqual({ tests: 1, assertions: 3, steps: 1 });
	});

	test('counts a skipped test, not a call that only marks one', () => {
		const code = `test.fixme('later', async () => {});\ntest('now', async () => { test.slow(); });`;
		expect(testShape(code).tests).toBe(2);
	});
});

describe('typeErrors', () => {
	test('keeps the errors of the one file, named from the repository root', () => {
		const output = [
			`sap-tests/tests/fiori/a.spec.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.`,
			`sap-tests/tests/fiori/a.spec.ts.other.ts(1,1): error TS1005: ';' expected.`,
			`sap-tests/tests/fiori/b.spec.ts(9,1): error TS2304: Cannot find name 'x'.`,
			''
		].join('\n');
		expect(typeErrors(output, 'sap-tests/tests/fiori/a.spec.ts')).toEqual([
			`sap-tests/tests/fiori/a.spec.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.`
		]);
		expect(typeErrors(output, 'tests/fiori/a.spec.ts')).toEqual([]);
	});
});

describe('breakLastAssertion', () => {
	test('changes the last expected text, skipping an assertion of absence', () => {
		const broken = breakLastAssertion(TEST);
		expect(broken?.line).toBe(10);
		expect(broken?.code).toContain(`.toHaveText('Total: 1${BROKEN}');`);
		// Nothing else changed.
		expect(broken?.code.replace(BROKEN, '')).toBe(TEST);
	});

	test('changes a property of the locator, never the control type', () => {
		const code = `await expect(page.getByRoleUI5('Title', { text: "Cart" })).toBeVisible();`;
		expect(breakLastAssertion(code)?.code).toBe(
			`await expect(page.getByRoleUI5('Title', { text: "Cart${BROKEN}" })).toBeVisible();`
		);
		const control = `await expect(page.locateUI5Control({ controlType: 'sap.m.Page', properties: { title: 'Done' } })).toBeVisible();`;
		expect(breakLastAssertion(control)?.code).toContain(`title: 'Done${BROKEN}'`);
	});

	test('changes a text kept in a constant where it is used, not for its other uses', () => {
		const code = [
			`const TITLE = 'Cart';`,
			`await expect(page.getByRoleUI5('Title', { text: TITLE })).toBeVisible();`,
			`await expect(page.getByRoleUI5('Title', { text: TITLE })).toHaveCount(0);`
		].join('\n');
		const broken = breakLastAssertion(code);
		// The last assertion expects nothing to be there: it would pass with any text.
		expect(broken?.line).toBe(2);
		expect(broken?.code.split('\n')[1]).toBe(
			`await expect(page.getByRoleUI5('Title', { text: (TITLE + '${BROKEN}') })).toBeVisible();`
		);
		expect(broken?.code.split('\n')[2]).toBe(code.split('\n')[2]);
	});

	test('leaves the message of the assertion, a quoted property name and a constant control type', () => {
		const message = `await expect(page.getByRoleUI5('Button', { text: 'Save' }), 'the save button').toBeVisible();`;
		expect(breakLastAssertion(message)?.code).toContain(
			`text: 'Save${BROKEN}' }), 'the save button')`
		);
		const name = `await expect(page.getByRoleUI5('Button', { text: 'Save', 'icon': icon })).toBeVisible();`;
		expect(breakLastAssertion(name)?.code).toContain(`text: 'Save${BROKEN}', 'icon': icon`);
		const type = `const TYPE = 'Button';\nawait expect(page.getByRoleUI5(TYPE)).toBeVisible();`;
		expect(breakLastAssertion(type)).toBeNull();
	});

	test('leaves a message given as an option and a text that must be absent', () => {
		const option = `await expect(page.getByRoleUI5('MessageStrip', { text: 'Saved' }), { message: 'strip shown' }).toBeVisible();`;
		expect(breakLastAssertion(option)?.code).toContain(
			`text: 'Saved${BROKEN}' }), { message: 'strip shown' })`
		);
		const absent = `await expect(page.getByRoleUI5('ColumnListItem').filter({ hasText: 'Object 10' }).filter({ hasNotText: 'Draft' })).toBeVisible();`;
		expect(breakLastAssertion(absent)?.code).toContain(
			`hasText: 'Object 10${BROKEN}' }).filter({ hasNotText: 'Draft' })`
		);
	});

	test('takes the assertion before one of two alternatives or a polled value', () => {
		const first = `await expect(page.getByText('Total: 1')).toBeVisible();`;
		const or = `${first}\nawait expect(page.getByText('Saved').or(page.getByText('Done'))).toBeVisible();`;
		expect(breakLastAssertion(or)).toMatchObject({ line: 1 });
		const poll = `${first}\nawait expect.poll(() => state(), { message: 'state' }).toBe('done');`;
		expect(breakLastAssertion(poll)).toMatchObject({ line: 1 });
	});

	test('is null when no assertion holds a text', () => {
		expect(
			breakLastAssertion(`await expect(page.getByRoleUI5('Button')).toHaveCount(0);`)
		).toBeNull();
		expect(breakLastAssertion(`await page.goto('https://example.org');`)).toBeNull();
	});
});

describe('summarize and report', () => {
	const results: ScenarioResult[] = [
		{
			id: 'cart#1.1',
			title: 'add',
			written: true,
			clean: true,
			passed: true,
			canFail: true,
			costUsd: 0.3,
			seconds: 120,
			issues: ['ai-review', 'fixed-wait', 'fixed-wait'],
			plan: { steps: 3, expectations: 4 },
			shape: { tests: 1, assertions: 2, steps: 0 }
		},
		{
			id: 'cart#1.2',
			title: 'remove',
			written: true,
			clean: false,
			passed: false,
			failure: 'Error: expect(locator).toBeVisible() | failed',
			costUsd: 0.5,
			seconds: 60,
			plan: { steps: 1, expectations: 1 },
			shape: { tests: 1, assertions: 5, steps: 0 }
		},
		{
			id: 'cart#1.3',
			title: 'nothing',
			written: false,
			error: 'no test written',
			plan: { steps: 2, expectations: 2 }
		}
	];

	test('adds up one run', () => {
		expect(summarize(results)).toEqual({
			scenarios: 3,
			written: 2,
			clean: 1,
			passed: 1,
			canFail: 1,
			canFailTried: 1,
			// 2 of 4 planned, and more assertions than planned count as all of them.
			coverage: 0.75,
			costUsd: 0.8,
			seconds: 180
		});
	});

	test('writes the numbers and a row per scenario', () => {
		const text = report('baseline', results);
		expect(text).toContain('- Pass on the first run: 1 of 3');
		expect(text).toContain('- Planned expectations with an assertion: 75 %');
		expect(text).toContain(
			'| cart#1.1 add | yes | yes | yes | yes | 2 / 4 | $0.30 | fixed-wait |  |'
		);
		expect(text).toContain('toBeVisible() \\| failed |');
		expect(text).toContain('| cart#1.3 nothing | no | – | – | – | – | – |  | no test written |');
		// Without repeats there is no table of attempts.
		expect(text).not.toContain('| Scenario | Attempts |');
	});

	test('a run with repeats numbers the attempts and adds them up per scenario', () => {
		const [add] = results;
		const text = report('try', [
			{ ...add!, attempt: 1 },
			{ ...add!, attempt: 2, passed: false, clean: false },
			{ ...add!, attempt: 3 }
		]);
		expect(text).toContain('| cart#1.1 (2) add | yes | no | no |');
		expect(text).toContain('| Scenario | Attempts | Written | Clean | Passed |');
		expect(text).toContain('| cart#1.1 add | 3 | 3 | 2 | 2 |');
		expect(text).toContain('Counted in attempts: 1 scenarios, 3 attempts.');
		expect(text).toContain('($0.30 per attempt)');
	});
});

const attempts = (id: string, passed: number, all: number, costUsd = 0.25) =>
	Array.from({ length: all }, (_, i) => ({
		id,
		title: 't',
		written: true,
		clean: true,
		passed: i < passed,
		costUsd
	}));
describe('comparing two sides', () => {
	test('the chance of a difference between equally good generators', () => {
		// No difference at all.
		expect(byChance(5, 10, 5, 10)).toBe(1);
		// Known values of Fisher's exact test, two-sided.
		expect(byChance(12, 24, 14, 24)).toBeCloseTo(0.773, 2);
		expect(byChance(1, 10, 9, 10)).toBeCloseTo(0.0011, 3);
		expect(byChance(3, 4, 0, 4)).toBeCloseTo(0.143, 2);
		// Nothing on one side: nothing to tell.
		expect(byChance(0, 0, 3, 4)).toBe(1);
	});

	test('adds the attempts up per scenario in their first order', () => {
		expect(
			byScenario([...attempts('b#1', 1, 2), ...attempts('a#1', 0, 1), ...attempts('b#1', 1, 1)])
		).toEqual([
			{ id: 'b#1', title: 't', attempts: 3, written: 3, clean: 3, passed: 2 },
			{ id: 'a#1', title: 't', attempts: 1, written: 1, clean: 1, passed: 0 }
		]);
	});

	test('a small difference is called chance, with the scenarios side by side', () => {
		const text = compare(
			{ label: 'old', results: [...attempts('a#1', 1, 2), ...attempts('a#2', 0, 2)] },
			{ label: 'new', results: [...attempts('a#1', 2, 2), ...attempts('a#3', 1, 2, 0.5)] }
		);
		// Only a#1 is on both sides: the numbers and the verdict are about it alone.
		expect(text).toContain('2 scenarios are on one side only and left out');
		expect(text).toContain('| Pass on the first run | 1 of 2 (50 %) | 2 of 2 (100 %) |');
		expect(text).toContain('| Cost per attempt | $0.25 | $0.25 |');
		expect(text).toContain('cannot be told from chance');
		expect(text).toContain('| a#1 t | 1 of 2 | 2 of 2 |');
		expect(text).toContain('| a#2 t | 0 of 2 | – |');
		expect(text).toContain('| a#3 t | – | 1 of 2 |');
	});

	test('an easy scenario on one side alone makes no difference between equal generators', () => {
		// All attempts added up would be 6 of 12 against 12 of 12: "more than chance".
		const text = compare(
			{ label: 'all', results: [...attempts('easy#1', 6, 6), ...attempts('hard#1', 0, 6)] },
			{ label: 'only', results: attempts('easy#1', 12, 12) }
		);
		expect(text).toContain('1 scenario is on one side only');
		expect(text).toContain('| Pass on the first run | 6 of 6 (100 %) | 12 of 12 (100 %) |');
		expect(text).toContain('cannot be told from chance');
	});

	test('sides without a common scenario are not compared', () => {
		const text = compare(
			{ label: 'a', results: attempts('a#1', 0, 5) },
			{ label: 'b', results: attempts('b#1', 5, 5) }
		);
		expect(text).toContain('share no scenario');
		expect(text).not.toContain('more than chance');
	});

	test('a large difference is called more than chance', () => {
		const text = compare(
			{ label: 'old', results: attempts('a#1', 2, 20) },
			{ label: 'new', results: attempts('a#1', 18, 20) }
		);
		expect(text).toContain('differ by more than chance explains');
		expect(text).toContain('fewer than 1 of 100');
	});
});
