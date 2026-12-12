import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
	LOCATOR_CHECK,
	LOCATOR_CHECK_DEFINITION,
	locatorCheckBridge,
	locatorCheckCode,
	locatorCheckOutcome
} from './locator-check.js';

/** Runs the code of a check against a stand-in for the page; the answer as the tool hands it on. */
async function ran(code: string, context: vm.Context): Promise<unknown> {
	const text: unknown = await vm.runInContext(
		`(${code})(page).then((result) => JSON.stringify(result))`,
		context
	);
	return JSON.parse(z.string().parse(text));
}

const checked = (given: unknown) => {
	const check = locatorCheckCode(given);
	if (!check.ok) throw new Error(check.error);
	return check;
};

describe('locatorCheckCode', () => {
	test('writes the locator as a test would', () => {
		expect(checked({ controlType: 'Button' }).locator).toBe('page.getByRoleUI5("Button")');
		expect(checked({ controlType: 'Button', properties: { text: 'Save' } }).locator).toBe(
			'page.getByRoleUI5("Button", {"text":"Save"})'
		);
		expect(
			checked({
				controlType: 'Title',
				properties: { text: 'Cart' },
				exact: true,
				visible: true,
				hasText: 'Cart'
			}).locator
		).toBe(
			'page.getByRoleUI5("Title", {"text":"Cart"}, { exact: true }).filter({ hasText: "Cart" }).filter({ visible: true })'
		);
		expect(checked({ controlType: 'Title', exact: true }).locator).toBe(
			'page.getByRoleUI5("Title", {}, { exact: true })'
		);
	});

	test('refuses what is no control type, no property name or no text', () => {
		for (const given of [
			{},
			{ controlType: `Button'); process.exit(1); ('` },
			{ controlType: 'Button', properties: { 'text"]': 'x' } },
			{ controlType: 'Button', properties: { text: 1 } },
			{ controlType: 'Button', code: 'page.close()' },
			{ controlType: 'Button', hasText: { source: 'x' } },
			'page.close()'
		])
			expect(locatorCheckCode(given)).toHaveProperty('ok', false);
	});

	// The values a model sends stay values: run against a page that records what it is asked.
	test('keeps every value of the model inside a text of the code', async () => {
		const hostile = `"}); globalThis.escaped = true; ({"a":"\\\n </script>\${globalThis.escaped = true}\``;
		const { code } = checked({
			controlType: 'Button',
			properties: { text: hostile },
			hasText: hostile
		});
		const asked: unknown[] = [];
		const locator = {
			filter: (how: unknown) => {
				asked.push(how);
				return locator;
			},
			count: () => Promise.resolve(1),
			all: () => Promise.resolve([locator]),
			innerText: () => Promise.resolve('  Save \n now '),
			isVisible: () => Promise.resolve(true)
		};
		const page = {
			getByRoleUI5: (...args: unknown[]) => {
				asked.push(args);
				return locator;
			},
			waitForTimeout: () => Promise.resolve()
		};
		const context = vm.createContext({ page });
		const result = await ran(code, context);
		expect(vm.runInContext('globalThis.escaped', context)).toBeUndefined();
		expect(asked[0]).toEqual(['Button', { text: hostile }]);
		expect(asked[1]).toEqual({ hasText: hostile });
		expect(result).toMatchObject({
			matches: 1,
			visible: 1,
			hidden: 0,
			first: [{ visible: true, text: 'Save now' }]
		});
		expect(result).not.toHaveProperty('hint');
	});
});

const call = (name: string, args: unknown, id = 7) =>
	JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const listed = z.object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) });
const names = (line: string) => listed.parse(JSON.parse(line)).result.tools.map((t) => t.name);
/** What the bridge sent, to the server or back to the client, as an object. */
const sentTo = (sent: object, where: 'toServer' | 'toClient'): unknown =>
	JSON.parse(z.object({ [where]: z.string() }).parse(sent)[where] ?? '');

describe('locatorCheckBridge', () => {
	test('adds the tool to the list the client asked for, and to no other answer', () => {
		const bridge = locatorCheckBridge();
		const list = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
		expect(bridge.fromClient(list)).toEqual({ toServer: list });
		const other = JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [] } });
		expect(bridge.fromServer(other)).toBe(other);
		const answer = JSON.stringify({
			jsonrpc: '2.0',
			id: 1,
			result: { tools: [{ name: 'browser_click' }, { name: 'browser_run_code_unsafe' }] }
		});
		expect(names(bridge.fromServer(answer))).toEqual([
			'browser_click',
			'browser_run_code_unsafe',
			LOCATOR_CHECK
		]);
		// Answered: the same id again is not a list any more.
		expect(bridge.fromServer(answer)).toBe(answer);
	});

	test('offers nothing when the server cannot run the code', () => {
		const bridge = locatorCheckBridge();
		bridge.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
		const answer = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'x' }] } });
		expect(bridge.fromServer(answer)).toBe(answer);
	});

	test('sends a call on as code the app wrote, under the same id', () => {
		const bridge = locatorCheckBridge();
		const sent = bridge.fromClient(call(LOCATOR_CHECK, { controlType: 'Button' }));
		expect(sentTo(sent, 'toServer')).toEqual({
			jsonrpc: '2.0',
			id: 7,
			method: 'tools/call',
			params: {
				name: 'browser_run_code_unsafe',
				arguments: {
					code: checked({ controlType: 'Button' }).code,
					intent: 'Check the locator page.getByRoleUI5("Button")'
				}
			}
		});
	});

	test('answers a call it cannot check itself, and sends nothing to the server', () => {
		const bridge = locatorCheckBridge();
		const sent = bridge.fromClient(call(LOCATOR_CHECK, { controlType: 'Button', code: 'x' }));
		expect(sent).not.toHaveProperty('toServer');
		expect(sentTo(sent, 'toClient')).toMatchObject({
			id: 7,
			result: { isError: true }
		});
	});

	test('leaves every other message as it is', () => {
		const bridge = locatorCheckBridge();
		const click = call('browser_click', { element: 'Save' });
		expect(bridge.fromClient(click)).toEqual({ toServer: click });
		expect(bridge.fromClient('not json')).toEqual({ toServer: 'not json' });
		const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
		expect(bridge.fromClient(note)).toEqual({ toServer: note });
	});

	test('describes its input as data only', () => {
		expect(Object.keys(LOCATOR_CHECK_DEFINITION.inputSchema.properties)).toEqual([
			'controlType',
			'properties',
			'exact',
			'visible',
			'hasText',
			'intent'
		]);
	});
});

describe('locatorCheckOutcome', () => {
	test('reads the counts out of the answer of the tool', () => {
		const text = `### Result\n${JSON.stringify(JSON.stringify({ locator: 'x', matches: 1, visible: 0, first: [] }))}`;
		expect(locatorCheckOutcome([{ type: 'text', text }])).toEqual({ matches: 1, visible: 0 });
		expect(locatorCheckOutcome({ content: '{"locator":"x","matches":4,"visible":2}' })).toEqual({
			matches: 4,
			visible: 2
		});
	});

	test('is undefined for an answer without counts', () => {
		expect(locatorCheckOutcome([{ type: 'text', text: '### Error\nTypeError' }])).toBeUndefined();
		expect(locatorCheckOutcome(null)).toBeUndefined();
	});
});

/**
 * The answer on a page with `visible` visible and `hidden` hidden controls for every locator, as
 * the tool hands it on: as JSON.
 */
function found(given: unknown, visible: number, hidden: number): Promise<unknown> {
	const locator = (count: number): object => ({
		filter: () => locator(visible),
		count: () => Promise.resolve(count),
		all: () => Promise.resolve([])
	});
	const page = {
		getByRoleUI5: () => locator(visible + hidden),
		waitForTimeout: () => Promise.resolve()
	};
	return ran(checked(given).code, vm.createContext({ page }));
}

describe('the answer of a check', () => {
	test('warns when a locator is unique only while its twins are hidden', async () => {
		const twin = await found({ controlType: 'ObjectNumber', visible: true }, 1, 1);
		expect(twin).toMatchObject({ matches: 1, visible: 1, hidden: 1 });
		expect(twin).toHaveProperty('hint', expect.stringContaining('strict mode violation'));
	});

	test('does not warn for a locator that is unique, or not unique', async () => {
		expect(await found({ controlType: 'Button', visible: true }, 1, 0)).not.toHaveProperty('hint');
		expect(await found({ controlType: 'Button', visible: true }, 2, 1)).not.toHaveProperty('hint');
		expect(await found({ controlType: 'Button' }, 1, 1)).toMatchObject({ matches: 2, hidden: 1 });
	});
});
