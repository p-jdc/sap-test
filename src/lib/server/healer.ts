import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import {
	query,
	type HookCallback,
	type Options,
	type SDKMessage
} from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { startHostProxy, type HostProxy } from './agent-proxy.js';
import { readTestEnv, runSettings } from './env-file.js';
import {
	toolCallOf,
	parseAgentFile,
	READ_CLOSED,
	READ_DIRS,
	READ_FILES,
	TEST_CODE_TOOLS,
	type AgentFile,
	toolDecision,
	toolInput,
	unifiedDiff
} from './healer-rules.js';
import { aiReady } from '#lib/shared/ai.js';
import { aiStatus } from './ai/settings.js';
import { aiSwitch } from './ai/switches.js';
import { authMode, listensLocally } from './auth/policy.js';
import { weakensTest } from './healer-assertions.js';
import { LOCATOR_CHECK_FLAG, masker, sessionCookies } from './healer-mask.js';
import { LOCATOR_CHECK_TOOL, locatorCheckCode, locatorCheckOutcome } from './locator-check.js';
import {
	afterChange,
	beforeChange,
	heldByOther,
	openReview,
	type ReviewGate,
	reviewGate,
	settleRepair,
	unreadEnv,
	withoutUnread
} from './healer-review.js';
import { planningBlock, setHealingRun } from './healing-run.js';
import { extraHosts, internalHosts, internalRefusal, testHosts } from './planner-rules.js';
import { settingNames, signInSystems, systemOfTest } from './systems.js';
import { idocTestEnv } from './idoc.js';
import { childEnv, extraChildNames, PLAYWRIGHT_PACKAGE, playwrightCommand } from './node-cli.js';
import { APP_ROOT, RUNS_DIR, TESTS_DIR, TESTS_ROOT, toPosix, within } from './paths.js';
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { redactor } from './redact.js';
import { signReviewed } from './review-sign.js';
import { parseSpec } from './spec-parser.js';
import { testSteps } from './specs.js';
import {
	sessionLinesSchema,
	sessionLineText,
	maskedLine,
	sessionProblemOptional,
	sessionProblemText,
	type SessionLine,
	type SessionProblem
} from '#lib/shared/session-line.js';
import { findTest, stepChangeText, stepChanges } from '#lib/shared/step-changes.js';
import type { Boundary } from './run-boundary.js';
import { getLiveState, runsGoing } from './runner.js';
import { readRunState } from './runs-store.js';
import {
	LOCATOR_KINDS,
	STEP_KINDS,
	type AiSwitch,
	type HealerState,
	type RunTest,
	type StepChange,
	type StepWords
} from '#lib/shared/types.js';
import { processState } from './process-state.js';

/** What the healer says back, in the language of the person asking (request-lang.ts). */
const say = () => texts(requestLang()).server.assistant;

/** The healer's definition, the same file Claude Code uses for its subagent. */
const HEALER_AGENT = resolve(APP_ROOT, '.claude/agents/playwright-test-healer.md');
/** Masks what the MCP server answers before the model sees it; runs on Bun, like the app. */
const MASK_SCRIPT = resolve(APP_ROOT, 'src/lib/server/healer-mask.ts');

/** The most one repair may cost (an estimate); TEST_APP_HEALER_BUDGET_USD overrides it. */
const DEFAULT_BUDGET_USD = 5;
const MAX_TURNS = 80;
const ACTIVITY_TAIL = 300;
/** The built-in tools that change files. */
const CHANGING_TOOLS = new Set(['Edit', 'MultiEdit', 'Write']);

/**
 * Why the healer cannot be started here, or undefined when it can. It sends the test, its error
 * and what the browser shows to the AI provider, so it is off until TEST_APP_HEALER is `on`.
 */
/** Whether the healer is turned on (ai/switches.ts); off, the run page does not show it. */
export const healerOn = () => aiSwitch('healer').on;

/**
 * How the healer's Claude Code reaches Claude: through the app's AI provider (TEST_APP_AI, see
 * ai/settings.ts) with Claude Code's own switches for Vertex AI and Microsoft Foundry, or, on a
 * local app with the AI off, through the Claude login of this computer.
 */
/**
 * Whether only the person at this computer reaches the app: no sign-in, and it listens locally.
 * A setting that cannot be read counts as a server.
 */
export function appIsLocal(env: NodeJS.ProcessEnv = process.env): boolean {
	try {
		return authMode(env.TEST_APP_AUTH) === 'off' && listensLocally(env.HOST);
	} catch {
		return false;
	}
}

export function modelAccess(
	env: NodeJS.ProcessEnv = process.env
): { env: Record<string, string>; model?: string } | { problem: string } {
	const status = aiStatus(env);
	if (status.provider === 'off') {
		if (status.problem) return { problem: status.problem };
		const local = appIsLocal(env);
		return local ? { env: {} } : { problem: texts(requestLang()).server.ai.healerNeedsProvider };
	}
	if (!aiReady(status))
		return { problem: status.problem ?? texts(requestLang()).server.ai.needs(status.missing) };
	const setting = (name: string) => env[name]?.trim() ?? '';
	const { model } = status;
	if (status.provider === 'vertex')
		return {
			model,
			env: {
				CLAUDE_CODE_USE_VERTEX: '1',
				ANTHROPIC_VERTEX_PROJECT_ID: setting('GOOGLE_VERTEX_PROJECT'),
				CLOUD_ML_REGION: setting('GOOGLE_VERTEX_LOCATION'),
				// Google's sign-in: a key file if one is set, otherwise the credentials of gcloud.
				...(setting('GOOGLE_APPLICATION_CREDENTIALS')
					? { GOOGLE_APPLICATION_CREDENTIALS: setting('GOOGLE_APPLICATION_CREDENTIALS') }
					: {})
			}
		};
	if (status.provider === 'foundry')
		return {
			model,
			env: {
				CLAUDE_CODE_USE_FOUNDRY: '1',
				ANTHROPIC_FOUNDRY_RESOURCE: setting('ANTHROPIC_FOUNDRY_RESOURCE'),
				ANTHROPIC_FOUNDRY_API_KEY: setting('ANTHROPIC_FOUNDRY_API_KEY')
			}
		};
	// Local tests only: aiStatus refuses it with sign-in on or on the network.
	return { model, env: { ANTHROPIC_API_KEY: setting('ANTHROPIC_API_KEY') } };
}

export function healerProblem(): string | undefined {
	if (!healerOn()) return texts(requestLang()).server.ai.healerOff;
	return agentProblem('healer', HEALER_AGENT);
}

/** Why an agent of .claude/agents cannot run from this app, or undefined when it can. */
export function agentProblem(name: AiSwitch, agentFile: string): string | undefined {
	const access = modelAccess();
	if ('problem' in access) return access.problem;
	const ai = texts(requestLang()).server.ai;
	// The agent file and its paths assume the test project of this repository.
	if (resolve(TESTS_ROOT) !== resolve(APP_ROOT, 'sap-tests')) return ai.otherProject(name);
	if (!existsSync(agentFile)) return ai.definitionMissing(name, agentFile);
	if (!process.versions.bun || !existsSync(MASK_SCRIPT)) return ai.needsBun(name);
	if (!existsSync(PLAYWRIGHT_PACKAGE)) return ai.playwrightMissing;
	return undefined;
}

type Original = z.infer<typeof originalSchema>;
type Healing = { state: HealerState; abort: AbortController };
/** The session at work, kept for the process (process-state.ts). */
const held = processState('healer', (): { active: Healing | null } => ({ active: null }));

/** The test the healer is working on, if any. One at a time, and never during a run. */
export function activeHealing(): { runId: string; testId: string; title: string } | null {
	if (held.active?.state.status !== 'running') return null;
	const { runId, testId, title } = held.active.state;
	return { runId, testId, title };
}

const SAFE_ID = /^[\w-]{1,200}$/;

/**
 * The healer's files of one test of a run: its state, the files as they were before it, and the
 * results of the test runs it starts (traces, screenshots, videos of the SAP screens). All of them
 * are removed with the run's log under the retention rules.
 */
function healerFiles(runId: string, testId: string) {
	const run = within(RUNS_DIR, runId);
	if (!run || run === RUNS_DIR || !SAFE_ID.test(testId)) return null;
	const dir = join(run, 'healer');
	return {
		dir,
		state: join(dir, `${testId}.json`),
		originals: join(dir, `${testId}.originals.json`),
		output: join(dir, `${testId}-results`),
		// What the browser tools wrote (console logs, snapshots), moved here when the session ends.
		browser: join(dir, `${testId}-browser`)
	};
}

function save(state: HealerState, originals?: Map<string, Original>) {
	const files = healerFiles(state.runId, state.testId);
	// The retention rules removed the run's log, and with it the healer's folder: keep nothing.
	if (!files || !existsSync(join(files.dir, '..', 'output.log'))) return;
	mkdirSync(files.dir, { recursive: true });
	writeFileSync(files.state, JSON.stringify(state, null, '\t'));
	if (originals) writeFileSync(files.originals, JSON.stringify(Object.fromEntries(originals)));
}

const originalSchema = z.object({
	before: z.string().nullable(),
	after: z.string().nullable().optional()
});
const originalsSchema = z.record(z.string(), originalSchema);

/** The words of a step in a saved repair (types.ts), from which the page writes its sentence. */
const stepWordsSchema = z.object({
	kind: z.enum(STEP_KINDS),
	action: z.string(),
	block: z.string().optional(),
	locator: z
		.object({
			kind: z.enum(LOCATOR_KINDS),
			display: z.string(),
			helper: z.string().optional(),
			shown: z.string().optional()
		})
		.optional(),
	value: z.string().optional()
}) satisfies z.ZodType<StepWords>;

const stepChangeSchema = z.discriminatedUnion('change', [
	z.object({
		change: z.literal('changed'),
		n: z.number(),
		now: stepWordsSchema,
		was: stepWordsSchema
	}),
	z.object({ change: z.literal('added'), n: z.number(), now: stepWordsSchema }),
	z.object({ change: z.literal('removed'), was: stepWordsSchema })
]) satisfies z.ZodType<StepChange>;

/**
 * The changed steps of a saved repair, each read on its own: one that cannot be read (redacted, or
 * of a kind this version does not know) is left out, and the rest of the repair still shows.
 */
const changedStepsSchema = z.array(z.unknown()).transform((entries) =>
	entries.flatMap((entry) => {
		const read = stepChangeSchema.safeParse(entry);
		return read.success ? [read.data] : [];
	})
);
const stateSchema = z.object({
	runId: z.string(),
	testId: z.string(),
	title: z.string(),
	location: z.string(),
	status: z.enum(['running', 'finished', 'failed', 'stopped']),
	startedAt: z.string(),
	finishedAt: z.string().optional(),
	activity: z.array(z.string()),
	lines: sessionLinesSchema,
	report: z.string().optional(),
	error: z.string().optional(),
	problem: sessionProblemOptional,
	changes: z.array(z.object({ file: z.string(), diff: z.string() })),
	discarded: z.boolean().optional(),
	discardKept: z.array(z.string()).optional(),
	reviewedBy: z.string().optional(),
	stepChanges: z.array(z.string()).optional(),
	changedSteps: changedStepsSchema.optional(),
	costUsd: z.number().optional()
}) satisfies z.ZodType<HealerState>;

/** A file this module wrote, or null when it is missing or not what it should be. */
function readJson<S extends z.ZodType>(path: string, schema: S): z.infer<S> | null {
	try {
		const parsed = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Why a session ended, when the app can say it in its own words: undefined for a report, and for
 * an error whose text came from the AI provider or the SDK.
 */
export function endProblem(
	message:
		| { subtype: 'success'; is_error: boolean; result: string }
		| {
				subtype: Exclude<Extract<SDKMessage, { type: 'result' }>['subtype'], 'success'>;
				errors: readonly string[];
		  },
	limits: { budget: number; setting: string; maxTurns: number }
): SessionProblem | undefined {
	if (message.subtype === 'success')
		return message.is_error && !message.result ? { kind: 'providerError' } : undefined;
	if (message.subtype === 'error_max_budget_usd')
		return { kind: 'budget', usd: limits.budget, setting: limits.setting };
	if (message.subtype === 'error_max_turns') return { kind: 'turns', max: limits.maxTurns };
	return message.errors.length === 0 ? { kind: 'stoppedWithError' } : undefined;
}

/** What the healer did or is doing for one test of a run, or null if it was never asked. */
export function healingState(runId: string, testId: string): HealerState | null {
	const state = storedState(runId, testId);
	return state && withReview(state);
}

/** With the files of its repair that nobody has read yet (healer-review.ts). */
function withReview(state: HealerState): HealerState {
	let open;
	try {
		open = openReview(state);
	} catch {
		open = null;
	}
	return open ? { ...state, unreviewed: open.files, asked: open.asked } : state;
}

function storedState(runId: string, testId: string): HealerState | null {
	if (held.active && held.active.state.runId === runId && held.active.state.testId === testId)
		return held.active.state;
	const files = healerFiles(runId, testId);
	if (!files) return null;
	const state = readJson(files.state, stateSchema);
	// The app stopped while the healer worked: nothing will finish it now. The diff is worked out
	// from the record of the files before it, which also holds the change in progress.
	if (state?.status === 'running') {
		const originals = readJson(files.originals, originalsSchema) ?? {};
		const inTests = Object.entries(originals).filter(([abs]) =>
			within(TESTS_ROOT, relative(TESTS_ROOT, abs))
		);
		return {
			...state,
			status: 'stopped',
			error: sessionProblemText({ kind: 'appStopped' }, 'healer'),
			problem: { kind: 'appStopped' },
			changes: inTests.length > 0 ? changesOf(new Map(inTests)) : state.changes
		};
	}
	return state;
}

const readText = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/**
 * What the repair did to the steps of the test, as sentences: from its file before the healer and
 * now (`changesOf` sets `after`). Undefined when the file was not changed or the test cannot be
 * found in it.
 */
function stepChangesOf(
	originals: Map<string, Original>,
	file: string,
	title: string
): StepChange[] | undefined {
	const abs = resolve(TESTS_DIR, file);
	const original = [...originals].find(([path]) => resolve(path) === abs)?.[1];
	if (!original || original.after === undefined || original.after === original.before)
		return undefined;
	const steps = (source: string | null) => (source === null ? [] : (testSteps(abs, source) ?? []));
	const before = findTest(steps(original.before), title);
	const after = original.after === null ? undefined : findTest(steps(original.after), title);
	if (!after) return undefined;
	return stepChanges(before?.steps ?? [], after.steps);
}

/** The repair's changes as diffs, from what each file was before and is now. */
function changesOf(originals: Map<string, Original>) {
	const changes: HealerState['changes'] = [];
	for (const [abs, original] of originals) {
		original.after = readText(abs);
		const file = toPosix(relative(APP_ROOT, abs));
		const diff = unifiedDiff(original.before, original.after, file);
		if (diff) changes.push({ file, diff });
	}
	return changes;
}

function failedTest(runId: string, testId: string): RunTest | string {
	const run = getLiveState(runId) ?? readRunState(runId);
	if (!run) return say().runGone;
	if (run.status === 'running') return say().runStillGoing;
	// Its traces and screenshots would outlive the run's own, which the retention rules removed.
	if (run.artifactsRemoved) return say().filesGone;
	const test = run.tests.find((t) => t.testId === testId);
	if (!test) return say().notInRun;
	if (test.setup) return say().notSignIn;
	if (test.status !== 'failed' && test.status !== 'timedOut') return say().onlyFailed;
	return test;
}

/**
 * Stands for "no host" in SAP_AGENT_HOSTS, which limits the tests only when it names one
 * (sap-plugin/agent-hosts.ts): a name no host has, so every request of the browser is blocked.
 */
const NO_HOST = 'no-host.invalid';

/**
 * How a location selects the failed test in its file as it is now: the line it starts at, and
 * whether it is the file's only test. Found by its key (file and titles); a test whose title is
 * computed when it runs, by the line of the run. Undefined when the file no longer holds it.
 */
export function selectsTest(
	test: Pick<RunTest, 'file' | 'key' | 'line'>,
	source: string
): { line: number | undefined; alone: boolean } {
	let tests: { key: string; line: number; dynamic?: boolean }[];
	try {
		({ tests } = parseSpec(test.file, source));
	} catch {
		tests = [];
	}
	// A file the app cannot read as tests: the line of the run is all there is to go by.
	if (tests.length === 0) return { line: test.line, alone: false };
	const found =
		tests.find((t) => t.key === test.key) ?? tests.find((t) => t.dynamic && t.line === test.line);
	return { line: found?.line, alone: tests.length === 1 };
}

/** The task for the healer: the test and how it failed in this run. */
function healerTask(
	test: RunTest,
	runId: string,
	hosts: readonly string[],
	/** Where the test tools of the session write their results (SAP_TESTS_OUTPUT_DIR). */
	results: string,
	/** The line the test starts at now, when the file changed since the run. */
	lineNow = test.line
): string {
	const location = `sap-tests/tests/${test.file}:${test.line}`;
	// Absolute, as the MCP server's test runner finds it best.
	const runLocation = `${resolve(TESTS_DIR, test.file)}:${lineNow}`;
	const reach =
		hosts.length > 0
			? `The test's browser reaches only ${hosts.join(', ')}: requests to any other host are blocked.`
			: "The test's browser reaches no host: its file names no address and it starts signed in to no system, so every request of the browser is blocked. If the test needs a host, say so in your report; an operator names it in TEST_APP_PLANNER_HOSTS.";
	const error = test.error?.message
		? `It failed with this error:\n\n\`\`\`\n${test.error.message}\n\`\`\``
		: 'The error message of the run is no longer kept; run the test to see it.';
	return [
		`Repair the failing test "${test.title}" at ${location}. It failed in the Test Lab run ${runId}.`,
		error,
		`Run only this test: give \`test_run\` exactly \`${runLocation}\` as the location, with its line. The file without the line, or with another line, is refused when the file holds other tests, which might create data. If the test moved since the run, the refusal names its line. You are started from the Test Lab app, not from a chat: nobody can answer a question, and your closing report is shown to the person who reviews your change.`,
		"In this app `browser_run_code_unsafe` is not available. Try a repaired SAP locator on the paused page with `sap_locator_check` instead: it counts the controls that `page.getByRoleUI5` matches on the page as it is now, and the locator is good when exactly one matches (with `visible: true` when hidden twins exist; write `.filter({ visible: true })` then). Write the locator into the test as the tool's answer gives it. Read a control's type and properties with `browser_evaluate` as your instructions describe. Do not save tool results to files.",
		`${reach} \`test_run\` and \`test_debug\` run only this test.`,
		`In this app you may read and search only in ${READ_DIRS.map((d) => `\`${d}\``).join(', ')} (not in ${READ_CLOSED.map((d) => `\`${d}\``).join(' or ')}), the files ${[...READ_FILES].map((f) => `\`${f}\``).join(', ')}, and the results of your own test runs. Search one of these folders, not all of \`sap-tests\` or the repository.`,
		`The results of your test runs are in ${results}. The test tools print the paths in it from \`sap-tests\`; read a file there by its full path, for example \`${join(results, '<folder>', 'error-context.md')}\`. Do not search that folder.`,
		'In this app, test code you change runs only after a person has read it: once you have changed a file, `test_run`, `test_debug` and `test_list` are refused. So run and debug the test as it is first, find the cause and try the repair on the paused page; then change the files and finish with your report. Say in it that the repair has not been run yet, and what the person should look at when they run it.'
	].join('\n\n');
}

/**
 * The browser tools of the MCP server write their console logs and snapshots to .playwright-mcp
 * in the folder Claude Code works in (the repository root), not to a folder of their own.
 */
const BROWSER_FILES = resolve(APP_ROOT, '.playwright-mcp');
export const browserFiles = () =>
	new Set(existsSync(BROWSER_FILES) ? readdirSync(BROWSER_FILES) : []);

/** Moves what the browser tools wrote during the session into the healer's folder of the run. */
export function moveBrowserFiles(before: ReadonlySet<string>, to: string) {
	const added = [...browserFiles()].filter((name) => !before.has(name));
	if (added.length === 0 || !existsSync(dirname(to))) return;
	mkdirSync(to, { recursive: true });
	for (const name of added) {
		try {
			renameSync(join(BROWSER_FILES, name), join(to, name));
		} catch {
			// Another file system (the data on a volume of its own): copy, then remove.
			try {
				cpSync(join(BROWSER_FILES, name), join(to, name), { recursive: true });
			} finally {
				rmSync(join(BROWSER_FILES, name), { recursive: true, force: true });
			}
		}
	}
}

/** What the system needs to run node and a browser. */
const SYSTEM_ENV = new Set([
	'PATH',
	'HOME',
	'USER',
	'LOGNAME',
	'SHELL',
	'LANG',
	'TZ',
	'TMPDIR',
	'TEMP',
	'TMP',
	'DISPLAY',
	'XDG_RUNTIME_DIR',
	'CI',
	'CHROMIUM_PATH',
	'SSL_CERT_FILE',
	'SSL_CERT_DIR',
	'HTTP_PROXY',
	'HTTPS_PROXY',
	'NO_PROXY',
	'http_proxy',
	'https_proxy',
	'no_proxy'
]);
/** Settings of the test project and its tools by their prefix. */
const TEST_ENV = /^(SAP_|ARIBA_|ODATA_|IDOC_|MFS_|PLAYWRIGHT_|PW_|NODE_|LC_)/;

/** Names of settings that hold a credential, whatever list they are on. */
const CREDENTIAL_NAME = /TOKEN|PASSWORD|PASSWD|SECRET|KEY|CREDENTIAL/i;

/**
 * The MCP server's environment: the tests' settings (those this app knows, the saved ones, the
 * test project's prefixes) and what the system needs, not the rest of this app's environment
 * (its sign-in secret, the AI provider's credentials, the model's key), which code the healer
 * writes would run with. It runs in sap-tests, where its config loads sap-tests/.env as a run's
 * does.
 */
function serverEnv(extra: Record<string, string>, secrets: readonly string[], bounded: boolean) {
	const allowed = testEnv(extra, secrets, bounded);
	return {
		...allowed,
		// The server inside the boundary cannot write a test: the mask does (test-writer.ts).
		...(bounded ? { HEALER_WRITE_ROOT: APP_ROOT, HEALER_WRITE_DIR: TESTS_DIR } : {}),
		HEALER_CWD: TESTS_ROOT,
		HEALER_MASK: JSON.stringify(secrets),
		// Claude Code adds its own environment to this one: healer-mask.ts hands the server only
		// these names.
		HEALER_ENV_KEYS: JSON.stringify(Object.keys(allowed))
	};
}

/**
 * The environment test code of an agent's session runs with: what `serverEnv` hands the MCP
 * server, and what a run the app itself starts inside the run boundary gets (can-fail.ts).
 */
export function testEnv(
	extra: Record<string, string>,
	secrets: readonly string[],
	bounded: boolean
): Record<string, string> {
	// The names in TEST_APP_CHILD_ENV too: the healer runs the same tests as a run does.
	const known = new Set<string>([...settingNames(), ...extraChildNames()]);
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(childEnv(extra)))
		if (value !== undefined && (SYSTEM_ENV.has(key) || known.has(key) || TEST_ENV.test(key)))
			env[key] = value;
	// Inside the run boundary nothing signs in, and a test there can read the environment its
	// server started with: no password goes in, and nothing whose name says it is a credential
	// (the tokens of the app's own mocks among them).
	const secret = new Set(secrets);
	return Object.fromEntries(
		Object.entries({ ...env, ...extra }).filter(
			([name, value]) => !bounded || !(secret.has(value) || CREDENTIAL_NAME.test(name))
		)
	);
}

type SessionOptions = {
	budget: number;
	abort: AbortController;
	hooks: NonNullable<Options['hooks']>;
	serverEnv: Record<string, string>;
	secrets: readonly string[];
	/** Offer the locator check (locator-check.ts): the planner, the generator and the healer. */
	locatorCheck?: boolean;
	/** Start the server inside the run boundary (run-boundary.ts): a session without sign-in. */
	boundary?: Boundary;
};

/**
 * The Agent SDK options of the healer's session, with the playwright-test MCP server of this
 * repository behind the mask.
 */
export function healerOptions(agent: AgentFile, o: SessionOptions): Options {
	const command = playwrightCommand([
		'run-test-mcp-server',
		'--headless',
		'-c',
		resolve(TESTS_ROOT, 'playwright.config.ts')
	]);
	const server = o.boundary ? o.boundary.wrap(command.cmd, command.args) : command;
	// The model process gets no password, neither in its environment nor on its command line.
	const access = modelAccess();
	if ('problem' in access) throw new Error(access.problem);
	const secretValues = new Set(o.secrets);
	const modelEnv = Object.fromEntries(
		Object.entries(childEnv({ ...access.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'sap-test-lab' })).filter(
			([, value]) => value !== undefined && !secretValues.has(value)
		)
	);
	return {
		cwd: APP_ROOT,
		systemPrompt: agent.prompt,
		// The app's model (TEST_APP_AI_MODEL; on Foundry the deployment), else the agent file's.
		...(access.model || agent.model ? { model: access.model ?? agent.model } : {}),
		// The task holds the test's title and error, text from the SAP screens: Claude Code must not
		// read an `@path` in it as a file to attach, which no hook would see.
		verbatimPrompts: true,
		// Only the agent file's built-in tools, every call through the hooks. No settings, hooks or
		// MCP servers from the user's or the project's configuration.
		tools: agent.tools.filter((t) => !t.startsWith('mcp__')),
		allowedTools: o.locatorCheck ? [...agent.tools, LOCATOR_CHECK_TOOL] : agent.tools,
		permissionMode: 'dontAsk',
		settingSources: [],
		hooks: o.hooks,
		mcpServers: {
			// Every answer of the server passes healer-mask.ts before the model sees it.
			'playwright-test': {
				type: 'stdio',
				command: process.execPath,
				args: [
					MASK_SCRIPT,
					...(o.locatorCheck ? [LOCATOR_CHECK_FLAG] : []),
					server.cmd,
					...server.args
				],
				env: serverEnv({ ...o.serverEnv, ...o.boundary?.env }, o.secrets, o.boundary !== undefined),
				alwaysLoad: true
			}
		},
		// Over stdin, not on Claude Code's command line, where anyone on the machine could read
		// the server's environment and with it the passwords.
		mcpServersDelivery: 'initialize',
		// Only this server: no claude.ai connectors of the Claude login, no .mcp.json, no plugins.
		strictMcpConfig: true,
		env: modelEnv,
		maxTurns: MAX_TURNS,
		maxBudgetUsd: o.budget,
		abortController: o.abort,
		persistSession: false
	};
}

/**
 * The record of an earlier repair of this test that was not discarded: a new session goes on from
 * it, so its diff and "Discard the repair" still go back to the files before the first session. A
 * file someone changed since that session starts afresh from what it is now, so that a discard
 * does not undo the person's edits.
 */
export function continuedRepair(runId: string, testId: string): Map<string, Original> {
	const originals = new Map<string, Original>();
	const files = healerFiles(runId, testId);
	if (!files || healingState(runId, testId)?.discarded) return originals;
	for (const [abs, original] of Object.entries(readJson(files.originals, originalsSchema) ?? {})) {
		if (!within(TESTS_ROOT, relative(TESTS_ROOT, abs))) continue;
		const now = readText(abs);
		// No `after`: the healer was changing the file when its session ended.
		const healers = original.after === undefined || now === original.after;
		originals.set(abs, { before: healers ? original.before : now });
	}
	return originals;
}

/**
 * Starts the healer on one failed test of a finished run. It runs as the agent of
 * .claude/agents/playwright-test-healer.md, through the Claude Agent SDK, with the playwright-test
 * MCP server of this repository. Its changes stay in the working tree for a person to review;
 * nothing is committed.
 */
export async function startHealing(
	runId: string,
	testId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	const problem = healerProblem();
	if (problem) return { ok: false, error: problem };
	const files = healerFiles(runId, testId);
	if (!files) return { ok: false, error: say().unknownRunTest };
	const test = failedTest(runId, testId);
	if (typeof test === 'string') return { ok: false, error: test };
	// Its report would outlive the run's details, which the retention rules remove with the log.
	if (!existsSync(join(files.dir, '..', 'output.log')))
		return { ok: false, error: say().detailsGone };
	if (!within(TESTS_DIR, test.file) || !existsSync(resolve(TESTS_DIR, test.file)))
		return { ok: false, error: say().testFileGone(test.file) };
	let agent;
	try {
		agent = parseAgentFile(readFileSync(HEALER_AGENT, 'utf8'));
	} catch (e) {
		return { ok: false, error: say().definitionUnreadable('healer', errorText(e)) };
	}
	const settings = await runSettings();
	// The test's browser reaches only the hosts the test needs, through a proxy of this session
	// (agent-proxy.ts), as the planner's does: what an SAP screen or an error message tells the
	// healer to do must not send what it sees elsewhere, nor reach the app's own network.
	const systemId = systemOfTest(test.file);
	const system = systemId ? signInSystems().find((s) => s.id === systemId) : undefined;
	const source = readFileSync(resolve(TESTS_DIR, test.file), 'utf8');
	const needed = testHosts(source, system && (await readTestEnv())[system.env.url]);
	// The one host a test certainly needs and the app cannot name: its system's, not set yet.
	if (system && needed.system.length === 0)
		return { ok: false, error: say().healerNoAddress(system.title, system.env.url) };
	const extra = extraHosts(process.env.TEST_APP_PLANNER_HOSTS);
	// None at all for a test that opens no address (an API, IDoc or Mock PLC test, a page set in
	// the test): the proxy then refuses everything, which costs such a test nothing.
	const hosts = [...new Set([...needed.hosts, ...extra.hosts])];
	let proxy: HostProxy;
	try {
		proxy = await startHostProxy(
			new Set([...needed.endpoints, ...extra.endpoints]),
			undefined,
			internalHosts({ local: appIsLocal(), named: extra.endpoints, system: needed.system })
		);
	} catch (e) {
		return { ok: false, error: say().proxyFailed('healer', errorText(e)) };
	}
	const refuse = (error: string) => {
		proxy.close();
		return { ok: false as const, error };
	};
	// The system itself on an address the session must not reach: no test of it could run.
	const systemRefused = needed.system
		.map((at) => at.slice(0, at.lastIndexOf(':')))
		.filter((host) => proxy.internal.includes(host));
	if (systemRefused.length > 0) return refuse(internalRefusal(systemRefused));
	// A typing error, or a name only a company proxy or a VPN knows: the test would fail on its
	// first page with an error unlike the one of the run, and be "repaired" for it.
	const systemUnknown = needed.system
		.map((at) => at.slice(0, at.lastIndexOf(':')))
		.filter((host) => proxy.unresolved.includes(host));
	if (systemUnknown.length > 0)
		return refuse(say().hostUnknown(systemUnknown.join(', '), 'healer'));
	// Checked after the last await: nothing below yields, so two requests cannot both start.
	if (activeHealing()) return refuse(say().healerWorking(activeHealing()?.title));
	if (runsGoing()) return refuse(say().runGoing('healer'));
	const planning = planningBlock();
	if (planning) return refuse(planning);
	// Its test tools would run code nobody has read: code other tests load holds up everything, and
	// the test's own file may be one nobody has read (a repair of it, or another's). Its server
	// leaves out the other unread test files.
	const unread = reviewGate();
	if (unread.block !== undefined) return refuse(unread.block);
	const ownFile = withoutUnread([test.file], unread);
	if ('error' in ownFile) return refuse(ownFile.error);
	const ownKey = { runId, testId };

	const redact = redactor(settings.secrets);
	// The locator check is the app's own tool (locator-check.ts), in no agent file.
	const allowed = new Set([...agent.tools, LOCATOR_CHECK_TOOL]);
	// A repair of this test that was not discarded: this session goes on from it, so its diff and
	// "Discard the repair" still go back to the files as they were before the first session.
	const originals = continuedRepair(runId, testId);
	const abort = new AbortController();
	const browserFilesBefore = browserFiles();
	const state: HealerState = {
		runId,
		testId,
		title: test.title,
		location: `${test.file}:${test.line}`,
		status: 'running',
		startedAt: new Date().toISOString(),
		activity: [],
		changes: redact(changesOf(originals))
	};
	held.active = { state, abort };
	setHealingRun(runId);
	save(state);

	// In English, and as data for the page to word in the reader's language.
	// A line that masking would break ends the data: the page then shows the English lines.
	state.lines = [];
	const note = (line: SessionLine) => {
		state.activity.push(redact(sessionLineText(line)));
		const masked = maskedLine(line, redact);
		if (masked) state.lines?.push(masked);
		else delete state.lines;
		if (state.activity.length > ACTIVITY_TAIL) {
			state.activity.splice(0, state.activity.length - ACTIVITY_TAIL);
			state.lines?.splice(0, state.lines.length - ACTIVITY_TAIL);
		}
	};
	// First, what the session can reach: a person sees it before the healer has done anything.
	note({ kind: 'reaches', hosts });
	if (proxy.internal.length > 0) note({ kind: 'internalHosts', hosts: proxy.internal });
	if (proxy.unresolved.length > 0) note({ kind: 'unresolvedHosts', hosts: proxy.unresolved });

	// Every tool call passes here, also the ones the agent file allows: reading stays inside the
	// test code, changes inside the tests and helpers (healer-rules.ts).
	const gate: HookCallback = (input) => {
		if (input.hook_event_name !== 'PreToolUse') return Promise.resolve({});
		const args = toolInput(input.tool_input);
		// Code the healer changed runs only after a person has read it (healer-review.ts): its own
		// change, which its server would load, or code that holds up every run.
		const decision = toolDecision(
			input.tool_name,
			args,
			APP_ROOT,
			allowed,
			files.output,
			TEST_CODE_TOOLS.has(input.tool_name) && testCodeBlocked(ownKey),
			// Only the failed test: another test, also one of its file, may create or change data
			// in the system. Read at each call: a person may have changed the file since the run.
			{
				file: resolve(TESTS_DIR, test.file),
				...selectsTest(test, readText(resolve(TESTS_DIR, test.file)) ?? ''),
				testId,
				project: systemId ?? 'chromium',
				roots: [APP_ROOT, TESTS_ROOT]
			}
		);
		if (!decision.allow) {
			note({
				kind: 'notAllowed',
				...toolCallOf(input.tool_name, args, APP_ROOT),
				reason: decision.reason
			});
			return Promise.resolve({
				hookSpecificOutput: {
					hookEventName: 'PreToolUse',
					permissionDecision: 'deny',
					permissionDecisionReason: decision.reason
				}
			});
		}
		if (decision.writes) {
			// A repair may change how the test finds a control, never what it expects: compared with
			// the file before the healer (before its first session, for a repair it goes on with).
			const current = readText(decision.writes);
			const known = originals.get(decision.writes);
			const weakens = weakensTest(input.tool_name, args, known ? known.before : current, current);
			if (weakens) {
				note({
					kind: 'notAllowed',
					...toolCallOf(input.tool_name, args, APP_ROOT),
					reason: `it ${weakens.why}`
				});
				return Promise.resolve({
					hookSpecificOutput: {
						hookEventName: 'PreToolUse',
						permissionDecision: 'deny',
						permissionDecisionReason: weakens.reason
					}
				});
			}
			// On disk before the change: if the app stops during it, the change can still be undone.
			// `after` is unknown until the change is done (afterTool), so a stop in between does not
			// make the healer's change look like a person's.
			// The record that keeps the change from running unread comes first: no change without it.
			try {
				// A file another review holds: its code is someone else's to read first.
				const other = heldByOther(decision.writes, ownKey);
				if (other)
					throw new Error(
						`${toPosix(relative(APP_ROOT, decision.writes))} holds code of another review that nobody has read yet ("${other.title}")`
					);
				beforeChange({ runId, testId, title: test.title }, decision.writes);
				if (known) delete known.after;
				else originals.set(decision.writes, { before: readText(decision.writes) });
				save(state, originals);
			} catch (e) {
				const reason = `The change could not be recorded, so it is not made: ${errorText(e)}`;
				note({ kind: 'notAllowed', ...toolCallOf(input.tool_name, args, APP_ROOT), reason });
				return Promise.resolve({
					hookSpecificOutput: {
						hookEventName: 'PreToolUse',
						permissionDecision: 'deny',
						permissionDecisionReason: reason
					}
				});
			}
		}
		return Promise.resolve({
			hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
		});
	};

	// After every tool call: what a tool returns (a test's output, a page, a file) is masked as
	// healer-mask.ts masks the server's answers, before the model sees it; after a change the diff
	// is saved.
	const mask = masker(settings.secrets, sessionCookies(resolve(TESTS_ROOT, '.auth')));
	// A change has ended, well or not: what its file holds now is what the healer left.
	const closeChange = (tool: string) => {
		if (!CHANGING_TOOLS.has(tool)) return;
		try {
			afterChange(ownKey);
			state.changes = redact(changesOf(originals));
			save(state, originals);
		} catch (e) {
			note({ kind: 'diffNotSaved', error: errorText(e) });
		}
	};
	const afterFailure: HookCallback = (input) => {
		if (input.hook_event_name !== 'PostToolUseFailure') return Promise.resolve({});
		closeChange(input.tool_name);
		if (input.tool_name === LOCATOR_CHECK_TOOL)
			note({
				kind: 'checkFailed',
				error: mask.text(input.error).replaceAll(/\s+/g, ' ').slice(0, 300)
			});
		return Promise.resolve({});
	};
	const afterTool: HookCallback = (input) => {
		if (input.hook_event_name !== 'PostToolUse') return Promise.resolve({});
		closeChange(input.tool_name);
		if (input.tool_name === LOCATOR_CHECK_TOOL) {
			// What the check found belongs beside the repair: a person sees which locators were proven.
			const check = locatorCheckCode(input.tool_input);
			note({
				kind: 'locatorChecked',
				...(check.ok ? { locator: check.locator } : {}),
				...locatorCheckOutcome(input.tool_response)
			});
		}
		return Promise.resolve({
			hookSpecificOutput: {
				hookEventName: 'PostToolUse',
				updatedToolOutput: mask.deep(input.tool_response)
			}
		});
	};

	const finish = (status: HealerState['status'], error?: string) => {
		if (state.finishedAt) return;
		process.off('exit', stopWithApp);
		state.status = status;
		if (error) {
			state.error = redact(error);
			delete state.problem;
		}
		state.finishedAt = new Date().toISOString();
		proxy.close();
		state.changes = redact(changesOf(originals));
		const steps = stepChangesOf(originals, test.file, test.title);
		if (steps) {
			state.changedSteps = redact(steps);
			// In English as well, for an older version of the app that reads this state.
			state.stepChanges = redact(steps.map((change) => stepChangeText(change)));
		} else {
			delete state.changedSteps;
			delete state.stepChanges;
		}
		save(state, originals);
		moveBrowserFiles(browserFilesBefore, files.browser);
		if (held.active?.state === state) {
			held.active = null;
			setHealingRun(null);
		}
	};
	const stopWithApp = () => {
		abort.abort();
	};
	process.once('exit', stopWithApp);

	const budget = Number(process.env.TEST_APP_HEALER_BUDGET_USD) || DEFAULT_BUDGET_USD;
	let messages: AsyncIterable<SDKMessage>;
	try {
		messages = query({
			prompt: healerTask(test, runId, hosts, files.output, selectsTest(test, source).line),
			options: healerOptions(agent, {
				budget,
				abort,
				locatorCheck: true,
				hooks: {
					PreToolUse: [{ hooks: [gate], onFailure: 'block' }],
					PostToolUse: [{ hooks: [afterTool], onFailure: 'block' }],
					PostToolUseFailure: [{ hooks: [afterFailure] }]
				},
				// The test users' passwords go to the MCP server only, which runs the tests. Its results
				// go to the healer's folder, which the retention rules remove with the run's log.
				serverEnv: {
					...settings.env,
					...idocTestEnv(),
					SAP_TESTS_OUTPUT_DIR: files.output,
					// Every test of this session keeps its browser on these hosts
					// (sap-plugin/agent-hosts.ts).
					SAP_AGENT_HOSTS: hosts.length > 0 ? hosts.join(',') : NO_HOST,
					SAP_AGENT_PROXY: proxy.url,
					FORCE_COLOR: '0',
					// The test files of other reviews: its server does not load them.
					...unreadEnv(unread)
				},
				secrets: settings.secrets
			})
		});
	} catch (e) {
		finish('failed', errorText(e));
		return { ok: false, error: say().couldNotStart('healer', redact(errorText(e))) };
	}

	void (async () => {
		try {
			for await (const message of messages) onMessage(message);
			finish(abort.signal.aborted ? 'stopped' : state.report ? 'finished' : 'failed');
		} catch (e) {
			finish(abort.signal.aborted ? 'stopped' : 'failed', errorText(e));
		}
	})();

	function onMessage(message: SDKMessage) {
		if (message.type === 'assistant' && message.parent_tool_use_id === null) {
			if (message.error) note({ kind: 'modelFailed', error: message.error });
			for (const block of message.message.content) {
				if (block.type === 'tool_use') {
					note({ kind: 'tool', ...toolCallOf(block.name, toolInput(block.input), APP_ROOT) });
				}
			}
		} else if (message.type === 'result') {
			state.costUsd = message.total_cost_usd;
			// A turn that ended on an API error (credentials, quota, a missing deployment) is a
			// 'success' with is_error: its text is the error, not a report.
			const ended = endProblem(message, {
				budget,
				setting: 'TEST_APP_HEALER_BUDGET_USD',
				maxTurns: MAX_TURNS
			});
			if (ended) {
				state.problem = ended;
				state.error = redact(sessionProblemText(ended, 'healer'));
			} else if (message.subtype !== 'success') state.error = redact(message.errors.join('\n'));
			else if (message.is_error) state.error = redact(message.result);
			else state.report = redact(message.result);
		}
	}

	return { ok: true };
}

export function stopHealing(runId: string, testId: string): boolean {
	if (!held.active || held.active.state.runId !== runId || held.active.state.testId !== testId)
		return false;
	held.active.abort.abort();
	return true;
}

/**
 * Puts back the files the healer changed, as they were before it. A file someone changed since is
 * left as it is and named in the answer.
 */
export function discardRepair(
	runId: string,
	testId: string
): { ok: true; kept: string[] } | { ok: false; error: string } {
	const files = healerFiles(runId, testId);
	const state = healingState(runId, testId);
	if (!files || !state) return { ok: false, error: say().healerNotOnTest };
	if (state.status === 'running') return { ok: false, error: say().healerStillWorking };
	if (state.discarded) return { ok: true, kept: state.discardKept ?? [] };
	const originals = readJson(files.originals, originalsSchema);
	if (!originals) {
		if (state.changes.length > 0) return { ok: false, error: say().originalsMissing };
		save({ ...state, discarded: true, discardKept: [] });
		return { ok: true, kept: [] };
	}
	const kept: string[] = [];
	for (const [abs, original] of Object.entries(originals)) {
		// Only files the healer could change: the gate recorded them, but the file is data.
		if (!within(TESTS_ROOT, relative(TESTS_ROOT, abs))) continue;
		const now = readText(abs);
		if (now === original.before) continue;
		// No `after`: the session ended during the healer's change of this file.
		if (original.after !== undefined && now !== original.after) {
			kept.push(toPosix(relative(APP_ROOT, abs)));
			continue;
		}
		if (original.before === null) rmSync(abs, { force: true });
		else {
			mkdirSync(dirname(abs), { recursive: true });
			writeFileSync(abs, original.before);
		}
	}
	save({ ...state, unreviewed: undefined, discarded: true, discardKept: kept });
	settleRepair(runId, testId);
	return { ok: true, kept };
}

/**
 * A person has read the repair and runs it. Returns the test to run, which the caller starts with
 * `runBlocker` for this repair and settles with `settleRepair` once the run was accepted: a run
 * that is refused leaves the repair unread.
 */
export function repairToRun(
	runId: string,
	testId: string
): { ok: true; file: string; title: string; files: string[] } | { ok: false; error: string } {
	const state = healingState(runId, testId);
	if (!state) return { ok: false, error: say().healerNotOnTest };
	if (state.status === 'running') return { ok: false, error: say().healerStillWorking };
	if (state.discarded) return { ok: false, error: say().repairDiscarded };
	const [file = ''] = state.location.split(':');
	return { ok: true, file, title: state.title, files: state.unreviewed ?? [] };
}

/**
 * After the repair was read and its run started: who read it, and their name in its comment. The
 * signed file is still what the healer wrote, so a later "Discard the repair" puts it back.
 */
export function repairReviewed(runId: string, testId: string, files: string[], by?: string) {
	const state = storedState(runId, testId);
	if (!by || !state) return;
	save({ ...state, reviewedBy: by });
	const signed = signReviewed(files, by);
	const paths = healerFiles(runId, testId);
	const originals = paths && readJson(paths.originals, originalsSchema);
	if (!paths || !originals || signed.length === 0) return;
	let changed = false;
	for (const { abs, before, after } of signed) {
		const key = Object.keys(originals).find((path) => resolve(path) === abs);
		const original = key === undefined ? undefined : originals[key];
		if (!original || original.after !== before) continue;
		original.after = after;
		changed = true;
	}
	if (changed) writeFileSync(paths.originals, JSON.stringify(originals));
}

/**
 * What a run may run now: nothing while the healer or the planner is working, or while code nobody
 * has read holds up every run; else every test but the unread files (healer-review.ts). `reading`
 * is the code a person has just read, whose run is starting.
 */
export function runGate(reading?: { runId: string; testId: string }): ReviewGate {
	const healing = activeHealing();
	if (healing) return { block: say().healerBusy(healing.title) };
	const planning = planningBlock();
	if (planning) return { block: planning };
	return reviewGate(reading);
}

/**
 * Whether the healer's test tools may not run now: its own change is unread (its server, started
 * before, would load it), or code nobody has read holds up every run.
 */
function testCodeBlocked(own: { runId: string; testId: string }): boolean {
	try {
		return reviewGate().block !== undefined || openReview(own) !== null;
	} catch {
		return true;
	}
}
