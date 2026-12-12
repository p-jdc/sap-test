// Time limits for two browser tools that the MCP server of Playwright's test agents lets run
// without any. A wait for a text that never appears (a typo, another language, a page that failed
// to load), and a script in the page that never ends (one that awaits a promise or an event that
// does not come), leave the call unanswered and the session stuck until someone stops it. The
// server's own setting for this (PLAYWRIGHT_MCP_TIMEOUT_ACTION) has no effect there. The server
// goes on answering other calls meanwhile, so the mask in front of it (healer-mask.ts) answers the
// call itself when the limit is over and drops the server's answer, should one come.
import { z } from 'zod';

const WAIT_TOOL = 'browser_wait_for';
/** How long a text may take to appear or disappear, in milliseconds. */
export const WAIT_LIMIT_MS = 30_000;
/** The server waits a given time first, at most this long (its own limit), in seconds. */
const SERVER_TIME_CAP_S = 30;
const EVALUATE_TOOL = 'browser_evaluate';
/** How long a script in the page may run, in milliseconds. */
export const EVALUATE_LIMIT_MS = 30_000;

const call = z.looseObject({
	id: z.union([z.string(), z.number()]),
	method: z.literal('tools/call'),
	params: z.looseObject({
		name: z.literal(WAIT_TOOL),
		arguments: z
			.looseObject({
				time: z.number().optional(),
				text: z.string().optional(),
				textGone: z.string().optional()
			})
			.optional()
	})
});
const evaluate = z.looseObject({
	id: z.union([z.string(), z.number()]),
	method: z.literal('tools/call'),
	params: z.looseObject({ name: z.literal(EVALUATE_TOOL) })
});
/** An answer of the server. A request of the server has an id too, from a number space of its own. */
const answer = z.looseObject({
	id: z.union([z.string(), z.number()]),
	method: z.undefined().optional()
});

function parsed(line: string): unknown {
	try {
		return JSON.parse(line);
	} catch {
		return undefined;
	}
}

/**
 * Watches the conversation between Claude Code and the MCP server, line by line (JSON-RPC over
 * stdio). `fromClient` sees every line of the client; `fromServer` says whether a line of the
 * server still goes on to the client. `toClient` gets the answer for a wait that ran out.
 */
export function waitLimit(
	toClient: (line: string) => void,
	limitMs = WAIT_LIMIT_MS,
	evaluateLimitMs = EVALUATE_LIMIT_MS
) {
	const open = new Map<string | number, ReturnType<typeof setTimeout>>();
	/** Calls answered here: the server's late answer must not reach the client as a second one. */
	const answered = new Set<string | number>();
	/** After `ms`, the call is answered here with an error that says `text`. */
	const giveUp = (id: string | number, ms: number, text: string) => {
		const timer = setTimeout(() => {
			open.delete(id);
			answered.add(id);
			toClient(
				JSON.stringify({
					jsonrpc: '2.0',
					id,
					result: { content: [{ type: 'text', text }], isError: true }
				})
			);
		}, ms);
		// The limit must not keep the mask alive once the server is gone.
		timer.unref();
		open.set(id, timer);
	};
	return {
		fromClient(line: string): void {
			const json = parsed(line);
			const script = evaluate.safeParse(json);
			if (script.success) {
				giveUp(
					script.data.id,
					evaluateLimitMs,
					`The script did not end within ${String(evaluateLimitMs / 1000)} seconds and was given up. A script that awaits something that does not come (a promise, an event, a control that is not there) never ends, and waiting for the page this way does not work. Read what the page holds now, look at it with browser_snapshot, or wait for a text it shows with browser_wait_for.`
				);
				return;
			}
			const message = call.safeParse(json);
			if (!message.success) return;
			const { time, text, textGone } = message.data.params.arguments ?? {};
			// A wait for a time alone ends by itself: the server caps it.
			if (!text && !textGone) return;
			const { id } = message.data;
			const before = Math.min(Math.max(time ?? 0, 0), SERVER_TIME_CAP_S) * 1000;
			// With both, the server waits for one after the other: which one it is at is not known here.
			let what = `The text ${JSON.stringify(text)} did not appear`;
			if (textGone) what = `The text ${JSON.stringify(textGone)} was still on the page`;
			if (text && textGone)
				what = `Either the text ${JSON.stringify(textGone)} was still on the page or the text ${JSON.stringify(text)} did not appear`;
			giveUp(
				id,
				before + limitMs,
				`${what} after ${String(limitMs / 1000)} seconds; the wait was given up. Look at the page (browser_snapshot) and wait for a text that it shows, exactly as it shows it.`
			);
		},
		/** False for the server's answer to a call that was already answered here. */
		fromServer(line: string): boolean {
			if (open.size === 0 && answered.size === 0) return true;
			const message = answer.safeParse(parsed(line));
			if (!message.success) return true;
			const { id } = message.data;
			const timer = open.get(id);
			if (timer) {
				clearTimeout(timer);
				open.delete(id);
			}
			return !answered.delete(id);
		}
	};
}
