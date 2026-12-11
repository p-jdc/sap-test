import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileAfterChange, lostAssertions, weakensTest } from './healer-assertions.js';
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
			"await expect(page.getByRoleUI5('ObjectNumber', { key: 'total' })).toHaveText('230.00', { timeout: 10_000 });",
			"await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled();"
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
		const reason = weakensTest('Edit', input, TEST, TEST);
		expect(reason).toContain("toHaveText('230.00'");
		expect(reason).toContain('report it');
	});

	it('compares with the file before the healer, not with its own earlier change', () => {
		const earlier = change("toHaveText('230.00'", "toHaveText('231.00'");
		const input = { old_string: "key: 'processor' }", new_string: "key: 'processorInfo' }" };
		expect(weakensTest('Edit', input, TEST, earlier)).toContain("toHaveText('230.00'");
	});

	it('refuses a change it cannot apply, and says to give the text exactly', () => {
		const input = { old_string: 'not there', new_string: 'x' };
		expect(weakensTest('Edit', input, TEST, TEST)).toContain('exactly');
	});
});
