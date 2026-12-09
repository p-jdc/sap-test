// Playwright reporter loaded by the Test-App into the sap-tests run (by absolute path).
// It runs inside the Playwright process of sap-tests, which transpiles it: type-only imports and
// no runtime dependencies.
// Every event is one stdout line that starts with PREFIX and the run's token; the app parses those
// and treats every other line as output. The token keeps data a test merely prints (output of the
// application, the content of a file) from being taken for an event. It does not stop a test that
// sets out to forge events: a test runs as the same user and is not isolated from this process.
import type {
	FullConfig,
	FullResult,
	Location,
	Reporter,
	Suite,
	TestCase,
	TestError,
	TestResult,
	TestStep
} from '@playwright/test/reporter';

// The app hands the token over in PW_LIVE_TOKEN (run-events.ts). This file is loaded before the
// test files and before any worker starts, so removing the variable here keeps the token out of
// the environment test code gets (what this process was started with stays readable to a test
// that looks for it, on Linux under /proc).
const TOKEN = process.env.PW_LIVE_TOKEN ?? '';
delete process.env.PW_LIVE_TOKEN;
const PREFIX = `@@pwlive@@${TOKEN}@@`;
const KEEP = new Set(['pw:api', 'expect', 'test.step']);

function emit(type: string, fields: object = {}) {
	process.stdout.write(PREFIX + JSON.stringify({ type, ...fields }) + '\n');
}

function loc(l: Location | undefined) {
	return l ? { file: l.file, line: l.line, column: l.column } : undefined;
}

function err(e: TestError | undefined) {
	return e
		? {
				// JSON, not String(e): a TestError is a plain object and would print as [object Object].
				message: e.message || e.value || JSON.stringify(e),
				stack: e.stack,
				location: loc(e.location)
			}
		: undefined;
}

/**
 * Why a skipped test did not run, as the test says it: `test.skip(condition, 'reason')` and
 * `test.fixme()` leave an annotation. A test Playwright did not start (its sign-in failed, the run
 * was stopped) has none.
 */
function skipOf(test: TestCase, result: TestResult) {
	const found =
		result.status === 'skipped'
			? [...result.annotations, ...test.annotations].find(
					(a) => a.type === 'skip' || a.type === 'fixme'
				)
			: undefined;
	return found && { kind: found.type, reason: found.description };
}

export default class LiveReporter implements Reporter {
	private stepIds = new WeakMap<TestStep, string>();
	private seq = 0;

	printsToStdio() {
		return false;
	}

	onBegin(config: FullConfig, suite: Suite) {
		emit('begin', {
			rootDir: config.rootDir,
			tests: suite.allTests().map((t) => ({
				id: t.id,
				title: t.title,
				titlePath: t.titlePath().slice(3),
				location: loc(t.location)
			}))
		});
	}

	onTestBegin(test: TestCase, result: TestResult) {
		emit('testBegin', { testId: test.id, retry: result.retry, startTime: result.startTime });
	}

	onStepBegin(test: TestCase, _result: TestResult, step: TestStep) {
		if (!KEEP.has(step.category)) return;
		const id = 's' + ++this.seq;
		this.stepIds.set(step, id);
		let parent = step.parent;
		while (parent && !this.stepIds.has(parent)) parent = parent.parent;
		emit('stepBegin', {
			testId: test.id,
			stepId: id,
			parentId: parent ? this.stepIds.get(parent) : undefined,
			title: step.title,
			category: step.category,
			location: loc(step.location),
			startTime: step.startTime
		});
	}

	onStepEnd(test: TestCase, _result: TestResult, step: TestStep) {
		const id = this.stepIds.get(step);
		if (!id) return;
		emit('stepEnd', {
			testId: test.id,
			stepId: id,
			duration: step.duration,
			error: err(step.error)
		});
	}

	onTestEnd(test: TestCase, result: TestResult) {
		emit('testEnd', {
			testId: test.id,
			status: result.status,
			expectedStatus: test.expectedStatus,
			duration: result.duration,
			retry: result.retry,
			error: err(result.error),
			skip: skipOf(test, result),
			attachments: result.attachments.flatMap((a) =>
				a.path ? [{ name: a.name, contentType: a.contentType, path: a.path }] : []
			)
		});
	}

	onEnd(result: FullResult) {
		emit('end', { status: result.status, duration: result.duration });
	}
}
