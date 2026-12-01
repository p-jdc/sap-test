import { describe, expect, test } from 'vitest';
import {
	breakLastAssertion,
	BROKEN,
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
	});
});
