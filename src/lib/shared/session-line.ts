import { z } from 'zod';
import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';

/**
 * A line of what an AI assistant did in a session (planner.ts, healer.ts), as data: the session
 * keeps it next to its English line, and the page words it in the language of the person who reads
 * it. Names, addresses and errors from elsewhere stay as they came.
 */

/** What a tool call does, by the words for it (the catalogue's `server.session.tool`). */
type ToolDoes = keyof ReturnType<typeof texts>['server']['session']['tool'];
const isToolDoes = (value: unknown): value is ToolDoes =>
	typeof value === 'string' && Object.hasOwn(texts('en').server.session.tool, value);

/** A tool call: what it does, and on what (a path, or a name the page shows in quotes). */
export type ToolCall = { does: ToolDoes; subject?: string };

const toolCall = { does: z.custom<ToolDoes>(isToolDoes), subject: z.string().optional() };
const hosts = z.array(z.string());

const sessionLineSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('tool'), ...toolCall }),
	/** Refused by the app; the reason is what the assistant was told, in English. */
	z.object({ kind: z.literal('notAllowed'), ...toolCall, reason: z.string() }),
	z.object({ kind: z.literal('reaches'), hosts }),
	z.object({ kind: z.literal('internalHosts'), hosts }),
	z.object({ kind: z.literal('unresolvedHosts'), hosts }),
	z.object({ kind: z.literal('modelFailed'), error: z.string() }),
	z.object({ kind: z.literal('diffNotSaved'), error: z.string() }),
	z.object({ kind: z.literal('notWritten'), file: z.string() }),
	z.object({ kind: z.literal('testRan'), file: z.string(), outcome: z.enum(['passed', 'failed']) }),
	z.object({
		kind: z.literal('locatorChecked'),
		locator: z.string().optional(),
		matches: z.number().optional(),
		visible: z.number().optional()
	}),
	z.object({ kind: z.literal('checkFailed'), error: z.string() }),
	z.object({ kind: z.literal('staticSkipped'), file: z.string(), why: z.string() }),
	z.object({ kind: z.literal('staticClean'), file: z.string() }),
	z.object({ kind: z.literal('staticFound'), file: z.string(), n: z.number() }),
	z.object({ kind: z.literal('canFailUnknown'), file: z.string(), why: z.string() }),
	z.object({ kind: z.literal('canFail'), file: z.string(), line: z.number() }),
	z.object({ kind: z.literal('cannotFail'), file: z.string(), line: z.number() })
]);

export type SessionLine = z.infer<typeof sessionLineSchema>;

/** The fields that say what a line is, not what it names: never masked. */
const FIXED = new Set(['kind', 'does', 'outcome']);

/**
 * A line with the passwords masked in what it names (paths, names, errors), not in what it is: a
 * short password such as `test` would otherwise change `testRan`. Undefined when the masked line
 * is no line any more; the session then keeps no lines, and the page shows the English ones.
 */
export function maskedLine(line: SessionLine, mask: <T>(value: T) => T): SessionLine | undefined {
	const fixed = Object.fromEntries(Object.entries(line).filter(([key]) => FIXED.has(key)));
	const read = sessionLineSchema.safeParse({ ...mask(line), ...fixed });
	return read.success ? read.data : undefined;
}

/**
 * The lines of a saved session. When one cannot be read (of a kind this version does not know),
 * none are used: the page then shows the English lines, which always match.
 */
export const sessionLinesSchema = z
	.array(z.unknown())
	.optional()
	.transform((lines) => {
		const read = z.array(sessionLineSchema).safeParse(lines);
		return read.success ? read.data : undefined;
	});

/** Why a session ended without a report, when the app says so itself. */
const sessionProblemSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('appStopped') }),
	z.object({ kind: z.literal('providerError') }),
	z.object({ kind: z.literal('budget'), usd: z.number(), setting: z.string() }),
	z.object({ kind: z.literal('turns'), max: z.number() }),
	z.object({ kind: z.literal('stoppedWithError') })
]);

export type SessionProblem = z.infer<typeof sessionProblemSchema>;

export const sessionProblemOptional = z
	.unknown()
	.optional()
	.transform((problem) => {
		const read = sessionProblemSchema.safeParse(problem);
		return read.success ? read.data : undefined;
	});

/** A tool call in words: `Reads sap-tests/tests/a.spec.ts`, `Clicks “Save”`. */
export function toolCallText(call: ToolCall, lang: Lang = 'en'): string {
	// oxlint-disable-next-line secure-coding/detect-object-injection -- `does` is one of the catalogue's own keys
	return texts(lang).server.session.tool[call.does](call.subject);
}

/** One line in the person's language. Results of a step are indented under it, as in English. */
export function sessionLineText(line: SessionLine, lang: Lang = 'en'): string {
	const t = texts(lang).server.session;
	switch (line.kind) {
		case 'tool':
			return toolCallText(line, lang);
		case 'notAllowed':
			return t.notAllowed(toolCallText(line, lang), line.reason);
		case 'reaches':
			return line.hosts.length > 0 ? t.reaches(line.hosts.join(', ')) : t.reachesNone;
		case 'internalHosts':
			return t.internalHosts(line.hosts.join(', '));
		case 'unresolvedHosts':
			return t.unresolvedHosts(line.hosts.join(', '));
		case 'modelFailed':
			return t.modelFailed(line.error);
		case 'diffNotSaved':
			return t.diffNotSaved(line.error);
		case 'notWritten':
			return t.notWritten(line.file);
		case 'testRan':
			return `  ${line.file}: ${t.outcome[line.outcome]}`;
		case 'locatorChecked':
			return `  ${line.locator ?? t.locator}: ${
				line.matches === undefined ? t.noAnswer : t.matches(line.matches, line.visible ?? 0)
			}`;
		case 'checkFailed':
			return `  ${t.checkFailed(line.error)}`;
		case 'staticSkipped':
			return `  ${line.file}: ${t.staticSkipped(line.why)}`;
		case 'staticClean':
			return `  ${line.file}: ${t.staticClean}`;
		case 'staticFound':
			return `  ${line.file}: ${t.staticFound(line.n)}`;
		case 'canFailUnknown':
			return `  ${line.file}: ${t.canFailUnknown(line.why)}`;
		case 'canFail':
			return `  ${line.file}: ${t.canFail(line.line)}`;
		case 'cannotFail':
			return `  ${line.file}: ${t.cannotFail(line.line)}`;
	}
	// Only for a line the schema let through and this switch lacks: none.
	throw new Error('A session line of an unknown kind.');
}

/** Why the session ended, in the person's language. `who` is the assistant of the session. */
export function sessionProblemText(
	problem: SessionProblem,
	who: 'planner' | 'generator' | 'healer',
	lang: Lang = 'en'
): string {
	const t = texts(lang).server.session.problem;
	switch (problem.kind) {
		case 'appStopped':
			return t.appStopped;
		case 'providerError':
			return t.providerError;
		case 'budget':
			return t.budget(problem.usd, problem.setting);
		case 'turns':
			return t.turns(problem.max);
		case 'stoppedWithError':
			return t.stoppedWithError(who);
	}
	throw new Error('A session problem of an unknown kind.');
}

/**
 * The activity and the error of a session in the person's language, from the data kept next to
 * the English: a session saved before that data, or one whose data cannot be read, stays English.
 */
export function sessionInLanguage<
	S extends { activity: string[]; lines?: SessionLine[]; error?: string; problem?: SessionProblem }
>(state: S, who: 'planner' | 'generator' | 'healer', lang: Lang): Omit<S, 'lines' | 'problem'> {
	const { lines, problem, ...rest } = state;
	return {
		...rest,
		activity:
			lines && lines.length === state.activity.length
				? lines.map((line) => sessionLineText(line, lang))
				: state.activity,
		...(problem ? { error: sessionProblemText(problem, who, lang) } : {})
	};
}
