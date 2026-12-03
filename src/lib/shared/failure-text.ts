import { overlaySteps } from './flow-overlay';
import { describeStep, targetText } from './step-text';
import type { FlowStep, RunTest, SpecTest } from './types';

// Playwright's error messages, as of 1.63, in words for a person who does not read code. Every
// value in a sentence comes from the error message, which the server has already cleared of
// passwords; the failed step only names the control. A message no template fits gives undefined,
// and the page then shows what it showed before.

const quote = (text: string) => `“${text}”`;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A value longer than this is cut: a sentence is read, not searched. */
const MAX_VALUE = 160;

const ANSI = new RegExp(String.raw`${String.fromCodePoint(27)}\[[0-9;]*m`, 'g');

/** `"Fill all fields"` → `“Fill all fields”`; anything unquoted (3, visible, /re/) as it is. */
function shown(raw: string): string {
	let text = raw;
	if (/^".*"$/s.test(raw)) {
		try {
			text = String(JSON.parse(raw));
		} catch {
			text = raw.slice(1, -1);
		}
		if (text.length > MAX_VALUE) text = `${text.slice(0, MAX_VALUE)}…`;
		return quote(text);
	}
	return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}…` : text;
}

/** What a state Playwright names means on the screen. */
const STATES: Record<string, string> = {
	visible: 'shown',
	hidden: 'not shown',
	checked: 'ticked',
	unchecked: 'not ticked',
	enabled: 'ready to use',
	disabled: 'greyed out',
	editable: 'open for input',
	readOnly: 'read-only',
	focused: 'selected',
	inactive: 'not selected',
	empty: 'empty',
	attached: 'on the page',
	detached: 'not on the page'
};
const state = (word: string) => STATES[word] ?? word;

/** Locator calls of the error message that name the control the way a person sees it. */
const NAMING = /^(?:getByRole|getByLabel|getByText|getByPlaceholder|getByTitle|getByRoleUI5)\(/;

/**
 * The control a failure is about: as the failed step names it, else as the message's locator does,
 * else undefined.
 */
function targetOf(step: FlowStep | undefined, locator: string | undefined): string | undefined {
	if (step?.locator && (step.kind === 'assert' || step.kind === 'action')) {
		const named = targetText(step.locator);
		if (named) return named;
	}
	if (locator && NAMING.test(locator)) return targetText({ kind: 'role', display: locator });
	return undefined;
}

const ELEMENT = 'the element';

const line = (message: string, label: RegExp) =>
	new RegExp(String.raw`^${label.source}:[ \t]*(.*)$`, 'm').exec(message)?.[1]?.trim();

const times = (n: string) => (n === '1' ? 'once' : `${n} times`);

/** A failed check of something on the page: `expect(locator)` and `expect(page)`. */
function checkText(message: string, step: FlowStep | undefined): string | undefined {
	const head = /expect\((?<on>locator|page|received)\)\.(?<not>not\.)?(?<matcher>\w+)\(/.exec(
		message
	)?.groups;
	if (!head) return undefined;
	const { on, matcher = '' } = head;
	const negated = !!head.not;
	const expectedRaw = line(message, /Expected(?: string| substring| pattern)?/);
	const receivedRaw = line(message, /Received(?: string)?/);
	const pattern = /^Expected pattern:/m.test(message);
	const expected = expectedRaw?.replace(/^not /, '');
	const target = targetOf(step, line(message, /Locator/)) ?? ELEMENT;

	if (on === 'received') {
		// A value the test read or computed. A diff of two objects has no single line to quote.
		if (expected === undefined || receivedRaw === undefined) return undefined;
		return negated
			? `The test read ${shown(receivedRaw)}, which is exactly what it must not be.`
			: `The test expected ${shown(expected)}, but got ${shown(receivedRaw)}.`;
	}
	if (on === 'page') {
		if (receivedRaw === undefined) return undefined;
		if (matcher === 'toHaveURL') {
			return negated
				? `The page did not change: its address was still ${shown(receivedRaw)}.`
				: `The expected page did not open. The address was ${shown(receivedRaw)}.`;
		}
		if (matcher === 'toHaveTitle' && expected !== undefined) {
			const was = receivedRaw === '""' ? 'it was empty' : `it was ${shown(receivedRaw)}`;
			return negated
				? `Expected the page title not to be ${shown(expected)}, but it was.`
				: `Expected the page title to be ${shown(expected)}, but ${was}.`;
		}
		return undefined;
	}

	if (message.includes('element(s) not found')) {
		return matcher === 'toBeVisible' || matcher === 'toBeAttached'
			? sentence(`${target} did not appear.`)
			: sentence(`${target} did not appear, so it could not be checked.`);
	}
	if (expected === undefined || receivedRaw === undefined) return undefined;
	const received = shown(receivedRaw);
	const empty = receivedRaw === '""';

	if (matcher === 'toHaveText' || matcher === 'toContainText') {
		const verb = pattern ? 'match the pattern' : matcher === 'toHaveText' ? 'say' : 'contain';
		if (negated) return `Expected ${target} not to ${verb} ${shown(expected)}, but it did.`;
		const said = empty ? 'it was empty' : `it said ${received}`;
		return `Expected ${target} to ${verb} ${shown(expected)}, but ${said}.`;
	}
	if (matcher === 'toHaveValue') {
		if (negated) return `Expected ${target} not to have the value ${shown(expected)}, but it did.`;
		const had = empty ? 'it was empty' : `it had ${received}`;
		return pattern
			? `Expected the value of ${target} to match the pattern ${shown(expected)}, but ${had}.`
			: `Expected ${target} to have the value ${shown(expected)}, but ${had}.`;
	}
	if (matcher === 'toHaveCount') {
		return negated
			? `Expected ${target} not to appear ${times(expected)}, but it did.`
			: `Expected ${target} to appear ${times(expected)}, but it appeared ${times(receivedRaw)}.`;
	}
	if (/^toBe[A-Z]/.test(matcher) && /^[A-Za-z]+$/.test(expected)) {
		return negated
			? `Expected ${target} not to be ${state(expected)}, but it was.`
			: `Expected ${target} to be ${state(expected)}, but it was ${state(receivedRaw)}.`;
	}
	return undefined;
}

/** Why the browser could not open a page, by the start of Chromium's error name. */
const NET: [RegExp, string][] = [
	[/^ERR_NAME_NOT_RESOLVED/, 'the address was not found'],
	[/^ERR_(?:CONNECTION|ADDRESS|TIMED_OUT|EMPTY_RESPONSE)/, 'the system did not answer'],
	[/^ERR_(?:CERT|SSL)/, 'its certificate was not accepted'],
	[/^ERR_INTERNET_DISCONNECTED/, 'this computer has no network connection']
];

function host(address: string | undefined): string {
	if (!address) return 'The page';
	try {
		return `The page on ${new URL(address).host}`;
	} catch {
		return 'The page';
	}
}

/** A step that could not be done: opening a page, or clicking, filling and so on. */
function actionText(message: string, step: FlowStep | undefined): string | undefined {
	const goto =
		/page\.goto: (?:net::(?<net>ERR_\w+) at (?<at>\S+)|(?:Test timeout of|Timeout) (?<ms>\d+)ms exceeded)/.exec(
			message
		)?.groups;
	if (goto) {
		const address = goto.at ?? /navigating to "([^"]+)"/.exec(message)?.[1];
		if (goto.ms) return `${host(address)} took too long to open.`;
		const why = NET.find(([name]) => name.test(goto.net ?? ''))?.[1];
		return `${host(address)} could not be opened${why ? `: ${why}` : ''}.`;
	}

	const waiting = /^\s*- waiting for (.+)$/m.exec(message)?.[1];
	const target = targetOf(step, waiting) ?? ELEMENT;
	const several = /strict mode violation: .* resolved to (\d+) elements/.exec(message)?.[1];
	if (several) {
		return sentence(
			`${target} is on the screen ${several} times, so the test could not tell which one is meant.`
		);
	}
	// Without a time limit of its own, a step waits until the test's limit: "Test timeout of …".
	if (!/(?:locator|frame|page)\.\w+: (?:Test timeout of|Timeout) \d+ms exceeded/.test(message))
		return undefined;
	if (!message.includes('locator resolved to')) {
		return sentence(`${target} did not appear, so the step could not be done.`);
	}
	if (message.includes('element is not enabled')) {
		return sentence(`${target} was greyed out, so the step could not be done.`);
	}
	if (message.includes('intercepts pointer events')) {
		return sentence(`${target} was covered by something else on the screen.`);
	}
	if (message.includes('element is not visible')) {
		return sentence(`${target} was on the page but not shown, so the step could not be done.`);
	}
	return sentence(`${target} was there, but the step could not be done in time.`);
}

/**
 * Why a test or step failed, as one sentence, from Playwright's error message. `step` is the step
 * that failed, where it is known: it names the control better than the message can.
 */
export function describeFailure(error: string | undefined, step?: FlowStep): string | undefined {
	if (!error) return undefined;
	const message = error.replaceAll(ANSI, '');
	const check = checkText(message, step);
	if (check) return check;
	// Before the action templates: Playwright adds the action it was waiting on to this message.
	const limit = /^Test timeout of (\d+)ms exceeded/.exec(message)?.[1];
	if (limit) {
		const seconds = Math.round(Number(limit) / 1000);
		const allowed = seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${seconds} seconds`;
		return `The test took longer than the ${allowed} it is allowed and was stopped.`;
	}
	return actionText(message, step);
}

export interface Failure {
	/** The id of the step that failed. */
	stepId?: string;
	/** The step that failed, as a sentence. */
	step?: string;
	/** Why, as a sentence. */
	why?: string;
}

const within = (line: number | undefined, step: FlowStep) =>
	line !== undefined && line >= step.line && line <= step.endLine;

/**
 * Whether the run itself says this step failed: the error or a failed or unfinished call lies on
 * its lines. The overlay also marks a step when nothing says which one failed (an error from a
 * hook or a fixture, a live run whose steps have not arrived), and that step is a guess.
 */
function reported(step: FlowStep, run: RunTest): boolean {
	if (run.error?.file === run.file && within(run.error.line, step)) return true;
	return run.steps.some(
		(rs) =>
			(rs.error !== undefined || rs.duration === undefined) &&
			// Calls from a helper file carry no spec file; they belong to a helper step.
			(rs.file === run.file
				? within(rs.line, step)
				: rs.file === undefined && step.kind === 'helper')
	);
}

const LITERALS = /(['"`])((?:\\.|(?!\1).)*?)\1/g;
const literals = (code: string) => [...code.matchAll(LITERALS)].map((m) => m[2]);

/**
 * Whether the error can be about this step: it names the same check or action, and where both
 * name the control with the same texts, the same control. A run is matched to the test file as it
 * is now, so after the file changed a line can be another step than the one that failed.
 */
function agrees(step: FlowStep, error: string): boolean {
	if (step.kind !== 'assert' && step.kind !== 'action' && step.kind !== 'navigate') return true;
	const message = error.replaceAll(ANSI, '');
	const check = /expect\((?:locator|page|received)\)\.(?<matcher>(?:not\.)?\w+)\(/.exec(message)
		?.groups?.matcher;
	const action = /(?:locator|frame|page)\.(?<method>\w+): /.exec(message)?.groups?.method;
	if (check) {
		if (step.kind !== 'assert' || step.action !== check) return false;
	} else if (action) {
		const same = action === 'goto' ? step.kind === 'navigate' : step.action === action;
		if (!same) return false;
	}
	const named = line(message, /Locator/) ?? /^\s*- waiting for (.+)$/m.exec(message)?.[1];
	if (!named || !step.locator || !NAMING.test(named) || !NAMING.test(step.locator.display))
		return true;
	// A variable in the step's locator leaves fewer texts to compare; then nothing is concluded.
	const [mine, theirs] = [literals(step.locator.display), literals(named)];
	return mine.length !== theirs.length || mine.every((text, i) => text === theirs[i]);
}

/**
 * The failed step of a run's test and why it failed, in words. `test` is the parsed test the run
 * result belongs to; without it only the error message speaks.
 */
export function failureOf(test: SpecTest | undefined, runTest: RunTest): Failure {
	if (!runTest.error) return {};
	if (!test) return { why: describeFailure(runTest.error.message) };
	const overlay = overlaySteps(test.steps, runTest);
	// A group (test.step) fails with the step inside it; the last failed step is the innermost.
	const marked = test.steps.findLast((s) => overlay[s.id]?.status === 'failed');
	const { message } = runTest.error;
	const stepError = overlay[marked?.id ?? '']?.error;
	// The step is named, and names the control, only where the run and the message both point at it.
	const failed =
		marked && reported(marked, runTest) && agrees(marked, stepError ?? message)
			? marked
			: undefined;
	return {
		stepId: failed?.id,
		step: failed ? describeStep(failed) : undefined,
		// A step that waited until the test's time ran out may say less than the test's own error.
		why: describeFailure(stepError, failed) ?? describeFailure(message, failed)
	};
}
