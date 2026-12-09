import { randomBytes } from 'node:crypto';
import { relative } from 'node:path';
import { z } from 'zod';
import { SETUP_DIR, TESTS_DIR, toPosix, within } from './paths.js';
import type { Attachment, LiveView, RunState, RunStatus, RunTest } from '#lib/shared/types.js';

/** Starts a reporter event line in the Playwright process's stdout; the run's token follows. */
export const PREFIX = '@@pwlive@@';

/**
 * The environment variable that hands the run's token to reporter/live-reporter.ts, which removes
 * it from the environment before a test file is loaded.
 */
export const TOKEN_VARIABLE = 'PW_LIVE_TOKEN';

/** A token for one run: only lines that carry it are reporter events. */
export const newEventToken = () => randomBytes(24).toString('hex');

/**
 * What a reporter event line of the run with this token starts with. Data a test prints can be
 * any line; without the token it is output, not an event. A test that sets out to find the token
 * is not kept from it: it runs as the same user (live-reporter.ts).
 */
export const eventPrefix = (token: string) => `${PREFIX}${token}@@`;

// Strips terminal colour codes from Playwright output; matching ESC is the point.
// oxlint-disable-next-line no-control-regex
export const ANSI = /\u001B\[[0-9;?]*[A-Za-z]/g;

function specRel(file: string | undefined): string | undefined {
	if (!file) return undefined;
	const rel = relative(TESTS_DIR, file);
	return rel.startsWith('..') ? undefined : toPosix(rel);
}

/** A sign-in from sap-tests/setup, which Playwright runs as a test before the tests that need it. */
function isSetup(file: string): boolean {
	return within(SETUP_DIR, relative(SETUP_DIR, file)) !== null;
}

/** The most tests one run lists, and the most steps kept for one test. */
const MAX_TESTS = 50_000;
export const MAX_STEPS = 5000;

/** A text of the reporter, cut at `max` characters: a long one is shortened, not refused. */
const text = (max: number) =>
	z.string().transform((s) => (s.length > max ? s.slice(0, max) + ' …' : s));
const Id = z.string().min(1).max(200);
const Loc = z.object({ file: z.string().max(4000), line: z.number(), column: z.number() });
const ReporterError = z.object({
	message: text(100_000),
	stack: text(100_000).optional(),
	location: Loc.optional()
});
const Status = z.enum(['passed', 'failed', 'timedOut', 'skipped', 'interrupted']);

/** Line protocol of reporter/live-reporter.ts (one JSON object per event line, see eventPrefix). */
const ReporterEventSchema = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('begin'),
		rootDir: z.string().max(4000),
		tests: z
			.array(
				z.object({
					id: Id,
					title: text(2000),
					titlePath: z.array(text(2000)).max(50),
					location: Loc.optional()
				})
			)
			.max(MAX_TESTS)
	}),
	z.object({
		type: z.literal('testBegin'),
		testId: Id,
		retry: z.number(),
		startTime: z.string().max(100)
	}),
	z.object({
		type: z.literal('stepBegin'),
		testId: Id,
		stepId: Id,
		parentId: Id.optional(),
		title: text(2000),
		category: z.string().max(100),
		location: Loc.optional(),
		startTime: z.string().max(100)
	}),
	z.object({
		type: z.literal('stepEnd'),
		testId: Id,
		stepId: Id,
		duration: z.number(),
		error: ReporterError.optional()
	}),
	z.object({
		type: z.literal('testEnd'),
		testId: Id,
		status: Status,
		expectedStatus: Status,
		duration: z.number(),
		retry: z.number(),
		error: ReporterError.optional(),
		skip: z.object({ kind: z.enum(['skip', 'fixme']), reason: text(2000).optional() }).optional(),
		attachments: z
			.array(
				z.object({ name: text(500), contentType: z.string().max(200), path: z.string().max(4000) })
			)
			.max(1000)
	}),
	z.object({ type: z.literal('end'), status: z.string().max(50), duration: z.number() })
]);

export type ReporterEvent = z.infer<typeof ReporterEventSchema>;

/**
 * The reporter event in one line of the run's output, or undefined when the line is not one: it
 * does not start with this run's prefix, is no JSON, or does not have an event's shape. `mask`
 * hides the secrets in the event's texts before the long ones are cut: a secret cut in two would
 * no longer be recognised, and its first part would stay.
 */
export function parseEvent(
	line: string,
	prefix: string,
	mask: (value: unknown) => unknown = (value) => value
): ReporterEvent | undefined {
	if (!line.startsWith(prefix)) return undefined;
	try {
		const event = ReporterEventSchema.safeParse(mask(JSON.parse(line.slice(prefix.length))));
		return event.success ? event.data : undefined;
	} catch {
		return undefined;
	}
}

/**
 * A line of the run's output as its output part and its event part. Test output that ends without
 * a newline runs into the reporter's next line, so this run's prefix can stand in the middle of a
 * line: what is before it is output, and what starts there is the event line. Without the split
 * the whole line, the run's token included, would be kept as output and the event lost.
 */
export function splitAtEvent(line: string, prefix: string): { output: string; event?: string } {
	const at = line.indexOf(prefix);
	return at === -1 ? { output: line } : { output: line.slice(0, at), event: line.slice(at) };
}

type EndEvent = Extract<ReporterEvent, { type: 'end' }>;
/** A reporter event about the tests: every one but the end. */
export type TestEvent = Exclude<ReporterEvent, EndEvent>;

/**
 * The run's result as the reporter's end event gives it. Playwright is not done when its reporter
 * ends (it still writes the HTML report), so the run takes this result only when the process has
 * exited (runner.ts); until then it is still running.
 */
export function endStatus(ev: EndEvent): RunStatus {
	return ev.status === 'passed' ? 'passed' : ev.status === 'interrupted' ? 'interrupted' : 'failed';
}

/**
 * Applies one reporter event, other than the end (endStatus), to the run state. `dir` is the run
 * directory attachments live in.
 */
export function applyEvent(state: RunState, dir: string, ev: TestEvent) {
	const test = (id: string) => state.tests.find((t) => t.testId === id);
	switch (ev.type) {
		case 'begin':
			state.tests = ev.tests.map((t): RunTest => {
				const file = specRel(t.location?.file) ?? '';
				const setup = t.location !== undefined && isSetup(t.location.file);
				return {
					testId: t.id,
					key: `${file}::${t.titlePath.join(' › ')}`,
					file,
					title: t.title,
					line: t.location?.line ?? 0,
					...(setup ? { setup } : {}),
					steps: [],
					attachments: []
				};
			});
			break;
		case 'testBegin': {
			const t = test(ev.testId);
			if (t)
				Object.assign(t, {
					running: true,
					retry: ev.retry,
					steps: [],
					status: undefined,
					error: undefined,
					expectedFailure: undefined
				});
			break;
		}
		case 'stepBegin': {
			const t = test(ev.testId);
			// A test that reports steps without end must not grow the state without limit.
			if (t && t.steps.length >= MAX_STEPS) break;
			t?.steps.push({
				stepId: ev.stepId,
				parentId: ev.parentId,
				title: ev.title,
				category: ev.category,
				file: specRel(ev.location?.file),
				line: ev.location?.line,
				startTime: ev.startTime
			});
			break;
		}
		case 'stepEnd': {
			const s = test(ev.testId)?.steps.find((x) => x.stepId === ev.stepId);
			if (s)
				Object.assign(s, { duration: ev.duration, error: ev.error?.message.replaceAll(ANSI, '') });
			break;
		}
		case 'testEnd': {
			const t = test(ev.testId);
			if (!t) break;
			t.running = false;
			t.duration = ev.duration;
			t.error = ev.error
				? {
						message: ev.error.message.replaceAll(ANSI, ''),
						line: ev.error.location?.line,
						file: specRel(ev.error.location?.file)
					}
				: undefined;
			// A `test.fail()` test is fine when it fails and wrong when it passes, like Playwright counts it.
			if (ev.expectedStatus === 'failed' && ev.status === 'failed') {
				t.status = 'passed';
				t.expectedFailure = true;
			} else if (ev.expectedStatus === 'failed' && ev.status === 'passed') {
				t.status = 'failed';
				t.error ??= { message: 'Expected to fail (test.fail), but passed.' };
			} else {
				t.status = ev.status;
			}
			// Only a test that ended skipped keeps a reason; a retry that ran has none.
			t.skip = t.status === 'skipped' ? ev.skip : undefined;
			t.attachments = ev.attachments.flatMap((a): Attachment[] => {
				const rel = relative(dir, a.path);
				return rel.startsWith('..') ? [] : [{ ...a, path: toPosix(rel) }];
			});
			break;
		}
	}
	recount(state);
}

export function recount(state: RunState) {
	const s = { total: state.tests.length, passed: 0, failed: 0, skipped: 0 };
	for (const t of state.tests) {
		if (t.status === 'passed') s.passed++;
		else if (t.status === 'skipped') s.skipped++;
		else if (t.status && t.status !== 'interrupted') s.failed++;
	}
	state.stats = s;
}

/**
 * A copy of a running run's state for one watching page, reduced to what its view needs: finished
 * tests outside `view.file` come without their steps (marked `stepsOmitted`), and the log is
 * left out unless asked for. Every snapshot is complete for its view, so a page can show the
 * newest one without having seen the ones before.
 */
export function liveSnapshot(state: RunState, view: LiveView): RunState {
	return structuredClone({
		...state,
		log: view.log ? state.log : [],
		tests: state.tests.map((t) =>
			t.running || t.steps.length === 0 || (view.file !== undefined && t.file === view.file)
				? t
				: { ...t, steps: [], stepsOmitted: true }
		)
	});
}
