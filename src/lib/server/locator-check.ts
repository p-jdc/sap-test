// The locator check of the planner and the generator: a tool that takes a UI5 control type and
// property values as data and answers how many controls of the page match. The agents of the app
// may not run code in the browser's process (`browser_run_code_unsafe` is refused), so they could
// not prove an SAP locator before writing it. Here the app writes the code: the mask in front of
// the MCP server (healer-mask.ts) offers the tool, and turns a call of it into one call of
// `browser_run_code_unsafe` with the code below, in which the model's values stand only as JSON
// texts. The model never sees or sends code.
import { z } from 'zod';

/** The tool's name at the MCP server, and as Claude Code names it. */
export const LOCATOR_CHECK = 'sap_locator_check';
export const LOCATOR_CHECK_TOOL = `mcp__playwright-test__${LOCATOR_CHECK}`;
const RUN_CODE = 'browser_run_code_unsafe';

/** How long a locator that matches nothing is tried again: a list may still be loading. */
const WAIT_MS = 3000;
/** Said when a locator is unique only because its other matches are hidden right now. */
const TWIN_HINT =
	"Unique only among the visible controls: the hidden matches belong to another page or step. While pages change, both can be visible for a moment, and an assertion on this locator then fails at once with a strict mode violation. Prefer a property that only this control has; otherwise let the test first wait for something that shows the change is over (the old page's control hidden), then use this locator.";
/** How many matches are described in the answer. */
const SHOWN = 5;

const input = z.strictObject({
	// The last part of the control's class name, as getByRoleUI5 takes it.
	controlType: z.string().regex(/^[A-Za-z_][\w.]{0,100}$/),
	properties: z
		.record(z.string().regex(/^[A-Za-z_]\w{0,60}$/), z.string().max(500))
		.refine((p) => Object.keys(p).length <= 10)
		.optional(),
	exact: z.boolean().optional(),
	visible: z.boolean().optional(),
	hasText: z.string().min(1).max(500).optional(),
	// The server's tools take a line on what the call is for; it goes on as it is.
	intent: z.string().max(300).optional()
});

/** What the tool list says about the tool. */
export const LOCATOR_CHECK_DEFINITION = {
	name: LOCATOR_CHECK,
	title: 'Check an SAP locator',
	description:
		'Counts the UI5 controls of the current page that page.getByRoleUI5(controlType, properties) matches, ' +
		'and describes the first of them. Use it before you write a locator into a test or a plan: a locator ' +
		'is good when exactly one control matches (or exactly one visible control, with visible: true). ' +
		'Changes nothing on the page. The answer also gives the locator as test code.',
	inputSchema: {
		type: 'object',
		properties: {
			controlType: {
				type: 'string',
				description:
					'The control type: the last part of the class name, e.g. "Button" for sap.m.Button.'
			},
			properties: {
				type: 'object',
				additionalProperties: { type: 'string' },
				description:
					'Property values of the control, e.g. { "text": "Save" }. A value matches as a part of the property and without regard to case, unless exact is true.'
			},
			exact: { type: 'boolean', description: 'Match the property values exactly.' },
			visible: {
				type: 'boolean',
				description: 'Count only visible controls: .filter({ visible: true }).'
			},
			hasText: {
				type: 'string',
				description: 'Count only controls that show this text: .filter({ hasText }).'
			},
			intent: { type: 'string', description: 'What the locator is for, in a few words.' }
		},
		required: ['controlType'],
		additionalProperties: false
	},
	annotations: { title: 'Check an SAP locator', readOnlyHint: true, openWorldHint: true }
} as const;

/**
 * The locator as a test would write it, and the code that counts its matches. Every value of the
 * model is a JSON text in it, which is a JavaScript literal: none can end a string or add code.
 */
export function locatorCheckCode(
	given: unknown
): { ok: true; locator: string; code: string; intent: string } | { ok: false; error: string } {
	const parsed = input.safeParse(given);
	if (!parsed.success)
		return {
			ok: false,
			error: `Not a locator this tool can check: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`
		};
	const { controlType, properties, exact, visible, hasText } = parsed.data;
	const args = [
		JSON.stringify(controlType),
		...(properties || exact ? [JSON.stringify(properties ?? {})] : []),
		...(exact ? ['{ exact: true }'] : [])
	];
	const base =
		`page.getByRoleUI5(${args.join(', ')})` +
		(hasText === undefined ? '' : `.filter({ hasText: ${JSON.stringify(hasText)} })`);
	const locator = base + (visible ? '.filter({ visible: true })' : '');
	const code = `async (page) => {
	const all = ${base};
	const locator = ${visible ? 'all.filter({ visible: true })' : 'all'};
	const until = Date.now() + ${WAIT_MS};
	let matches = await locator.count();
	while (matches === 0 && Date.now() < until) {
		await page.waitForTimeout(250);
		matches = await locator.count();
	}
	const first = [];
	for (const one of (await locator.all()).slice(0, ${SHOWN})) {
		const text = await one.innerText({ timeout: 1000 }).catch(() => '');
		first.push({ visible: await one.isVisible(), text: text.replace(/\\s+/g, ' ').trim().slice(0, 80) });
	}
	const visible = await all.filter({ visible: true }).count();
	const hidden = (await all.count()) - visible;
	const hint = ${JSON.stringify(visible ?? false)} && matches === 1 && hidden > 0 ? ${JSON.stringify(TWIN_HINT)} : undefined;
	return { locator: ${JSON.stringify(locator)}, matches, visible, hidden, first, hint };
}`;
	return { ok: true, locator, code, intent: parsed.data.intent ?? `Check the locator ${locator}` };
}

const request = z.looseObject({
	jsonrpc: z.literal('2.0'),
	id: z.union([z.string(), z.number()]),
	method: z.string(),
	params: z
		.looseObject({ name: z.string().optional(), arguments: z.unknown().optional() })
		.optional()
});
const toolList = z.looseObject({
	id: z.union([z.string(), z.number()]),
	result: z.looseObject({ tools: z.array(z.looseObject({ name: z.string() })) })
});

/**
 * Adds the tool to the conversation between Claude Code and the MCP server, line by line
 * (JSON-RPC over stdio). `fromClient` answers what goes on to the server, or what goes back to
 * the client at once; `fromServer` what goes on to the client.
 */
export function locatorCheckBridge() {
	/** The ids of the client's requests for the tool list that are not answered yet. */
	const lists = new Set<string | number>();
	return {
		fromClient(line: string): { toServer: string } | { toClient: string } {
			let message;
			try {
				message = request.safeParse(JSON.parse(line));
			} catch {
				return { toServer: line };
			}
			if (!message.success) return { toServer: line };
			const { id, method, params } = message.data;
			if (method === 'tools/list') lists.add(id);
			if (method !== 'tools/call' || params?.name !== LOCATOR_CHECK) return { toServer: line };
			const check = locatorCheckCode(params.arguments ?? {});
			if (!check.ok)
				return {
					toClient: JSON.stringify({
						jsonrpc: '2.0',
						id,
						result: { content: [{ type: 'text', text: check.error }], isError: true }
					})
				};
			return {
				toServer: JSON.stringify({
					...message.data,
					params: {
						...params,
						name: RUN_CODE,
						arguments: { code: check.code, intent: check.intent }
					}
				})
			};
		},
		fromServer(line: string): string {
			if (lists.size === 0) return line;
			let message;
			try {
				message = toolList.safeParse(JSON.parse(line));
			} catch {
				return line;
			}
			if (!message.success || !lists.delete(message.data.id)) return line;
			const { result } = message.data;
			// Without the tool the code would go to, there is nothing to offer.
			if (!result.tools.some((tool) => tool.name === RUN_CODE)) return line;
			return JSON.stringify({
				...message.data,
				result: { ...result, tools: [...result.tools, LOCATOR_CHECK_DEFINITION] }
			});
		}
	};
}

/**
 * What a check found, for the session's activity: the counts in the tool's answer, however the
 * answer wraps the text. Undefined when the answer holds none (the code failed).
 */
export function locatorCheckOutcome(response: unknown): string | undefined {
	const found = /\\*"matches\\*":(\d+),\\*"visible\\*":(\d+)/.exec(
		JSON.stringify(response ?? null)
	);
	if (!found) return undefined;
	const [, matches, visible] = found;
	return `${matches} ${matches === '1' ? 'match' : 'matches'}, ${visible} visible`;
}
