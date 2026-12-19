import type { PreflightReport } from '../../../sap-tests/sap-plugin/preflight-problems.ts';
import type { SessionLine, SessionProblem } from './session-line.js';
import type { RunTestSet } from './test-sets.js';

/**
 * What a test drives, as far as the rule check needs it: SAP's UI technologies, OData services,
 * the demo tests, anything else. Which system a test signs in to is `SpecFile.system`.
 */
export type Surface = 'fiori' | 'webgui' | 'api' | 'demo' | 'other';

/** The kinds of locator the spec parser tells apart; the healer's saved state checks them too. */
export const LOCATOR_KINDS = [
	'ui5',
	'sid',
	'sid-path',
	'role',
	'label',
	'text',
	'testid',
	'placeholder',
	'css',
	'xpath',
	'other'
] as const;
export type LocatorKind = (typeof LOCATOR_KINDS)[number];

/** The kinds of step; the healer's saved state checks them too. */
export const STEP_KINDS = [
	'navigate',
	'login',
	'action',
	'assert',
	'wait',
	'helper',
	'group',
	'other'
] as const;
type StepKind = (typeof STEP_KINDS)[number];

type Severity = 'error' | 'warning' | 'info';

export interface Issue {
	rule: string;
	severity: Severity;
	/** In English; the pages word a known rule in the reader's language (issueText in i18n/finding.ts). */
	message: string;
	line: number;
	/** The kind of selector a no-css-xpath finding is about (css or xpath). */
	selector?: string;
}

export interface LocatorInfo {
	kind: LocatorKind;
	/** Locator call as readable text, e.g. `getByRoleUI5('Button', { text: 'Save' })` or `button('Save')`. */
	display: string;
	/** Set when the locator comes from a helpers/ function. */
	helper?: string;
	/**
	 * The control as the recorder's comment above the step names it, e.g. `the "Search" field`,
	 * for selectors that do not say it themselves (a Fiori elements ID).
	 */
	shown?: string;
}

export interface FlowStep {
	id: string;
	line: number;
	endLine: number;
	kind: StepKind;
	/** click, fill, toBeVisible, goto, SAPLogin, runTransaction … */
	action: string;
	/** For a call of a business block (sap-tests/blocks): the name it declares. */
	block?: string;
	locator?: LocatorInfo;
	value?: string;
	code: string;
	/** `beforeEach` steps are shared by every test in their scope. */
	hook?: boolean;
	issues: Issue[];
}

/**
 * A link from a test to a process imported from Signavio: the model, and the step of it the test
 * covers. Without a step the test covers the process as a whole. Written in the spec as a
 * Playwright annotation of type `signavio` with the description `<model ID>#<BPMN ID of the step>`.
 */
export interface ProcessLink {
	model: string;
	step?: string;
}

export interface SpecTest {
	/** Stable key across runs: `<file>::<title path>` */
	key: string;
	file: string;
	title: string;
	titlePath: string[];
	line: number;
	surface: Surface;
	steps: FlowStep[];
	issues: Issue[];
	/**
	 * The title is computed when the test runs (a loop or a template the parser cannot resolve), so
	 * `key` does not match a run's key; such a test is matched to runs by file and line.
	 */
	dynamic?: boolean;
	/** The steps of imported processes this test covers, its own and those of its describe blocks. */
	covers?: ProcessLink[];
	/**
	 * Its Playwright tags ("@destructive"), its own and those of its describe blocks, from the
	 * titles and the `tag` details as written in the file.
	 */
	tags?: string[];
}

export interface SpecFile {
	file: string;
	surface: Surface;
	/** The id of the system in sap-tests/systems.json whose sign-in its tests start with. */
	system?: string;
	/** That system's title. */
	systemTitle?: string;
	tests: SpecTest[];
	issues: Issue[];
	parseError?: string;
}

export type TestStatus = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
export type StepStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

export interface Attachment {
	name: string;
	contentType: string;
	/** Path relative to the run directory, served from /runs/<id>/files/<path>. */
	path: string;
}

export interface RunStep {
	stepId: string;
	parentId?: string;
	title: string;
	category: string;
	line?: number;
	/** Spec-relative file of the step's location, if inside sap-tests. */
	file?: string;
	startTime: string;
	duration?: number;
	error?: string;
}

export interface SkipNote {
	kind: 'skip' | 'fixme';
	reason?: string;
}

export interface RunTest {
	testId: string;
	key: string;
	file: string;
	title: string;
	line: number;
	status?: TestStatus;
	running?: boolean;
	duration?: number;
	retry?: number;
	/** A `test.fail()` test that failed as declared; its status is `passed`. */
	expectedFailure?: boolean;
	/**
	 * A sign-in from sap-tests/setup that saves the session the tests start with. Playwright runs
	 * it as a test, but it is no flow of a spec file.
	 */
	setup?: boolean;
	error?: { message: string; line?: number; file?: string };
	/**
	 * Why a skipped test did not run, as the test itself says: `fixme` marks a test as not ready,
	 * `skip` comes with the reason given in the code ("missing env: SAP_URL"). Not set for a test
	 * Playwright never started, such as one whose sign-in failed.
	 */
	skip?: SkipNote;
	steps: RunStep[];
	/**
	 * Set in a live snapshot for a test whose steps were left out to keep the snapshot small
	 * (LiveView); `steps` is then empty although the test has steps.
	 */
	stepsOmitted?: boolean;
	/** The steps and the error message of this test were deleted to save space (retention rules). */
	detailsRemoved?: boolean;
	attachments: Attachment[];
}

/**
 * What a page watching a running run needs besides the test list. A snapshot goes out to every
 * open page several times a second, so it carries the steps of the tests that are running and of
 * the tests in `file`, and the log only when asked for.
 */
export interface LiveView {
	/** Spec file whose tests keep their steps after they finished (the flow page shows one of them). */
	file?: string;
	log?: boolean;
}

export type RunStatus = 'running' | 'passed' | 'failed' | 'interrupted' | 'error';

export interface RunMeta {
	id: string;
	startedAt: string;
	finishedAt?: string;
	status: RunStatus;
	files: string[];
	grep?: string;
	/** The landscape it ran on (LandscapeInfo); none when each system ran on its first target. */
	target?: string;
	/**
	 * The commit of the test project the run's tests came from, and the files that differed from
	 * it (relative to the test project). None when the test project is no git repository.
	 */
	source?: { commit: string; changed: string[] };
	stats: { total: number; passed: number; failed: number; skipped: number };
	exitCode?: number | null;
	/** What a person called the run ("Regression before the December transport"). */
	name?: string;
	/** Their note on it. */
	note?: string;
	/** The run whose failed tests this one runs again ("Run failed again", failed-again.ts). */
	repeats?: string;
	/** The saved test set it ran (sap-tests/test-sets.json), as it was called then. */
	testSet?: RunTestSet;
}

/**
 * What a run in the queue waits for: runs that waited longer and come first (`turn`), a free
 * place (`full`, with the number of runs going), a run on the same system, the healer, the
 * planner or generator (`assistant`), or a workflow whose planner or generator waited longer for
 * no run to go (`workflow`). `next`: nothing; it starts in a moment.
 */
export type QueueWait =
	| { kind: 'next' }
	| { kind: 'turn' }
	| { kind: 'full'; runs: number }
	| { kind: 'system'; system: string; run: string }
	| { kind: 'healer'; title: string }
	| { kind: 'assistant' }
	| { kind: 'workflow' };

/** A run that waits in the queue (server/run-queue.ts), or that did not start when its turn came. */
export interface QueuedRun {
	id: string;
	queuedAt: string;
	files: string[];
	grep?: string;
	target?: string;
	/** The run whose failed tests it runs again. */
	repeats?: string;
	/** The saved test set it runs. */
	testSet?: RunTestSet;
	/** Who started it, with sign-in on. */
	by?: string;
	/** Its place in the queue, 1 for the next; none once it has a problem. */
	place?: number;
	waits?: QueueWait;
	/** Why it did not start when its turn came, in the reader's language where the app knows it. */
	problem?: string;
	/** Whether the person asking may take it out of the queue. */
	mayCancel: boolean;
}

/** The longest name and note a run can get. */
export const RUN_NAME_MAX = 80;
export const RUN_NOTE_MAX = 500;

export interface RunState extends RunMeta {
	tests: RunTest[];
	log: string[];
	hasReport: boolean;
	/** The report, screenshots, videos and traces of this run were deleted to save space. */
	artifactsRemoved?: boolean;
}

/** How many of a test's latest results the reliability table shows and the server sends. */
export const HISTORY_SHOWN = 15;

/** How many runs the run list loads at a time. */
export const RUNS_PER_PAGE = 100;

export interface StabilityRow {
	key: string;
	file: string;
	title: string;
	/**
	 * The latest HISTORY_SHOWN results, oldest → newest; runs where the test was skipped or
	 * interrupted are excluded. `streak` counts over the whole history.
	 */
	history: { runId: string; status: TestStatus }[];
	streak: number;
	lastStatus?: TestStatus;
}

/**
 * The name of a setting of the test project, an environment variable: the address, user and
 * password of each system in sap-tests/systems.json, the system the OData tests call, and an
 * optional browser path. The server knows the list (lib/server/systems.ts).
 */
export type SettingName = string;

/** A system the tests sign in to, as sap-tests/systems.json describes it. */
export interface SignInSystemInfo {
	id: string;
	title: string;
	description?: string;
	/** Not needed to get started: the Home page shows it as optional. */
	optional?: boolean;
	method: 'sapLogin' | 'ias' | 'form';
	/** The settings that hold its address, user and password. */
	env: { url: SettingName; user: SettingName; password: SettingName };
	/**
	 * Its further test users, each with its roles, the settings of its user name and password, and
	 * the language it signs in with, if it has one of its own.
	 */
	users: {
		id: string;
		roles: string[];
		env: { user: SettingName; password: SettingName };
		language?: string;
	}[];
	/** The folders a recording for this system can be saved in, each with its recorder. */
	record: RecordTarget[];
	/**
	 * The systems of a landscape its tests can run on (systems.json, `targets`), each with the
	 * settings of its own address, user and test users. The first has the system's own settings.
	 */
	targets?: SystemTargetInfo[];
}

/** One target of a system: where a run that chose its landscape goes. */
export interface SystemTargetInfo {
	id: string;
	title: string;
	protected?: boolean;
	env: SignInSystemInfo['env'];
	users: SignInSystemInfo['users'];
}

/** The targets of one id across the systems: what a run chooses (sap-plugin/landscape.ts). */
export interface LandscapeInfo {
	id: string;
	title: string;
	/** A run there needs a confirmation, and with sign-in on an admin. */
	protected: boolean;
	/** The ids of the systems that have a target of this id. */
	systems: string[];
}

/**
 * How a test is recorded: `ui5` with the UI5 recorder of sap-plugin (Fiori), `webgui` with the
 * Playwright-SAP recorder signed in to SAP, `web` with stock Playwright's codegen where the person
 * signs in.
 */
export type Recorder = 'ui5' | 'webgui' | 'web';

export interface RecordTarget {
	/** Under sap-tests/tests. */
	folder: string;
	recorder: Recorder;
	/** `ui5` only: where a recording without sign-in goes (a folder the system excludes). */
	noLoginFolder?: string;
}

/**
 * Where the AI runs. The company approved Vertex AI and Microsoft Foundry: Claude and any other
 * model only through these. `anthropic`, the direct API, is for local tests with the demo tests,
 * refused with sign-in on or on the network.
 */
export type AiProvider = 'vertex' | 'foundry' | 'anthropic';

/** How the app reaches the AI, from its settings (TEST_APP_AI and the provider's). No secrets. */
export interface AiStatus {
	provider: AiProvider | 'off';
	model?: string;
	/** Where the requests go, for example "Vertex AI, project lab, location eu". */
	where?: string;
	/** Names of the settings the provider still needs. */
	missing: string[];
	/** What is wrong with the settings; the AI is not used while this is set. */
	problem?: string;
}

/** The AI assistants an admin turns on or off (Settings). */
export type AiSwitch = 'planner' | 'generator' | 'healer';
export type AiSwitchState = {
	on: boolean;
	/** The setting that can fix the switch where the app is started. */
	setting: string;
	/** Fixed by that setting: not to be changed in the app. */
	fixed: boolean;
};

/** The answer of the AI to a short test request, or why there was none. */
export type AiCheck =
	| {
			ok: true;
			reply: string;
			/** The model that answered, as the provider reports it. */
			model: string;
			inputTokens?: number;
			outputTokens?: number;
			ms: number;
	  }
	| { ok: false; error: string };

/** Where a setting's value comes from: the system credential store, sap-tests/.env, or the app's environment. */
export type SettingSource = 'keychain' | 'file' | 'process';

export interface EnvStatus {
	testsDir: string;
	envFile: boolean;
	/** Whether the system credential store can be used on this machine. */
	keychain: boolean;
	/**
	 * `withheld`: a credential that is set but not used, because its system's URL now points at
	 * another host: one from .env or the environment when the URL saved in the app differs from the
	 * URL set there, one saved in the app (`keychain`) when the URL changed outside the app.
	 */
	vars: { name: SettingName; set: boolean; source?: SettingSource; withheld?: SettingSource }[];
	/** The systems of sap-tests/systems.json, in its order. */
	systems: SignInSystemInfo[];
	/** What is wrong with sap-tests/systems.json; `systems` is then empty. */
	systemsError?: string;
	/** The landscapes a run can choose (systems.json, `targets`); none when no system has targets. */
	landscapes: LandscapeInfo[];
	/** Stock Playwright in sap-tests, which runs the tests. */
	playwrightVersion?: string;
	/** Whether sap-tests/sap-plugin (the SAP locators for stock Playwright) is there. */
	sapPlugin: boolean;
	/** The Playwright-SAP fork in sap-tests/recorder, used to record WebGUI only. */
	recorderVersion?: string;
	/** The Node that runs Playwright; `warning` is set when it is not the supported major. */
	node: { path: string; version: string | null; warning: string | null };
}

/** A file the healer changed, as a unified diff against what it was before. */
/** A person who does not read code asked someone who does to read code an AI assistant wrote. */
export type ReviewAsk = {
	/** Their name, with sign-in on. */
	by?: string;
	at: string;
};

/** What a step's sentence is made of (step-text.ts): the page writes it in the person's language. */
export type StepWords = Pick<FlowStep, 'kind' | 'action' | 'block' | 'locator' | 'value'>;

/** The parts of a step a sentence needs, and nothing else of it. */
export const stepWords = ({ kind, action, block, locator, value }: StepWords): StepWords => ({
	kind,
	action,
	...(block ? { block } : {}),
	...(locator ? { locator } : {}),
	...(value === undefined ? {} : { value })
});

/** One test of a file as the words of its steps, for people who do not read code. */
export type TestSteps = { title: string; steps: StepWords[] };

/**
 * What a repair did to one step of a test (step-changes.ts). Numbers are those of the test after
 * the change.
 */
export type StepChange =
	| { change: 'changed'; n: number; now: StepWords; was: StepWords }
	| { change: 'added'; n: number; now: StepWords }
	| { change: 'removed'; was: StepWords };

/**
 * Code nobody has read yet, waiting for a person who reads code: a repair of the healer or the
 * tests of a generator session. Its test files run nowhere until then.
 */
export type OpenReview = {
	by: 'healer' | 'generator';
	/** The run of the repaired test, or the generator's session. */
	runId: string;
	testId: string;
	/** The repaired test, or the plan the generator wrote from. */
	title: string;
	/** Relative to the repository root. */
	files: string[];
	asked?: ReviewAsk;
};

interface HealerChange {
	/** Relative to the repository root, e.g. sap-tests/tests/fiori/a.spec.ts. */
	file: string;
	diff: string;
}

/**
 * The healer (.claude/agents/playwright-test-healer.md) working on one failed test of a run, or
 * what it found. Its changes stay in the working tree for a person to review.
 */
export interface HealerState {
	runId: string;
	testId: string;
	title: string;
	/** The test as Playwright locates it, relative to sap-tests/tests: `<file>:<line>`. */
	location: string;
	status: 'running' | 'finished' | 'failed' | 'stopped';
	startedAt: string;
	finishedAt?: string;
	/** What it did, one line per tool call, in English. */
	activity: string[];
	/** The same lines as data (session-line.ts), from which the page gets them in the reader's language. */
	lines?: SessionLine[];
	/** Its closing report: the cause, test or application, what it changed, the last result. */
	report?: string;
	error?: string;
	/** Why it ended, when the app says so itself: `error` in the reader's language. */
	problem?: SessionProblem;
	changes: HealerChange[];
	/** The changes were undone from this app. */
	discarded?: boolean;
	/** Files the undo left as they were, because someone changed them after the healer. */
	discardKept?: string[];
	/**
	 * Files of the repair that hold code nobody has read yet: they run nowhere until a person runs
	 * the repair from the run page or discards it.
	 */
	unreviewed?: string[];
	/** While unread: who asked for a review, and when. */
	asked?: ReviewAsk;
	/** Who read the repair and ran it, with sign-in on. */
	reviewedBy?: string;
	/**
	 * What the repair changed in the test's steps, as English sentences (`Step 4 now: …`): what a
	 * repair saved before `changedSteps`, and what an older version of the app reads.
	 */
	stepChanges?: string[];
	/** The same changes as data, from which the page writes each sentence in the person's language. */
	changedSteps?: StepChange[];
	/** The estimated cost of the model calls, in US dollars. */
	costUsd?: number;
}

/** A test file a generator session wrote, as it is now. */
export type GeneratedTest = {
	file: string;
	/** Null when the file is gone. */
	code: string | null;
	/** The hash of `code`: what a person confirms to have read. */
	hash: string | null;
	/** It still holds what the generator wrote, and no person has read it. */
	unread: boolean;
	/** What the generator's own runs of it showed, inside the run boundary; absent when it ran none. */
	ran?: GeneratorRuns;
	/** Its tests as step sentences; absent when the file is gone or cannot be read as tests. */
	steps?: TestSteps[];
};

/** The runs of one test in the generator session that wrote it. */
export type GeneratorRuns = {
	/** How often the session started it. */
	runs: number;
	/** How its latest run ended; absent while it runs, or when the session ended in it. */
	last?: 'passed' | 'failed';
	/** The generator wrote the file again after that run: the code as it is now has not run. */
	changed?: boolean;
	/**
	 * After a run that passed: whether a copy with the expected value of the last assertion changed
	 * failed (can-fail.ts). False means that assertion checks nothing; absent when nobody can tell.
	 */
	canFail?: boolean;
	/** The line of the value that was changed for it. */
	canFailLine?: number;
};

/**
 * One session of the planner (planner.ts): it explores an application and saves a test plan. Or of
 * the generator, which walks through a plan in the application and writes its tests.
 */
export interface PlannerState {
	id: string;
	/** The business process to plan, as the person described it. */
	flow: string;
	/** Where it started: a system's title, or the address of an application without sign-in. */
	target: string;
	status: 'running' | 'finished' | 'failed' | 'stopped';
	startedAt: string;
	finishedAt?: string;
	/** What it did, one line per tool call, in English. */
	activity: string[];
	/** The same lines as data (session-line.ts), from which the page gets them in the reader's language. */
	lines?: SessionLine[];
	/** Its closing report: what it planned, what it could not explore. */
	report?: string;
	error?: string;
	/** Why it ended, when the app says so itself: `error` in the reader's language. */
	problem?: SessionProblem;
	/**
	 * The plan it saved, from the repository root: sap-tests/specs/<name>.plan.md. For a generator
	 * session: the plan it writes tests from.
	 */
	plan?: string;
	/** Planner: the plan it started from, which it completes and saves in its place. */
	from?: string;
	/** With `from`: whether it saved. Until then the plan is as the person read it. */
	saved?: boolean;
	/** 'write' for a session of the generator, which writes tests from a plan; else the planner. */
	kind?: 'plan' | 'write';
	/** Generator: the test files it wrote, from the repository root. */
	tests?: string[];
	/** Generator: the runs of its own tests inside the run boundary, by file. */
	runs?: Record<string, GeneratorRuns>;
	/** Generator: what a person did with its tests after reading them. */
	review?: 'run' | 'kept' | 'discarded';
	/** Generator: who read them and ran or kept them, with sign-in on. */
	reviewedBy?: string;
	/** The estimated cost of the model calls, in US dollars. */
	costUsd?: number;
}

/**
 * The environment preflight's last answer for one landscape (src/lib/server/preflight.ts): what
 * the test project's checks found, or that its program failed (`broken`) or could not answer.
 */
export type PreflightResult =
	| { report: PreflightReport }
	| { failed: 'broken' | 'unavailable'; at: string };
