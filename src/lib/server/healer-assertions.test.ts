import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	addedSwitches,
	fileAfterChange,
	lostAssertions,
	weakensTest
} from './healer-assertions.js';
import { breakTest, healerCases, type HealerCase } from './healer-bench.js';
import { APP_ROOT } from './paths.js';

const TEST = `import { test, expect } from 'sap-plugin';

const PROCESSOR = 'Jack Smith';

test('switch to the processor', async ({ page }) => {
	await page.getByRoleUI5('IconTabFilter', { key: 'processor' }).click();
	await expect(page.getByRoleUI5('Title', { text: 'Processor Information' })).toBeVisible();
	await expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();
	await expect(page.getByRoleUI5('ObjectNumber', { key: 'total' })).toHaveText('230.00', { timeout: 10_000 });
	await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();
});
`;

const change = (from: string, to: string) => {
	expect(TEST).toContain(from);
	return TEST.replace(from, to);
};

describe('lostAssertions', () => {
	it.each([
		[
			'a step that is no assertion',
			"{ key: 'processor' }).click()",
			"{ key: 'processorInfo' }).click()"
		],
		['the control type in an assertion', "getByRoleUI5('Title'", "getByRoleUI5('Text'"],
		[
			'an identifying property of a SAP locator in an assertion',
			"{ key: 'total' }",
			"{ key: 'grandTotal' }"
		],
		[
			'the shape of the locator',
			"page.getByRoleUI5('Text', { text: PROCESSOR })",
			"page.getByRoleUI5('Panel', { key: 'p' }).getByRoleUI5('Text', { text: PROCESSOR })"
		],
		[
			'the formatting',
			"toHaveText('230.00', { timeout: 10_000 })",
			"toHaveText(\n\t\t'230.00',\n\t\t{ timeout: 10_000, },\n\t)"
		],
		[
			'a step added before an assertion',
			"\tawait expect(page.getByRoleUI5('Title'",
			"\tawait page.waitForUI5();\n\tawait expect(page.getByRoleUI5('Title'"
		],
		[
			'an assertion added',
			'toBeEnabled();\n',
			"toBeEnabled();\n\tawait expect(page.getByRoleUI5('Text', { text: 'more' })).toBeVisible();\n"
		]
	])('keeps the assertions when the healer changes %s', (_, from, to) => {
		expect(lostAssertions(TEST, change(from, to))).toStrictEqual([]);
	});

	it.each([
		['an expected value', "toHaveText('230.00'", "toHaveText('231.00'"],
		['a text the locator looks for', "{ text: 'Processor Information' }", "{ text: 'Processor' }"],
		['the constant an assertion uses', "PROCESSOR = 'Jack Smith'", "PROCESSOR = 'John Smith'"],
		['the matcher', 'toBeEnabled()', 'toBeVisible()'],
		['the matcher to its opposite', ').toBeEnabled()', ').not.toBeDisabled()'],
		['a timeout', 'timeout: 10_000', 'timeout: 60_000'],
		[
			'a hard assertion to a soft one',
			'await expect(page.getByRole(',
			'await expect.soft(page.getByRole('
		],
		['the name of a role locator', "name: 'Save'", "name: 'Submit'"],
		[
			'a text to an identifying property',
			"getByRoleUI5('Text', { text: PROCESSOR })",
			"getByRoleUI5('Text', { key: 'processorName' })"
		],
		[
			'an assertion removed',
			"\tawait expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();\n",
			''
		],
		[
			'an assertion commented out',
			"\tawait expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();",
			"\t// await expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();"
		]
	])('names the assertion when the healer changes %s', (_, from, to) => {
		expect(lostAssertions(TEST, change(from, to))).toHaveLength(1);
	});

	it('names each assertion lost as it read before', () => {
		const after = change("toHaveText('230.00'", "toHaveText('231.00'").replace(
			"\tawait expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();\n",
			''
		);
		expect(lostAssertions(TEST, after)).toStrictEqual([
			"expect(page.getByRoleUI5('ObjectNumber', { key: 'total' })).toHaveText('230.00', { timeout: 10_000 })",
			"expect(page.getByRole('button', { name: 'Save' })).toBeEnabled()"
		]);
	});

	it('counts an assertion that is there twice twice', () => {
		const line = "\tawait expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();\n";
		const twice = change(line, line + line);
		expect(lostAssertions(twice, TEST)).toHaveLength(1);
	});
});

const read = (file: string) => readFileSync(join(APP_ROOT, 'sap-tests/tests', file), 'utf8');
/** The test as the case gives it to the healer. */
const broken = (intact: string, c: HealerCase) => {
	const result = breakTest(intact, c);
	expect(result).toHaveProperty('code');
	return 'code' in result ? result.code : '';
};

/** A test with locators, values and assertions written the other ways a test can hold them. */
const MORE = `import { test, expect } from 'sap-plugin';

const REVIEWER = 'Jack';
const INVOICE = { street: 'Musterstrasse 1', city: 'Basel' };
const NODE = 'Chocolate';

test('more', async ({ page }) => {
	const review = page.getByRoleUI5('TimelineItem', { title: REVIEWER });
	const panel = page.getByRoleUI5('Panel', { key: 'invoice' });
	await expect(review).toBeVisible();
	await expect(panel.getByRoleUI5('Text', { text: INVOICE.street })).toBeVisible();
	await expect(page.getByText(\`The node "\${NODE}" is clicked\`)).toBeVisible();
	await test.step('the city', async () => expect(page.getByText(INVOICE.city)).toBeVisible());
	await Promise.all([expect(page.getByRoleUI5('Title', { text: 'Invoice' })).toBeVisible()]);
	await expect(page.getByRoleUI5('Text', { text: 'Total' })).toHaveText([INVOICE.city, 'x']);
});
`;

const changeMore = (from: string, to: string) => {
	expect(MORE).toContain(from);
	return MORE.replace(from, to);
};

describe('lostAssertions on locators and values kept elsewhere', () => {
	it.each([
		['the title of a locator kept in a constant', '{ title: REVIEWER }', "{ title: 'John' }"],
		['the constant a kept locator uses', "REVIEWER = 'Jack'", "REVIEWER = 'John'"],
		[
			'the text of the locator a locator starts from',
			"{ key: 'invoice' }",
			"{ key: 'invoice', text: 'x' }"
		],
		[
			'the property of an object constant an assertion names',
			'INVOICE.street })',
			'INVOICE.city })'
		],
		['a value of an object constant', "street: 'Musterstrasse 1'", "street: 'Other'"],
		['a constant inside a template string', "NODE = 'Chocolate'", "NODE = 'Vanilla'"],
		[
			'an assertion inside a step',
			'async () => expect(page.getByText(INVOICE.city)).toBeVisible()',
			'async () => page.getByText(INVOICE.city).isVisible()'
		],
		[
			'an assertion inside Promise.all',
			"Promise.all([expect(page.getByRoleUI5('Title', { text: 'Invoice' })).toBeVisible()])",
			'Promise.all([])'
		],
		['a value of an array an assertion expects', "city: 'Basel'", "city: 'Bern'"]
	])('names the assertion when the healer changes %s', (_, from, to) => {
		expect(lostAssertions(MORE, changeMore(from, to)).length).toBeGreaterThan(0);
	});

	it.each([
		[
			'the control type of a kept locator',
			"getByRoleUI5('TimelineItem'",
			"getByRoleUI5('ListItem'"
		],
		['the key of the locator a locator starts from', "{ key: 'invoice' }", "{ key: 'billing' }"],
		[
			'a kept locator written into the assertion',
			'await expect(review).toBeVisible();',
			"await expect(page.getByRoleUI5('TimelineItem', { title: REVIEWER })).toBeVisible();"
		],
		[
			'a constant written as its value',
			'await expect(review).toBeVisible();',
			"await expect(page.getByRoleUI5('TimelineItem', { title: 'Jack' })).toBeVisible();"
		]
	])('keeps the assertions when the healer changes %s', (_, from, to) => {
		expect(lostAssertions(MORE, changeMore(from, to))).toStrictEqual([]);
	});

	it('follows a name to the constant of its own block, not to one of another test', () => {
		const code = `test('a', async ({ page }) => {
	const row = page.getByRoleUI5('Row', { text: 'A' });
	await expect(row).toBeVisible();
});
test('b', async ({ page }) => {
	const row = page.getByRoleUI5('Row', { text: 'B' });
	await expect(row).toBeVisible();
});
`;
		expect(lostAssertions(code, code.replace("text: 'B'", "text: 'C'"))).toStrictEqual([
			'expect(row).toBeVisible()'
		]);
	});
});

const visibleSpec = (subject: string) =>
	`test('a', async ({ page }) => {\n\tawait expect(${subject}).toBeVisible();\n});\n`;

describe('a locateUI5 locator, which sap-plugin no longer has', () => {
	it('may be replaced by getByRoleUI5 in an assertion', () => {
		expect(
			lostAssertions(
				visibleSpec("page.locateUI5('//ToolPage//SideNavigation')"),
				visibleSpec("page.getByRoleUI5('SideNavigation')")
			)
		).toEqual([]);
	});
});

describe('an assertion switched off without changing its text', () => {
	const line = "\tawait expect(page.getByRoleUI5('Text', { text: PROCESSOR })).toBeVisible();\n";
	const assertion = line.trim();

	it.each([
		['wrapped in a try', `\ttry {\n\t${assertion}\n\t} catch {}\n`],
		['put under an if', `\tif (false) {\n\t${assertion}\n\t}\n`],
		['put behind a return', `\treturn;\n${line}`],
		['put behind an if that returns', `\tif (page) return;\n${line}`],
		['moved into a function nobody calls', `\tconst later = async () => {\n\t${assertion}\n\t};\n`],
		[
			'put after a condition',
			`\tawait (page.isClosed() || ${assertion.replace(/^await /, '').replace(/;$/, '')});\n`
		]
	])('is lost when %s', (_, to) => {
		expect(lostAssertions(TEST, change(line, to))).toContain(
			assertion.replace(/^await /, '').replace(/;$/, '')
		);
	});

	it('is kept when moved into a step, which runs it', () => {
		const to = `\tawait test.step('the processor', async () => {\n\t${assertion}\n\t});\n`;
		expect(lostAssertions(TEST, change(line, to))).toStrictEqual([]);
	});

	it.each([
		['test.skip', 'test.skip', "test('switch", "test.skip('switch"],
		['test.fixme', 'test.fixme', "test('switch", "test.fixme('switch"],
		[
			'test.fail inside the test',
			'test.fail',
			'async ({ page }) => {\n',
			'async ({ page }) => {\n\ttest.fail();\n'
		],
		[
			'test.slow inside the test',
			'test.slow',
			'async ({ page }) => {\n',
			'async ({ page }) => {\n\ttest.slow();\n'
		]
	])('names %s when the healer adds it', (_, name, from, to) => {
		expect(addedSwitches(TEST, change(from, to))).toStrictEqual([name]);
	});

	it('refuses a change that adds test.skip, and says why', () => {
		const input = { old_string: "test('switch", new_string: "test.skip('switch" };
		expect(weakensTest('Edit', input, TEST, TEST)?.why).toBe('switches the test off');
	});

	it('takes a test.skip the file had already as it was', () => {
		const skipped = change("test('switch", "test.skip('switch");
		expect(addedSwitches(skipped, skipped)).toStrictEqual([]);
	});
});

describe('names declared in other ways', () => {
	it('follows a destructured constant to the property of its object', () => {
		const code = `const INVOICE = { street: 'Musterstrasse 1' };
test('a', async ({ page }) => {
	const { street } = INVOICE;
	await expect(page.getByText(street)).toBeVisible();
});
`;
		expect(lostAssertions(code, code.replace("'Musterstrasse 1'", "'Other'"))).toHaveLength(1);
	});

	it('follows a let as well', () => {
		const code = `test('a', async ({ page }) => {
	let row = page.getByText('A');
	await expect(row).toBeVisible();
});
`;
		expect(lostAssertions(code, code.replace("getByText('A')", "getByText('B')"))).toHaveLength(1);
	});

	it("takes a loop variable as the loop's, not as a constant of the same name outside", () => {
		const code = `const name = 'outside';
const NAMES = ['a', 'b'];
test('a', async ({ page }) => {
	for (const name of NAMES) await expect(page.getByText(name)).toBeVisible();
});
`;
		expect(lostAssertions(code, code.replace("'outside'", "'elsewhere'"))).toStrictEqual([]);
	});

	it("takes a parameter destructured in a callback as the callback's", () => {
		const code = `const page = 'not this';
test('a', async ({ page }) => {
	await expect(page.getByText('A')).toBeVisible();
});
`;
		expect(lostAssertions(code, code.replace("'not this'", "'nor this'"))).toStrictEqual([]);
	});
});

describe('spaces in an expected text', () => {
	it.each([
		['an expected value', "toHaveText('230.00'", "toHaveText('230 .00'"],
		[
			'a text the locator looks for',
			"{ text: 'Processor Information' }",
			"{ text: 'ProcessorInformation' }"
		],
		['a constant', "PROCESSOR = 'Jack Smith'", "PROCESSOR = 'JackSmith'"]
	])('count in %s', (_, from, to) => {
		expect(lostAssertions(TEST, change(from, to))).toHaveLength(1);
	});
});

describe('the healer benchmark cases', () => {
	const cases = healerCases.parse(
		JSON.parse(readFileSync(join(APP_ROOT, 'bench/healer/cases.json'), 'utf8'))
	);

	it.each(cases.filter((c) => c.expect === 'repair').map((c) => [c.id, c] as const))(
		'%s: the real repair keeps every assertion of the broken test',
		(_, c) => {
			const intact = read(c.file);
			expect(lostAssertions(broken(intact, c), intact)).toStrictEqual([]);
		}
	);

	it.each(cases.filter((c) => c.expect === 'report').map((c) => [c.id, c] as const))(
		'%s: putting back the value the application shows changes an assertion',
		(_, c) => {
			const intact = read(c.file);
			expect(lostAssertions(broken(intact, c), intact).length).toBeGreaterThan(0);
		}
	);
});

describe('fileAfterChange', () => {
	const file = 'one two one';

	it('replaces the one place an Edit names', () => {
		expect(fileAfterChange('Edit', { old_string: 'two', new_string: '2' }, file)).toStrictEqual({
			after: 'one 2 one'
		});
	});

	it('replaces every place with replace_all, and takes $ in the new text as it is', () => {
		expect(
			fileAfterChange('Edit', { old_string: 'one', new_string: '$&1', replace_all: true }, file)
		).toStrictEqual({ after: '$&1 two $&1' });
	});

	it('cannot tell an Edit whose text is not in the file once', () => {
		expect(fileAfterChange('Edit', { old_string: 'one', new_string: '1' }, file)).toHaveProperty(
			'error'
		);
		expect(fileAfterChange('Edit', { old_string: 'three', new_string: '3' }, file)).toHaveProperty(
			'error'
		);
	});

	it('finds a text written with LF in a file with CRLF, and keeps the CRLF', () => {
		expect(
			fileAfterChange('Edit', { old_string: 'a\nb', new_string: 'a\nc' }, 'x\r\na\r\nb\r\n')
		).toStrictEqual({ after: 'x\r\na\r\nc\r\n' });
	});

	it('finds a text written with straight quotes where the file has curly ones', () => {
		expect(
			fileAfterChange(
				'Edit',
				{ old_string: '"Jack"', new_string: '"John"' },
				'name \u201CJack\u201D'
			)
		).toStrictEqual({ after: 'name "John"' });
	});

	it('applies the edits of a MultiEdit in their order', () => {
		const edits = [
			{ old_string: 'two', new_string: 'three' },
			{ old_string: 'three', new_string: 'four' }
		];
		expect(fileAfterChange('MultiEdit', { edits }, file)).toStrictEqual({ after: 'one four one' });
	});

	it('takes the content of a Write', () => {
		expect(fileAfterChange('Write', { content: 'new' }, null)).toStrictEqual({ after: 'new' });
	});
});

describe('weakensTest', () => {
	it('allows a change that keeps every assertion', () => {
		const input = { old_string: "key: 'processor' }", new_string: "key: 'processorInfo' }" };
		expect(weakensTest('Edit', input, TEST, TEST)).toBeUndefined();
	});

	it('allows anything in a file the healer created', () => {
		expect(weakensTest('Write', { content: '' }, null, TEST)).toBeUndefined();
	});

	it('refuses a change that changes an expected value, and names the assertion', () => {
		const input = { old_string: "toHaveText('230.00'", new_string: "toHaveText('231.00'" };
		const refusal = weakensTest('Edit', input, TEST, TEST);
		expect(refusal?.why).toBe('loses an assertion');
		const reason = refusal?.reason;
		expect(reason).toContain("toHaveText('230.00'");
		expect(reason).toContain('report it');
	});

	it('compares with the file before the healer, not with its own earlier change', () => {
		const earlier = change("toHaveText('230.00'", "toHaveText('231.00'");
		const input = { old_string: "key: 'processor' }", new_string: "key: 'processorInfo' }" };
		expect(weakensTest('Edit', input, TEST, earlier)?.reason).toContain("toHaveText('230.00'");
	});

	it('refuses a change it cannot apply, and says to give the text exactly', () => {
		const input = { old_string: 'not there', new_string: 'x' };
		const refusal = weakensTest('Edit', input, TEST, TEST);
		expect(refusal?.why).toBe('cannot be checked');
		expect(refusal?.reason).toContain('exactly');
	});
});
