// The app's texts in English: the complete catalogue every other language is checked against and
// falls back to (catalogue.ts). Sentences are whole templates with named values, never pieces
// joined in code, so that a language can order them its own way. `{name}` in a text marks where a
// page puts a link (segments in catalogue.ts).
import type { BpProblem } from '../best-practices.js';
import type { StepState } from '../process-view.js';
import type { LinkAbout, ProcessStepKind, StepDifference } from '../signavio.js';
import type { ImportedFile, UftTarget } from '../uft.js';
import type { AiSwitch, Recorder, SettingSource } from '../types.js';
import type { PreflightProblem } from '../../../../sap-tests/sap-plugin/preflight-problems.ts';
import { cap, ended, targetEn, valueEn, type Target, type Value } from './grammar.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A name after a verb, in quotes; nothing without one. */
const quoted = (name?: string) => (name ? ` “${name}”` : '');
/** The landscape a run went to (systems.json, `targets`), and that a protected one was confirmed. */
const onTarget = (e: { target?: string; confirmed?: boolean }) =>
	e.target === undefined ? '' : ` on ${e.target}${e.confirmed ? ' (protected, confirmed)' : ''}`;

/** What an admin changed about a person (Settings → People). */
const PERSON_CHANGE = {
	madeAdmin: 'Made admin',
	madeMember: 'Made member',
	blocked: 'Blocked',
	unblocked: 'Unblocked',
	removed: 'Removed'
};

/** A process, or one of its steps, that tests are linked to: "the step "Check" of the process "Order"". */
/** What to tell a person who signs in through their company's sign-in page, not with a password. */
const SSO_HINT =
	'Where the workspace signs people in through single sign-on, the API needs a technical user with the API Edition licence and its own Signavio password.';

const linkedTo = (about: LinkAbout) =>
	about.step === undefined
		? `the process "${about.process}"`
		: `the step ${about.step.labelled ? `"${about.step.name}"` : about.step.name} of the process "${about.process}"`;

const PROCESS_KIND = {
	task: 'Task',
	subprocess: 'Sub-process',
	gateway: 'Decision',
	start: 'Start',
	end: 'End',
	event: 'Event'
} satisfies Record<ProcessStepKind, string>;

const CODEGEN_CHECK =
	'In the recorder’s toolbar at the top of the browser window, pick one of the “Assert” buttons (text, value or visibility), then click what the test should verify.';

export const en = {
	common: {
		counts: (n: { passed: number; failed: number; skipped: number }) =>
			`${n.passed} passed · ${n.failed} failed · ${n.skipped} skipped`,
		/** The same with the numbers marked, for a page to set them in bold. */
		countsMarked: '{passed} passed · {failed} failed · {skipped} skipped',
		underSecond: 'under a second',
		underSecondCap: 'Under a second',
		save: 'Save',
		cancel: 'Cancel',
		refresh: 'Refresh',
		test: 'Test',
		tests: 'Tests',
		result: 'Result',
		took: 'Took',
		duration: 'Duration',
		lastResult: 'Last result',
		showError: 'Show the error message',
		notFinished: 'This test did not finish successfully.',
		stoppedAt: (step: string) => `It stopped at this step: ${step}`,
		resultGone: 'This result no longer exists',
		seeAllResults: 'See all results',
		allTests: 'all tests',
		playwrightResult: 'Playwright result',
		playwrightResultTitle: "This test case in Playwright's HTML report",
		line: (line: number) => `Line ${line}: `,
		range: (from: number, to: number, total: number) => `${from}–${to} of ${total}`,
		previous: 'Previous',
		next: 'Next',
		search: 'Search'
	},

	status: {
		passed: 'Passed',
		failed: 'Failed',
		timedOut: 'Took too long',
		error: 'Could not run',
		interrupted: 'Stopped',
		running: 'Running',
		skipped: 'Skipped',
		pending: 'Waiting',
		notRun: 'Not run yet'
	} as Record<string, string>,

	format: {
		ms: (ms: string) => `${ms} ms`,
		seconds: (s: string) => `${s} s`,
		minutes: (min: number, s: number) => `${min} min ${s} s`,
		allTests: 'All tests',
		folder: (name: string) => `${name} tests`,
		testsIn: (count: number, file: string) =>
			`${count === 1 ? 'One test' : `${count} tests`} in ${file}`,
		surface: {
			fiori: 'Fiori / UI5',
			webgui: 'SAP WebGUI',
			api: 'SAP services (API)',
			demo: 'Demo',
			other: 'Other'
		} as Record<string, string>
	},

	shell: {
		subtitle: 'Run and check SAP tests',
		menu: 'Show or hide the menu',
		showBrowser: 'Show browser',
		showBrowserHint: 'Open a browser window when a test runs, so you can watch it',
		technical: 'Technical details',
		technicalHint: 'Also show file names, code and logs',
		language: 'Language',
		target: 'Run on',
		targetHint: 'The system of each landscape the tests run on (systems.json, "targets")',
		signOut: (name: string, admin: boolean) => `Sign out: ${name}${admin ? ' (admin)' : ''}`,
		pageTitle: (page: string) => `${page} · SAP Test Lab`
	},

	runTarget: {
		confirmTitle: 'Run on a protected system?',
		confirmText: (target: string) =>
			`${target} is protected. The tests create and change data there. Run them on ${target}?`,
		confirm: 'Run there',
		cancel: 'Cancel',
		protectedTag: 'protected',
		leftOut: (count: number) =>
			count === 1
				? 'One test of this run is tagged @destructive: it is left out there.'
				: `${count} tests of this run are tagged @destructive: they are left out there.`
	},

	nav: {
		home: 'Home',
		tests: 'Tests',
		blocks: 'Blocks',
		runs: 'Results',
		sets: 'Test sets',
		processes: 'Processes',
		recorder: 'Record a test',
		workflows: 'Workflows',
		import: 'Bring tests in',
		octane: 'Import from Octane',
		uft: 'Move from UFT',
		bestPractices: 'SAP Best Practices scripts',
		signavio: 'Processes from Signavio',
		tools: 'Tools',
		mfs: 'Mock PLC',
		idoc: 'Mock IDoc',
		odata: 'Mock OData',
		settings: 'Settings'
	} as Record<string, string>,

	home: {
		title: 'Home',
		runAll: 'Run all tests',
		runAllHint: 'Runs the tests of your SAP systems. The demo has its own button.',
		runEverything: 'Run everything',
		runEverythingHint: 'Also runs the demo and the tests of the plugin, the mocks and the recorder',
		demo: 'Try the demo',
		running: (n: number) =>
			n === 1 ? 'Tests are running right now.' : `${n} runs are going right now.`,
		watch: 'Watch the progress',
		watchRun: (n: number) => `Watch run ${n}`,
		waiting: (n: number) =>
			n === 1 ? 'One run waits in the queue.' : `${n} runs wait in the queue.`,
		openQueue: 'See the queue',
		systemsError:
			'The list of systems the tests sign in to cannot be read, so no test can run until it is fixed.',
		startTitle: 'Getting started',
		startSubtitle:
			'A test clicks through SAP the way a person would and checks that everything works.',
		demoText:
			'Three example tests that need no SAP system. One of them fails on purpose, so you see what a problem looks like.',
		demoAgain: 'Run it again',
		sapTitle: 'Connect your SAP test system',
		sapText: 'Enter its address and a test user once. Tests that need SAP are skipped until then.',
		change: 'Change',
		openSettings: 'Open Settings',
		askConnect: 'Ask an admin to connect it.',
		recordTitle: 'Record your own test',
		recordText:
			'Click through a task in SAP once; the app saves your steps as a test you can repeat.',
		record: 'Record a test',
		setupTitle: 'Setup',
		setupSubtitle: 'What the tests need to run',
		testTools: 'Test tools',
		ready: 'Ready',
		notInstalled: 'Not installed',
		notSetUp: 'Not set up',
		optional: '(optional)',
		toolsMissing: 'Ask the person who installed this app to run its setup again.',
		changeConnection: 'Change the connection',
		setUpConnection: 'Set up the connection',
		askConnection: 'Ask an admin to set up the connection.',
		checkSystems: 'Check the systems',
		checking: 'Checking…',
		checkHint:
			'Signs in as each test user, asks the SAP services and checks that the test data still holds, without changing anything.',
		checkedAt: (when: string) => `Checked ${when}`,
		checkReady: 'Ready for the tests',
		checkProblems: (n: number) => plural(n, 'problem'),
		checkNothing:
			'Nothing to check: no system that signs in with SAP’s own login and no SAP services are set up.',
		checkFailed: {
			broken:
				'The check could not run: the test project reports an error. Start a run to see it in the log.',
			unavailable: 'The check did not answer. Try again, or ask the person who installed this app.'
		},
		checkWhat: {
			service: (name: string) => (name ? `Service ${name}` : 'The address of the SAP services'),
			user: (name: string) => (name ? `Test user ${name}` : 'Its own user'),
			order: 'A sales order to copy the codes from',
			testData: (name: string) => (name ? `Test data “${name}”` : 'The test data file')
		},
		checkStatus: (status: number) => `(HTTP ${status})`,
		playwright: (version: string, plugin: boolean) =>
			`Playwright ${version}${plugin ? ' with SAP plugin' : ', SAP plugin missing'}`,
		playwrightMissing: 'Playwright not installed',
		recorder: (version: string) => `Recorder: Playwright-SAP ${version}`,
		recorderMissing: 'Recorder not installed',
		node: (version: string | null | undefined) => `Node ${version ?? 'unknown'}`,
		envFound: '.env found',
		noEnv: 'no .env',
		settingsWhere:
			'Set under Settings (system credential store) or in sap-tests/.env. Values never reach the browser.',
		yourTests: 'Your tests',
		testsInFiles: (tests: number, files: number) => `${tests} tests in ${files} files`,
		testCount: (tests: number) => `${tests} tests`,
		warnings: (n: number) => (n ? plural(n, 'quality warning') : 'No quality warnings'),
		warningsText:
			'Quality warnings point at steps that are written in a fragile way, or at tests nobody has signed off yet. The tests still run.',
		seeAll: 'See all tests',
		latestTitle: 'Latest result',
		nothingYet: 'Nothing has run yet',
		took: (duration: string) => `Took ${duration}`,
		stillRunning: 'Still running…',
		skippedNeedSap: 'Skipped tests need the SAP connection.',
		openResult: 'Open this result',
		startWithDemo: 'Start with “Try the demo” to see how a test run looks.',
		reliability: (stable: number, total: number, target: number, technical: boolean) =>
			`Reliability: ${stable} of ${total} tests passed ${target} times in a row${technical ? ' (guide §4.8)' : ''}`,
		reliabilityText: (target: number) =>
			`A test counts as reliable once it has passed ${target} times in a row. Each dot is one run, oldest first: green passed, red failed. Click a dot to open that run.`,
		passesInARow: 'Passes in a row',
		history: 'History',
		streak: (n: number, target: number) => `${n} of ${target}`,
		noneFinished:
			'Nothing has finished yet. Tests that were skipped because the SAP connection is missing do not count.'
	},

	tests: {
		title: 'Tests',
		filter: 'Filter by system',
		all: 'All',
		search: 'Search tests',
		searchName: 'Search tests by name',
		lookForNew: 'Look for new tests',
		noMatch: (q: string) => `No test matches “${q}”`,
		searchLooks: (group: string | undefined) =>
			group === undefined
				? 'The search looks at the names of the tests.'
				: `The search looks at the names of the tests in ${group}.`,
		showAll: 'Show all tests',
		noTests: 'No tests here',
		getStarted: (technical: boolean): string =>
			technical
				? '{record} to get started, or add a spec under sap-tests/tests.'
				: '{record} to get started.',
		record: 'Record a test',
		runFile: (n: number) => (n === 1 ? 'Run this test' : `Run these ${n} tests`),
		parseError: (error: string | undefined) =>
			`This test could not be read, so it is not listed. Someone who writes the tests needs to fix it${error === undefined ? '.' : `: ${error}`}`,
		lineOf: (line: number, dynamic: boolean) =>
			`line ${line}${dynamic ? ' · title generated at run time' : ''}`,
		steps: 'Steps',
		quality: 'Quality check',
		actions: 'Actions',
		noIssues: 'No issues',
		destructive: 'destructive',
		destructiveHint:
			'Tagged @destructive: never runs on a protected system (pre-production), even when the run there is confirmed.',
		viewSteps: 'View steps',
		run: 'Run',
		hidden: (n: number) =>
			`${plural(n, 'file')} with tests of the app's own tools ${n === 1 ? 'is' : 'are'} not listed. “Technical details” in the top bar shows them.`,
		pick: 'Pick this test for a test set',
		pickFile: 'Pick every test of this file for a test set',
		picked: (n: number) => (n === 1 ? '1 test picked' : `${n} tests picked`),
		saveAsSet: 'Save as test set',
		clearPicks: 'Clear'
	},

	sets: {
		title: 'Test sets',
		intro:
			'A test set is a selection of tests to run again and again: the smoke tests, the regression of a process, the tests of a release. It is kept with the tests (sap-tests/test-sets.json), so a change to it is reviewed like a change to a test.',
		new: 'New test set',
		none: 'No test set yet',
		noneHint: 'Make one here, or pick tests on the {tests} and save them as a set.',
		testsPage: 'Tests page',
		fileBroken: (problem: string) =>
			`sap-tests/test-sets.json cannot be read, so no test set is shown: ${problem}`,
		name: 'Name',
		description: 'Description',
		tests: 'Tests',
		file: 'File',
		lastRun: 'Last run',
		actions: 'Actions',
		count: (n: number) => plural(n, 'test'),
		unmatched: (n: number) => (n === 1 ? 'A rule finds no test' : `${n} rules find no test`),
		notRun: 'Not run yet',
		run: 'Run',
		edit: 'Change',
		delete: 'Delete',
		deleteConfirm: (name: string) => `Delete the test set "${name}"? Its runs stay in Results.`,
		gone: 'This test set is no longer there: it may have been deleted meanwhile.',
		all: 'All test sets',
		takes: 'Takes the tests',
		leavesOut: 'Leaves out the tests',
		or: 'or',
		picks: (n: number) => (n === 1 ? 'Picks this test now' : `Picks these ${n} tests now`),
		picksNone: 'Picks no test now, so it cannot run.',
		tooMany: (entries: number, max: number) =>
			`Picks ${entries} files and tests, and a run takes at most ${max}: narrow its rules.`,
		lost: 'These rules find no test now: a test may have been renamed, moved or deleted.',
		results: (n: number) =>
			n === 0 ? 'No run yet' : n === 1 ? 'Its run in Results' : `Its ${n} runs in Results`,
		rule: {
			test: (title: string) => `the test "${title}"`,
			file: (file: string) => `in the file ${file}`,
			folder: (folder: string) => `in the folder ${folder}`,
			tag: (tag: string) => `tagged ${tag}`,
			process: (process: string) => `linked to the process "${process}"`,
			step: (step: string, process: string) => `linked to the step "${step}" of "${process}"`,
			name: (text: string) => `whose name contains "${text}"`
		},
		editor: {
			newTitle: 'New test set',
			editTitle: (name: string) => `Change the test set "${name}"`,
			name: 'Name',
			namePlaceholder: 'Smoke, O2C regression, Release 2026.12',
			description: 'Description',
			takes: 'Take the tests that match any of these rules',
			leavesOut: 'Then leave out the tests that match any of these',
			noneLeftOut: 'None left out.',
			add: 'Add a rule',
			remove: 'Remove this rule',
			kind: 'Kind of rule',
			value: 'Value',
			kinds: {
				test: 'This test',
				file: 'Tests in the file',
				folder: 'Tests in the folder',
				tag: 'Tests tagged',
				process: 'Tests linked to the process',
				name: 'Tests whose name contains'
			},
			placeholder: {
				test: 'Pick a test',
				file: 'Pick a file',
				folder: 'Pick a folder',
				tag: '@smoke',
				process: 'Pick an imported process',
				name: 'Text in the name of the test or its file'
			},
			wholeProcess: 'The whole process',
			step: 'Step',
			noProcess: 'No process is imported yet: import one on "Processes from Signavio".',
			picks: (n: number) => (n === 1 ? 'Picks 1 test now.' : `Picks ${n} tests now.`),
			picksNone: 'Picks no test now.',
			needName: 'Give the set a name.',
			needRule: 'Add a rule that takes tests.',
			save: 'Save',
			cancel: 'Cancel',
			saved: 'Saved. With git managed by the app, the change is committed like a saved test.'
		}
	},

	blocks: {
		title: 'Blocks',
		/** `{tests}` is the link to the Tests page. */
		plain:
			'The business steps tests are built from, such as “Create sales order in Fiori”. Each block takes inputs, hands outputs on to the next block, and is fixed once for every test that uses it. The {tests} use them.',
		technical:
			'The blocks of sap-tests/blocks (sap-tests/sap-plugin/block.ts): each a named step with inputs and outputs declared with zod, read by loading the files (sap-plugin/blocks-report.ts) without running a block. “Used by” comes from the imports of the spec files.',
		testsLink: 'Tests',
		lookAgain: 'Read the blocks again',
		emptyTitle: 'No blocks yet',
		emptyText: 'Someone who writes tests adds blocks under sap-tests/blocks.',
		broken:
			'The blocks cannot be read: the part of the test project that declares them does not load. Someone who writes the tests needs to fix it.',
		unavailable:
			'The blocks could not be read just now. Try again; if it stays, the app log says why.',
		waiting: (reason: string) =>
			`The blocks are not read now: reading them loads their code, and code there waits for a person to read it. ${reason}`,
		problems: (n: number) =>
			n === 1
				? 'One block file has a problem and is left out or incomplete. Someone who writes the tests needs to fix it.'
				: `${n} block files have problems and are left out or incomplete. Someone who writes the tests needs to fix them.`,
		count: (n: number) => plural(n, 'block'),
		checkedOn: (release: string) => `Checked on ${release}`,
		notChecked: 'Not yet checked on SAP',
		notCheckedHint:
			'Nobody has recorded an SAP release this block ran on. It may need its steps recorded again on the real screens.',
		inputs: 'Inputs',
		outputs: 'Outputs',
		noInputs: 'Takes no inputs',
		noOutputs: 'Returns nothing; the test checks the screen it leaves.',
		field: 'Field',
		kind: 'Kind',
		required: 'Required',
		optional: 'Optional',
		alwaysThere: 'Always there',
		mayBeEmpty: 'May be empty',
		defaultValue: (value: string) => `Default: ${value}`,
		kinds: {
			text: 'Text',
			number: 'Number',
			integer: 'Whole number',
			boolean: 'Yes or no',
			choice: 'One of',
			list: 'List',
			object: 'Group of values',
			other: 'Value'
		} as Record<string, string>,
		listOf: (kind: string) => `List of ${kind.toLowerCase()}`,
		usedBy: 'Used by',
		notUsed: 'No test uses this block yet.',
		source: (file: string, name: string) => `${file} · export ${name}`
	},

	runs: {
		title: 'Results',
		failedAgain: 'Run failed again',
		nothingYet: 'Nothing has run yet',
		empty: 'Run tests from the {home} or the {tests}; every run is listed here afterwards.',
		homePage: 'home page',
		testsPage: 'tests page',
		run: 'Run',
		tests: 'Tests',
		whatRan: 'What ran',
		target: 'Ran on',
		allTargets: 'All systems',
		set: 'Test set',
		allSets: 'All test sets',
		ofSet: (name: string) => `Test set "${name}"`,
		noneOfSet: (name: string) => `No run of the test set "${name}" yet`,
		noneOnTarget: (target: string) => `No run on ${target} yet`,
		showing: (shown: number, total: number) => `Showing ${shown} of ${total} results`,
		older: 'Show older results',
		queue: {
			title: 'Waiting to run',
			place: 'Place',
			queued: 'Queued',
			by: 'Started by',
			waitsFor: 'Waits for',
			cancel: 'Take out of the queue',
			clear: 'Remove',
			notStarted: 'Did not start',
			next: 'Starts in a moment',
			turn: 'Runs that waited longer on the same system',
			full: (runs: number) =>
				runs === 1 ? 'The run that is going' : `A free place: ${runs} runs are going`,
			system: 'A run on the same system: {system}, {run}',
			theRun: 'the run going',
			healer: (title: string) => `The healer, which is working on "${title}"`,
			assistant: 'The planner or the generator, which is working',
			workflow: 'A workflow that waited longer: its AI session starts when no run is going'
		},
		queuedNow: (place: number) =>
			place === 1
				? 'The run waits in the queue and starts as soon as it can.'
				: `The run waits in the queue, at place ${place}.`
	},

	run: {
		from: (when: string) => `Run from ${when}`,
		/** The commit of the test project a run's tests came from, and how many files differed from it. */
		testsAt: (commit: string, changed: number) =>
			`Tests at ${commit}${changed === 0 ? '' : `, ${changed} ${changed === 1 ? 'file' : 'files'} changed`}`,
		rename: (named: boolean): string => (named ? 'Change the name' : 'Name this run'),
		stop: 'Stop',
		again: 'Run again',
		failedAgain: (n: number): string =>
			n === 1 ? 'Run the failed test again' : `Run the ${n} failed tests again`,
		repeats: 'Runs again the tests that failed in {run}.',
		repeatsGone: 'Runs again the tests that failed in an earlier run, which is no longer kept.',
		repeatedIn: 'Its failed tests ran again in {runs}.',
		tooManyFailed: (n: number, max: number): string =>
			`${n} tests failed, and one run starts at most ${max} by name. Start them by file on the Tests page.`,
		noneFailed: 'No test failed, only the sign-in. Run the whole run again.',
		summary: 'Summary to print',
		playwrightReport: 'Playwright report',
		fullReport: 'Full report',
		name: 'Name',
		namePlaceholder: 'For example: Regression before the December transport',
		note: 'Note',
		notePlaceholder: 'What the person you hand this to should know',
		detailsRemoved:
			'This run is older, so the steps and error messages of its tests were removed to save space. Which tests passed and failed is kept.',
		artifactsRemoved:
			'The report, screenshots, videos and traces of this run were removed to save space. Its results are kept.',
		progress: 'Progress',
		progressValue: (done: number, total: number) => `${done} of ${total} tests`,
		exit: (code: number) => ` · exit ${code}`,
		expectedFailure: (technical: boolean): string =>
			technical ? 'failed as expected (test.fail)' : 'failed as expected',
		signOutText:
			'Ends the SAP session the tests of this run used and deletes the saved session, so nothing a failed test recorded can be used to sign in.',
		signInText:
			"Signs in once for the tests of this run, which start signed in. It runs without a trace or video, so the password stays out of the run's records.",
		viewSteps: 'View the steps',
		inFullReport: 'This test in the full report',
		traceTitle: 'Opens the Playwright trace viewer',
		replayTechnical: 'Replay step by step (trace viewer)',
		replay: 'Replay the test',
		runTestAgain: 'Run this test again',
		reportProblem: 'Report a problem',
		copied: 'The text below is copied. Paste it into a ticket or a message to the developer.',
		copyIt: 'Copy the text below into a ticket or a message to the developer.',
		setupSkipped: (system: string) =>
			`Signing in was left out because the connection to ${system} is not set up; the tests that need it were skipped too.`,
		setItUp: 'Set it up in Settings',
		askSetUp: 'An admin of this app can set it up in Settings.',
		signOutFailed:
			"Signing out did not finish. The tests ran and their results stand; the SAP session ends by the system's own time limit.",
		signInFailed: (picture: boolean): string =>
			picture
				? 'Signing in failed, so the tests that need it did not run. Check the user and password in {settings}; the picture below shows the screen at that moment.'
				: 'Signing in failed, so the tests that need it did not run. Check the user and password in {settings}.',
		settings: 'Settings',
		whereStopped: (picture: boolean): string =>
			picture
				? '“View the steps” shows where it stopped, and the picture below shows the screen at that moment.'
				: '“View the steps” shows where it stopped.',
		timeline: 'Step timeline',
		attachment: (name: string, title: string) => `${name} of ${title}`,
		download: (name: string) => `Download ${name}`,
		log: 'Technical log'
	},

	summary: {
		back: 'Back to the result',
		print: 'Print or save as PDF',
		started: 'Started',
		whatRan: 'What ran',
		testedOn: 'Tested on',
		target: 'Landscape',
		notFinal: 'This run has not finished yet; the results below are not final.',
		signingIn: 'Signing in',
		expectedFailure: ' (failed as expected)',
		signInFailed: 'Signing in failed, so the tests that need it did not run.',
		screen: (title: string) => `The screen when ${title} stopped`,
		detailsRemoved:
			'This run is older: the steps and error messages of its tests were removed to save space.',
		made: (when: string) => `SAP Test Lab · summary made ${when}`
	},

	flow: {
		gone: 'This test no longer exists',
		back: 'Back to all tests',
		subtitle: (withRun: boolean): string =>
			withRun
				? 'What this test does, step by step, from top to bottom, and how each step went'
				: 'What this test does, step by step, from top to bottom',
		generatedTitle: 'generated title',
		showRun: 'Show the run from',
		live: '● live',
		runThis: 'Run this test',
		detailsRemoved:
			'The selected run is older, so how each step went was removed to save space. The result of the test is kept. Pick a newer run or press “Run this test”.',
		notInRun:
			'This test was not part of the selected run, so the steps show no results. Pick another run or press “Run this test”.',
		retry: (n: number) => ` · retry ${n}`,
		openRun: 'Open the whole run',
		stoppedRed: 'The test stopped at the step marked in red. The steps after it were not reached.',
		screen: 'The screen when the test stopped',
		replay: 'Replay step by step',
		screenshot: 'Screenshot',
		hookStep: 'This step runs before every test in this group.',
		notReached: 'Not reached',
		tookStep: (duration: string) => `took ${duration}`,
		runToSee: 'Run the test to see how this step goes.',
		kind: 'Kind',
		locator: 'Locator',
		via: (helper: string) => ` via helpers/${helper}`,
		value: 'Value',
		lines: 'Lines',
		calls: 'Playwright calls',
		clickTechnical: 'Click a step to see its locator, rule findings and Playwright calls.',
		click: 'Click a step to see what it does and how it went.',
		quality: (counts: string, what: string) =>
			`Quality check: ${counts}, marked on the steps. ${what}`,
		end: (status: string | undefined) => (status ? `Test ${status.toLowerCase()}` : 'End'),
		beforeEvery: 'Before every test',
		stepRunning: 'running…',
		stepFailed: 'Failed',
		stepDone: 'Done',
		stepNotReached: 'not reached'
	},

	history: {
		label: 'Run history, oldest to newest',
		dot: (status: string) => `${status} – open this run`,
		dotLabel: (id: string, status: string) => `Run ${id}: ${status}`
	},

	settingsLink: {
		open: 'Open Settings',
		ask: 'Ask an admin to set this up.'
	},

	reviews: {
		title: 'Waiting for a review',
		subtitle:
			'Tests an AI assistant wrote or repaired. They do not run until someone who reads test code has read them; all other tests do.',
		nobodyAsked: 'Nobody has asked for a review yet.',
		note: 'Reading the code needs “Technical details” on. If you do not read code, open it and ask for a review: it then shows here for your colleagues.',
		asked: (by: string | undefined, when: string) =>
			by ? `${by} asked for a review on ${when}.` : `A review was asked for on ${when}.`,
		generated: (plan: string) => `Tests the AI wrote from the plan ${plan}`,
		repair: (title: string) => `The healer's repair of “${title}”`
	},

	quality: {
		title: 'Quality check',
		help: 'What the quality check means',
		intro:
			'The app reads how each test is written and looks for habits that make tests break or prove little. It says nothing about SAP, and nothing about whether the test passed.',
		label: { error: 'Problem', warning: 'Warning', info: 'Tip' } as Record<string, string>,
		what: {
			error:
				'The test is likely to break, or may pass without proving anything. Pass it on to whoever maintains the test before you rely on its result.',
			warning:
				'The test works, but something in it tends to cause trouble later. You can run it; mention it to whoever maintains the test.',
			info: 'A suggestion that would make the test sturdier. You can ignore it.'
		} as Record<string, string>,
		none: 'The check found nothing to improve.',
		noIssues: 'No issues',
		lead: {
			error: 'Problem to pass on to whoever maintains this test',
			warning: 'Warning for whoever maintains this test; you can still run it',
			info: 'Tip for whoever maintains this test; you can ignore it'
		} as Record<string, string>,
		count: (level: string, n: number) =>
			plural(n, { error: 'problem', warning: 'warning', info: 'tip' }[level] ?? level)
	},

	/** What the environment preflight found wrong (sap-tests/sap-plugin/preflight-problems.ts). */
	preflight: {
		refused: 'the user was refused: wrong password, locked, or its password expired',
		refusedBefore:
			'the user was refused at an earlier check and its settings have not changed since, so it is not tried again for half an hour: each try counts towards a lock in SAP',
		forbidden: 'the user signed in but may not use it',
		inactive: 'it is not there: the service is not active in SAP Gateway',
		answered: 'it answered with an unexpected status',
		redirected:
			'it sends the sign-in on to another page (single sign-on), which this check cannot follow',
		noAnswer: 'no answer: the system is not reachable from here, or took too long',
		unexpected:
			'the check failed on something it did not expect: an answer it cannot read, or a fault of the check itself',
		mockOtherFile:
			'the API calls the OData mock, which knows only the values of its own file, not those of this one',
		notAllowed: 'its address is not one the tests may run on, so nothing was sent',
		insecure:
			'its address starts with http://, so the password would cross the network unencrypted; nothing was sent',
		noOrderToCopy:
			'there is no unblocked standard sales order with a material that a test did not create',
		templateNoStock: 'its material has no unrestricted-use stock in its plant',
		valuesFile:
			'the values file cannot be read or does not match the catalog, so no value was checked',
		customerMissing:
			'the customer is not in its sales area, or is marked for deletion there or as a whole',
		customerBlocked: 'the customer has an order block, in its sales area or as a whole',
		customerNotBlocked: 'the customer no longer has an order block in its sales area',
		materialMissing:
			'the material does not exist, is blocked as a whole, or is marked for deletion',
		materialNotSold:
			'the material is not sold in the sales area, or is blocked or marked for deletion there',
		materialNotInPlant: 'the material has no plant data in its plant',
		materialInPlant: 'the material now has plant data in the plant',
		materialHasStock: 'the material now has unrestricted-use stock in its plant',
		materialLowStock:
			'the material has less unrestricted-use stock than the test orders in any of its plants'
	} satisfies Record<PreflightProblem, string>,

	skip: {
		system: (system: string) =>
			`This test did not run because the connection to ${system} is not set up.`,
		settings: (settings: string) =>
			`This test did not run because a setting it needs is missing: ${settings}.`,
		signIn: (system: string | undefined) =>
			system
				? `This test did not run because signing in to ${system} failed.`
				: 'This test did not run because signing in failed.',
		notReady:
			'This test is marked as not ready, so it did not run. A test brought in from another tool stays like this until its steps are filled in.',
		testData: (entry: string | undefined) =>
			`This test did not run because the test data for this system has no ${entry ? `"${entry}"` : 'value it needs'}. Pass this on to whoever maintains the tests.`,
		mockPlc: 'This test did not run because no Mock PLC was running for it.',
		other: (reason: string) => `This test was skipped. The reason the test gives: ${reason}`,
		environment: (entry: string, problem: string) =>
			`This test did not run because its test data no longer holds in the system: “${entry}”, ${problem}. Pass this on to whoever maintains the test data.`,
		likelySystem: (system: string) =>
			`This test was skipped. The run did not record why; the connection to ${system} is not set up at the moment, which is the likely reason.`,
		unknown: 'This test was skipped, and the run did not record why.'
	},

	handover: {
		runFrom: (when: string) => `Run from ${when}`,
		problem: (title: string) => `Problem in the test "${title}"`,
		result: 'Result',
		what: 'What happened',
		step: 'Step',
		system: 'System',
		when: 'When',
		run: 'Run',
		page: 'Result page',
		developer: 'For the developer',
		test: 'Test',
		error: 'Error message'
	},

	step: {
		demoPage: 'Open the built-in demo page',
		reload: 'Reload the page',
		back: 'Go back one page',
		forward: 'Go forward one page',
		openAny: 'Open a page',
		openHost: (host: string) => `Open ${host}`,
		openValue: (v: Value) => `Open ${valueEn(v)}`,
		waitSeconds: (seconds: number) => `Wait ${seconds} second${seconds === 1 ? '' : 's'}`,
		waitReady: 'Wait until the page is ready',
		click: (t: Target) => `Click ${targetEn(t)}`,
		dblclick: (t: Target) => `Double-click ${targetEn(t)}`,
		fill: (v: Value, t: Target) => `Enter ${valueEn(v)} in ${targetEn(t)}`,
		clear: (t: Target) => `Clear ${targetEn(t)}`,
		check: (t: Target) => `Tick ${targetEn(t)}`,
		uncheck: (t: Target) => `Untick ${targetEn(t)}`,
		choose: (v: Value, t: Target) => `Choose ${valueEn(v)} in ${targetEn(t)}`,
		hover: (t: Target) => `Point at ${targetEn(t)}`,
		focus: (t: Target) => `Go to ${targetEn(t)}`,
		blur: (t: Target) => `Leave ${targetEn(t)}`,
		upload: (t: Target) => `Upload a file to ${targetEn(t)}`,
		drag: (t: Target) => `Drag ${targetEn(t)}`,
		press: (key: string) => (key ? `Press the ${key} key` : 'Press the key'),
		type: (v: Value) => `Type ${valueEn(v)}`,
		/** An action the app has no words for, by its name in the code. */
		action: (action: string, t: Target) => cap(`${action} ${targetEn(t)}`),
		url: (negated: boolean) => `Check that the right page ${negated ? 'did not open' : 'opened'}`,
		pageTitle: (v: Value, negated: boolean) =>
			`Check that the page title ${negated ? 'is not' : 'is'} ${valueEn(v)}`,
		/** Per matcher: what is true about the target when the check passes, and its opposite. */
		states: {
			toBeVisible: ['is shown', 'is not shown'],
			toBeHidden: ['is not shown', 'is shown'],
			toBeAttached: ['exists', 'does not exist'],
			toBeEnabled: ['can be used', 'cannot be used'],
			toBeDisabled: ['cannot be used', 'can be used'],
			toBeEditable: ['can be edited', 'cannot be edited'],
			toBeChecked: ['is ticked', 'is not ticked'],
			toBeFocused: ['is selected', 'is not selected'],
			toBeEmpty: ['is empty', 'is not empty']
		} as Record<string, [string, string]>,
		state: (t: Target, state: string) => `Check that ${targetEn(t)} ${state}`,
		says: (t: Target, v: Value, negated: boolean) =>
			`Check that ${targetEn(t)} ${negated ? 'does not say' : 'says'} ${valueEn(v)}`,
		contains: (t: Target, v: Value, negated: boolean) =>
			`Check that ${targetEn(t)} ${negated ? 'does not contain' : 'contains'} ${valueEn(v)}`,
		hasValue: (t: Target, v: Value, negated: boolean) =>
			`Check that ${targetEn(t)} ${negated ? 'does not have the value' : 'has the value'} ${valueEn(v)}`,
		count: (t: Target, n: string, negated: boolean) =>
			`Check that ${targetEn(t)} ${negated ? 'does not appear this many times:' : 'appears this many times:'} ${n}`.trimEnd(),
		checkThis: (t: Target) => `Check ${targetEn(t)}`,
		service: {
			'odata.getAll': 'Read data from the SAP service',
			'odata.getByKey': 'Read one entry from the SAP service',
			'odata.create': 'Create an entry in the SAP service',
			'odata.update': 'Change an entry in the SAP service',
			'odata.delete': 'Delete an entry in the SAP service',
			'odata.batch': 'Send several requests to the SAP service at once',
			'odata.request': 'Call the SAP service'
		} as Record<string, string>,
		serviceOn: (call: string, what: string) => `${call}: ${what}`,
		boundData: (t: Target) => `Read the entries loaded in ${targetEn(t)}`,
		modelProperty: (t: Target) => `Read a value behind ${targetEn(t)}`,
		pendingChanges: 'Look for unsaved changes',
		repeat: 'Repeat the next steps',
		depending: 'Depending on the situation',
		tryNext: 'Try the next steps',
		other: 'Other step',
		login: 'Log in to SAP',
		group: 'Group of steps',
		// What a repair did to a step (step-changes.ts).
		changed: (n: number, now: string, was: string): string =>
			`Step ${n} now: ${ended(now)} It was: ${was}`,
		added: (n: number, now: string): string => `New step ${n}: ${now}`,
		removed: (was: string): string => `Step removed: ${was}`
	},

	failure: {
		readForbidden: (received: string) =>
			`The test read ${received}, which is exactly what it must not be.`,
		expectedGot: (expected: string, received: string) =>
			`The test expected ${expected}, but got ${received}.`,
		pageSame: (received: string) => `The page did not change: its address was still ${received}.`,
		pageWrong: (received: string) => `The expected page did not open. The address was ${received}.`,
		titleNot: (expected: string) => `Expected the page title not to be ${expected}, but it was.`,
		title: (expected: string, received: string | null) =>
			`Expected the page title to be ${expected}, but ${received === null ? 'it was empty' : `it was ${received}`}.`,
		notAppeared: (t: Target) => cap(`${targetEn(t)} did not appear.`),
		notAppearedCheck: (t: Target) =>
			cap(`${targetEn(t)} did not appear, so it could not be checked.`),
		textNot: (t: Target, how: 'say' | 'contain' | 'pattern', expected: string) =>
			`Expected ${targetEn(t)} not to ${{ say: 'say', contain: 'contain', pattern: 'match the pattern' }[how]} ${expected}, but it did.`,
		text: (
			t: Target,
			how: 'say' | 'contain' | 'pattern',
			expected: string,
			received: string | null
		) =>
			`Expected ${targetEn(t)} to ${{ say: 'say', contain: 'contain', pattern: 'match the pattern' }[how]} ${expected}, but ${received === null ? 'it was empty' : `it said ${received}`}.`,
		valueNot: (t: Target, expected: string) =>
			`Expected ${targetEn(t)} not to have the value ${expected}, but it did.`,
		value: (t: Target, expected: string, received: string | null, pattern: boolean) => {
			const had = received === null ? 'it was empty' : `it had ${received}`;
			return pattern
				? `Expected the value of ${targetEn(t)} to match the pattern ${expected}, but ${had}.`
				: `Expected ${targetEn(t)} to have the value ${expected}, but ${had}.`;
		},
		times: (n: string) => (n === '1' ? 'once' : `${n} times`),
		countNot: (t: Target, times: string) =>
			`Expected ${targetEn(t)} not to appear ${times}, but it did.`,
		count: (t: Target, expected: string, received: string) =>
			`Expected ${targetEn(t)} to appear ${expected}, but it appeared ${received}.`,
		/** What a state Playwright names means on the screen. */
		states: {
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
		} as Record<string, string>,
		stateNot: (t: Target, state: string) =>
			`Expected ${targetEn(t)} not to be ${state}, but it was.`,
		state: (t: Target, expected: string, received: string) =>
			`Expected ${targetEn(t)} to be ${expected}, but it was ${received}.`,
		net: {
			notFound: 'the address was not found',
			noAnswer: 'the system did not answer',
			certificate: 'its certificate was not accepted',
			offline: 'this computer has no network connection'
		},
		page: (host: string | undefined) => (host ? `The page on ${host}` : 'The page'),
		tooLong: (page: string) => `${page} took too long to open.`,
		notOpened: (page: string, why: string | undefined) =>
			`${page} could not be opened${why ? `: ${why}` : ''}.`,
		several: (t: Target, n: string) =>
			cap(
				`${targetEn(t)} is on the screen ${n} times, so the test could not tell which one is meant.`
			),
		stepNotAppeared: (t: Target) =>
			cap(`${targetEn(t)} did not appear, so the step could not be done.`),
		greyedOut: (t: Target) => cap(`${targetEn(t)} was greyed out, so the step could not be done.`),
		covered: (t: Target) => cap(`${targetEn(t)} was covered by something else on the screen.`),
		notShown: (t: Target) =>
			cap(`${targetEn(t)} was on the page but not shown, so the step could not be done.`),
		notInTime: (t: Target) =>
			cap(`${targetEn(t)} was there, but the step could not be done in time.`),
		timeout: (seconds: number) =>
			`The test took longer than the ${seconds >= 120 ? `${Math.round(seconds / 60)} minutes` : `${seconds} seconds`} it is allowed and was stopped.`
	},

	recorder: {
		title: (way: 'record' | 'plan' | 'write'): string =>
			way === 'plan'
				? 'Plan a test'
				: way === 'write'
					? 'Write tests from a plan'
					: 'Record a test',
		how: 'How to create the test',
		wayRecord: 'Record it yourself',
		wayPlan: 'Let the AI plan it',
		wayWrite: 'Let the AI write tests',
		kinds: { ui5: 'Fiori / UI5', webgui: 'WebGUI', web: 'Web pages' },
		technical:
			"The systems and their folders come from `sap-tests/systems.json`. Fiori / UI5 records with the recorder in `sap-tests/sap-plugin` on stock Playwright: UI5 itself describes each control, so the test names a row by its data and not by its position. WebGUI (a folder named `webgui`) records with `codegen` from the Playwright-SAP recorder (guide §4.4); the systems that do not sign in with SAP's login, such as Ariba, with Playwright's own `codegen`. Either way the recorded test runs on stock Playwright. The browser opens on the machine that runs this app, so record from a local install. Fiori and WebGUI log in automatically with the system's credentials from {settings} or `sap-tests/.env`. Other systems start with the session the last test run saved for them; without one you sign in by hand, and then delete the sign-in steps from the test.",
		settings: 'Settings',
		intro: 'Show the app once what to do, and it can repeat it as a test. How it works:',
		steps: [
			'Pick the system and give the test a name.',
			'Press “Start recording”. A browser window opens on this computer and logs in to SAP for you (other systems, such as Ariba, start signed in once a test run has signed in to them; until then you sign in yourself).',
			'Do the task as you normally would. Every click and entry is written down; for Fiori a red “Recording” mark at the top of the page counts them.',
			'Have the test check at least one result; the note below says how.',
			'Close the browser window when you are done. The test is saved.'
		],
		checkFirstTitle: 'Record at least one check.',
		checkFirst:
			'A test without a check only shows that the clicks went through. It proves nothing about the result, such as the order number or the message SAP showed.',
		// How a person records a check; the UI5 recorder has its own button, codegen its toolbar.
		howToCheck: {
			ui5: 'Press “Check” on the red “Recording” mark at the top of the page, then click the value, text or box the test should verify. That click is written down as a check and does nothing in the app.',
			webgui: CODEGEN_CHECK,
			web: CODEGEN_CHECK
		} satisfies Record<Recorder, string>,
		system: 'System',
		name: 'Name of the test',
		namePlaceholder: 'create sales order',
		withoutLogin: 'Without login',
		withoutLoginHint: 'For a page that needs no SAP login, such as a demo app',
		startPage: 'Start page',
		pageToRecord: 'https://… the page to record',
		defaultsTo: (setting: string | undefined, sameHost: boolean): string =>
			`defaults to ${setting}${sameHost ? ' (same host only)' : ''}`,
		usualStart: 'Optional: leave empty to start on the usual start page',
		start: 'Start recording',
		stop: 'Stop recording',
		enterStartPage: 'Enter the start page to record.',
		notSetUp: 'The connection to this system is not set up yet.',
		nameFirst: 'Give the test a name first.',
		recording:
			'Recording. Do your task in the browser window that opened, then close that window to save the test. Before you close it, check at least one result.',
		saved: 'Your test is saved.',
		openSteps: '{steps} to look at them and run it.',
		stepsLink: 'Open its steps',
		findIt: '{tests} to look at its steps and run it.',
		testsLink: 'Find it under Tests',
		cleanUp: 'Clean it up with the AI assistant first (guide §4.7).',
		noCheckTitle: 'This recording has no check.',
		noCheck:
			'The test repeats your clicks and entries, but it does not look at any result, so it passes even when SAP answers with something else. Record it again and check at least one result.',
		again: 'Record it again',
		againAs: (name: string) =>
			`The new recording is saved as “${name}”; the one without a check stays under Tests.`,
		checks: (n: number): string =>
			n === 1 ? 'One check was recorded.' : `${n} checks were recorded.`,
		notSaved:
			'The recording was not saved. This happens when the browser is closed before anything was done; otherwise the details below say what went wrong.',
		log: (file: string | undefined): string => (file ? `Technical log · ${file}` : 'Technical log')
	},

	// What the AI assistants share: the planner, the generator and the healer.
	ai: {
		status: {
			running: 'working',
			finished: 'finished',
			failed: 'did not finish',
			stopped: 'stopped'
		} as Record<'running' | 'finished' | 'failed' | 'stopped', string>,
		working: (time: string) => `working · ${time}`,
		after: (status: string, time: string, usd: number | undefined): string =>
			`${status} after ${time}${usd === undefined ? '' : ` · about $${usd.toFixed(2)}`}`,
		askReview: 'Ask for a review',
		discard: 'Discard'
	},

	planner: {
		introWrite:
			'Choose a plan you have read and corrected, and the AI generator walks through its scenarios in the application, in a browser of its own, and writes one test for each. Where the app can keep a test inside a boundary of the operating system (on macOS, for an application without sign-in), the generator runs each test there and corrects it, and the app checks that a test which passed fails when its last expected value is changed; elsewhere nothing runs. Either way someone who reads test code reads them first, and until then they do not run in this app.',
		introWriteTechnical:
			'The generator is the agent of `.claude/agents/playwright-test-generator.md`; its tests go to `sap-tests/tests`.',
		introPlan:
			'Describe a business process, and the AI planner clicks through the application in a browser of its own and writes a test plan: the scenarios, their steps and what to check. It writes no test code. You read the plan and correct it before a test is written from it. It can also start from a plan that is there, for example one written from a Signavio process, and complete it.',
		introPlanTechnical:
			'The planner is the agent of `.claude/agents/playwright-test-planner.md`; its plans go to `sap-tests/specs`.',
		askAdmin: 'Ask an admin to turn it on.',
		plan: 'Plan',
		noPlan: 'There is no plan in sap-tests/specs yet.',
		letAiPlan: 'Let the AI plan one',
		startFrom: 'Start from',
		fromDescription: 'A description of the business process',
		fromPlan: (name: string) => `The plan ${name}`,
		application: 'Application',
		noSignIn: 'A page without sign-in',
		signedIn: (system: string) => `${system} (signed in)`,
		address: 'Address',
		addressOptional: 'Optional: the page of the system to start from',
		scenarios: 'Scenarios',
		scenariosPlaceholder:
			'Optional: which scenarios of the plan, for example 1.1 and 1.3. Empty: all of them',
		readToWrite: 'I have read this plan, as shown here, and corrected what was wrong or missing',
		notes: 'Notes for the planner',
		process: 'Business process',
		notesPlaceholder:
			'Optional: what the plan does not say, for example which customer and material to use',
		processPlaceholder:
			'For example: add a product to the cart, change its quantity and check out as a guest',
		readToComplete:
			'I have read this plan, as shown here. The planner replaces it with the plan it completes',
		imported:
			'This plan was imported (from Octane, UFT or Signavio): its text is what the source held, not what a planner session or you wrote. Read it for lines that are no test steps.',
		start: (writing: boolean): string => (writing ? 'Write the tests' : 'Plan the tests'),
		busy: (generator: boolean): string =>
			generator ? 'The generator is working.' : 'The planner is working.',
		stop: (writing: boolean): string => (writing ? 'Stop the generator' : 'Stop the planner'),
		did: (writing: boolean, n: number): string =>
			`What the ${writing ? 'generator' : 'planner'} did (${n} steps)`,
		kept: (files: string) => `Kept, because changed since the generator wrote it: ${files}`,
		// What the generator's own runs of a test showed, beside its file name.
		rewritten: ' · written again after the generator ran it: this code has not run',
		ran: (last: 'passed' | 'failed' | undefined, runs: number): string =>
			` · ${last ?? 'not finished'} in the generator's own run${runs > 1 ? ` (${runs} runs)` : ''}`,
		canFail: ', and failed when its last expected value was changed',
		checksNothing: (line: number | undefined) =>
			`, but it passed with the expected value in line ${line} changed too: that assertion checks nothing`,
		reviewed: (outcome: 'run' | 'kept' | 'discarded', by: string | undefined): string =>
			outcome === 'discarded'
				? 'These tests were discarded.'
				: `${by ?? 'You'} read these tests and ${outcome === 'run' ? 'ran' : 'kept'} them.`,
		unreadTechnical: (n: number): string => {
			const them = n === 1 ? 'it' : 'them';
			return `The generator wrote ${n === 1 ? 'a test' : `${n} tests`} that nobody has read. Whether the generator ran ${them} itself is shown beside the file; until you have read ${them}, ${n === 1 ? 'it runs' : 'they run'} nowhere in this app. Read the code below, then run, keep or discard ${them}.`;
		},
		unreadPlain: (n: number): string =>
			`The AI wrote ${n === 1 ? 'a test' : `${n} tests`}. Below is what ${n === 1 ? 'it does' : 'each does'}, step by step. Before ${n === 1 ? 'it runs' : 'they run'}, someone who reads test code has to read ${n === 1 ? 'it' : 'them'}, because tests run with the test users' passwords. Until then ${n === 1 ? 'it does' : 'they do'} not run; all other tests do.`,
		codeReaderOpens: 'Someone who reads code opens this page with “Technical details” on.',
		readRun: (n: number) => `I have read ${n === 1 ? 'it' : 'them'}: run`,
		readKeep: (n: number) => `I have read ${n === 1 ? 'it' : 'them'}: keep without running`,
		removed: ' (removed)',
		notRead: ' (not read yet)',
		startedFrom: 'The planner started from {plan} and did not save: the plan is as it was.',
		savedTechnical:
			'The plan is saved as {plan}. Nothing is committed and no test exists yet: read it, correct what is wrong or missing with “Correct the plan”, and only then have tests written from it.',
		savedPlain:
			'The plan is saved, and no test exists yet. Read it, correct what is wrong or missing with “Correct the plan”, and only then have tests written from it.',
		writeFromIt: 'Read and corrected? Let the AI write tests from this plan',
		gone: 'The plan {plan} is no longer there.',
		earlier: (writing: boolean): string => (writing ? 'Earlier sessions' : 'Earlier plans'),
		tests: (n: number) => plural(n, 'test')
	},

	workflows: {
		title: 'Workflows',
		intro:
			'A workflow takes one test case from its source to tests, step by step. The AI planner explores the application and writes the plan, you read it and approve it or send it back with a comment, and then tests are written from it. Nothing goes on without your approval.',
		introTechnical:
			'Each start of the planner in a workflow is a planner session like any other, with the same limits; the plans are in `sap-tests/specs`. The workflow keeps where the test case came from, what was sent back, and who approved which text.',
		start: 'Start a workflow',
		source: 'Source',
		sources: {
			address: 'An address (URL)',
			description: 'A description of the business process',
			octane: 'A test case imported from Octane',
			uft: 'A test moved from UFT',
			signavio: 'A process from Signavio',
			plan: 'Another plan'
		},
		sourceShort: {
			address: 'Address',
			description: 'Description',
			octane: 'Octane',
			uft: 'UFT',
			signavio: 'Signavio',
			plan: 'Plan'
		},
		noPlans: {
			octane: 'No test case imported from Octane has a plan yet.',
			uft: 'No test moved from UFT has a plan yet.',
			signavio: 'No plan was written from a Signavio process yet.',
			plan: 'There is no other plan.'
		},
		bringIn: {
			octane: 'Import from Octane',
			uft: 'Move from UFT',
			signavio: 'Write a plan from a process'
		},
		goal: 'What to test',
		goalPlaceholder:
			'Optional. Left empty, the planner proposes scenarios from what the application offers.',
		fromAddress:
			'Without a description the plan says what the application does, not what it should do: you confirm each expected result when you read the plan.',
		begin: 'Start the workflow',
		none: 'No workflow yet',
		noneHint: 'Choose a source above and start one.',
		what: 'Test case',
		stands: 'Where it stands',
		started: 'Started',
		step: {
			queued: 'Waiting in the queue',
			planning: 'The planner is working',
			review: 'Waiting for an approval',
			unstarted: 'The planner has not started',
			stopped: 'The planner stopped',
			approved: 'Plan approved: choose how to write the tests',
			writing: 'The generator is writing the tests',
			reading: 'Tests wait to be read',
			recording: 'You record the tests',
			testing: 'The tests are running',
			repair: 'Tests failed: repair them',
			done: 'Done',
			cancelled: 'Cancelled'
		},
		all: 'All workflows',
		notFound: 'There is no such workflow.',
		steps: { source: 'Source', plan: 'Plan', approval: 'Approval', tests: 'Tests' },
		application: 'Application',
		startedBy: (when: string, by?: string): string =>
			by ? `Started ${when} by ${by}` : `Started ${when}`,
		planningNow:
			'The planner explores the application and writes the plan. This page shows what it does; you can leave it and come back.',
		unstarted:
			'The planner has not started for this workflow. Start it, with a hint if you have one, or cancel the workflow.',
		startFirst: 'Start the planner',
		stoppedNoPlan:
			'The planner ended without a plan. Start it again, with a hint if you have one, or cancel the workflow.',
		stoppedPlan:
			'The planner ended without completing the plan: the plan is as it was. Send it back with what the planner should do, or approve it as it is.',
		hint: 'A hint for the planner (optional)',
		startAgain: 'Start the planner again',
		toApprove: 'Read the plan. Correct it here, approve it, or send it back to the planner.',
		readTick: 'I have read this plan, as shown here',
		approve: 'Approve the plan',
		change: 'What should the planner change?',
		changePlaceholder:
			'For example: scenario 2 must end with the posted document. Leave out the export.',
		sendBack: 'Send back to the planner',
		sendBackHint:
			'The planner starts from the plan as shown here, with your comment, and replaces it with the plan it completes. You read that one again.',
		approvedBy: (when: string, by?: string): string =>
			by ? `Approved ${when} by ${by}.` : `Approved ${when}.`,
		changedSince:
			'The plan was changed after it was approved. Read it and approve it again before tests are written from it.',
		nextHint:
			'Tests are written from the approved plan: by the AI generator, whose tests you read before they run, or by you, recording the steps.',
		write: 'Let the AI write the tests',
		testData: {
			title: 'Test data the plan needs',
			ready: 'Everything is there.',
			gaps: 'Tests are written once everything here is there. A test without its test data is skipped in the run, so nothing would show that it works.',
			noFile:
				'No values file is chosen: name it as testData of the system in sap-tests/systems.json, or set SAP_TEST_DATA for all systems (README, "Test data").',
			noFileNoSystem:
				'No values file is chosen: set SAP_TEST_DATA to its name (README, "Test data"). This workflow has no system that could name one of its own.',
			ownFile: 'The values file is the one the system of this workflow names in systems.json.',
			sharedFile: 'The values file is the one SAP_TEST_DATA names.',
			unreadable: 'The values file cannot be read: it is not there, or it is not JSON.',
			invalid:
				'The values file does not match the catalog: it has a key the catalog does not know, or an entry of the wrong shape. A run fails with it.',
			there: 'Values are there',
			missing: 'No values',
			wrong: 'Values do not have the shape the catalog asks for',
			unknown: 'Values not checked',
			lookup: 'Looked up in SAP when the tests run',
			proposed: 'Not in the catalog',
			howValues:
				'Missing values: set the data up in SAP as described and put it into the values file. The app does not show or take the values.',
			howKey:
				'A key the plan proposes: add it to sap-tests/test-data/catalog.ts and example.json, or change the plan so that it gets by with a key the catalog has. The app reads the catalog as it is in the file: check again after the change.',
			catalogBroken:
				'The test data catalog (sap-tests/test-data/catalog.ts) cannot be loaded as it is now, so the app cannot say which test data this plan needs. A run that asks for test data fails with it too. Correct the catalog, then check again.',
			catalogUnavailable:
				"The app could not run its test data check (sap-tests/sap-plugin/test-data-report.ts), so it cannot say which test data this plan needs. The catalog may be fine: the app's log says why the check did not run. Check again later, or ask whoever runs the app.",
			again: 'Check again'
		},
		record: 'I record them myself',
		endedDiscarded: 'The tests the generator wrote were discarded. Choose again.',
		endedNothing: 'The generator ended without a test. Choose again.',
		writingNow:
			'The generator walks through the plan in the application and writes its tests. This page shows what it does; you can leave it and come back.',
		toRead:
			'Read the tests. They run nowhere in the app until you have; "I have read them: run" starts their run.',
		recordingNow:
			'Record the tests of the plan on the recorder page, then come back and finish the workflow.',
		openRecorder: 'Open the recorder',
		recorded: 'The tests are recorded: finish',
		writeInstead: 'Let the AI write them instead',
		finishedBy: (when: string, by?: string): string =>
			by ? `Done ${when}, by ${by}.` : `Done ${when}.`,
		doneRun: 'The tests were read and run.',
		doneKept: 'The tests were read and kept without a run.',
		doneRecorded: 'The tests were recorded.',
		theRun: 'The run of the tests',
		testingNow: 'The tests were read, and their run is going.',
		repairNow:
			'The tests were read and run, and the run failed. Let the healer look at a failed test: it says what is wrong and may propose a repair, which you read and run here. A test that fails because the application is wrong needs no repair: finish the workflow as it is, or run the test again once the application is corrected.',
		failedTests: 'The tests that failed',
		repairRun: 'Its latest run',
		runAgain: 'Run it again',
		repairPassed: 'The test passed when it ran again.',
		repairRunning: 'The test is running.',
		finishAsItIs: 'Finish as it is',
		allRepaired: 'The tests that failed in it passed when they ran again.',
		closedBy: (when: string, by?: string): string =>
			by
				? `Finished ${when} by ${by} with tests that still fail.`
				: `Finished ${when} with tests that still fail.`,
		runFailed:
			'A test failed. On the page of the run you see what was expected, and can let the healer propose a repair.',
		cancel: 'Cancel the workflow',
		wasCancelled: 'This workflow was cancelled. Its plan, if there is one, stays where it is.',
		queuedNow: (generator: boolean, ahead: number): string =>
			`${generator ? 'The generator' : 'The planner'} starts for this workflow by itself when its turn has come: ${
				ahead === 0
					? 'it is the next'
					: ahead === 1
						? 'one workflow starts before it'
						: `${ahead} workflows start before it`
			}. An AI session, the healer or a run of tests is going, and only one of them works at a time.`,
		leaveQueue: 'Take it out of the queue',
		willQueue:
			'An AI session, the healer or a run of tests is going. A workflow you start now waits in the queue and starts by itself.',
		notStarted: (why: string) => `Its turn in the queue came, but it did not start: ${why}`,
		inbox: 'Workflows waiting for you',
		inboxSubtitle: 'Each of these goes on only after someone has read or decided something.',
		waits: {
			plan: 'The plan waits to be read and approved.',
			unstarted: 'The planner has not started. Start it or cancel the workflow.',
			stopped:
				'The planner stopped without a finished plan. Start it again or cancel the workflow.',
			approveAgain: 'The plan was changed after its approval. Read and approve it again.',
			choose: 'The plan is approved. Choose how its tests are written.',
			read: 'The AI wrote tests. They wait to be read.',
			record: 'The tests are being recorded. Finish the workflow when they are there.',
			repair: 'Tests failed. Let the healer look at them, or finish the workflow as it is.'
		},
		sentBack: 'Sent back to the planner',
		round: (when: string, by?: string): string => (by ? `${when}, ${by}` : when)
	},

	planEditor: {
		correct: 'Correct the plan',
		named: (name: string) => `The plan ${name}`,
		save: 'Save the plan'
	},

	healer: {
		busy: 'Another test or a run is using the browser; wait until it has finished.',
		what: 'The AI healer runs this test, names the cause and repairs the test if the cause lies in it',
		diagnose: 'Diagnose with healer',
		title: 'Healer',
		stop: 'Stop the healer',
		discardedExcept: (files: string) =>
			`These changes were discarded, except in the files someone changed since, which are left as they are: ${files}.`,
		discarded: 'These changes were discarded: the files are as they were before the healer.',
		unreadTechnical:
			"Not run yet. Code the healer writes runs only after a person has read it, because it would run with the test users' passwords: until this repair is run or discarded, the files it changed run nowhere in this app. Read the whole diff: no assertion removed or loosened, and nothing that reaches beyond the test (other hosts, files, the environment). “Run the repaired test” counts as your review.",
		unreadPlain:
			"The healer changed the test; what changed in its steps is listed below. Before the repaired test runs, someone who reads test code has to check the change, because tests run with the test users' passwords. Until then this test does not run; the others do.",
		codeReaderOpens: 'Someone who reads code opens this run with “Technical details” on.',
		// The line the app writes into a repaired test is German in every language (review-sign.ts).
		signed: (by: string | undefined): string =>
			by
				? `${by} read the repair and ran it; the app put the name in the line “KI-generiert, geprüft von:”.`
				: 'Put your name in the line “KI-generiert, geprüft von:”.',
		notCommitted: (files: number) =>
			`The healer changed ${files === 1 ? 'this file' : 'these files'} in the working tree and nothing is committed: check that no assertion was removed or loosened and commit it, or discard the repair.`,
		notFinal: (by: string | undefined) =>
			`${by ? `${by} read the repair and ran it. ` : ''}The change is not final yet: someone who works with the test files keeps it for good. If the repair is not wanted, discard it.`,
		stepChanges: "What changed in the test's steps:",
		runRepaired: 'Run the repaired test',
		discardRepair: 'Discard the repair',
		did: (n: number) => `What the healer did (${n} steps)`,
		readFirst: 'Run or discard this repair first: its test does not run before it has been read.',
		again: 'Diagnose again'
	},

	/** What the UFT and Octane imports share. */
	imports: {
		outcome: {
			written: 'written',
			replaced: 'replaced',
			kept: 'kept as it was'
		} satisfies Record<ImportedFile, string>,
		select: (name: string) => `Select ${name}`,
		import: 'Import',
		importCount: (n: number) => `Import ${n === 1 ? 'one test' : `${n} tests`}`,
		selectFirst: 'Select tests above first.',
		plansBefore: 'Plans imported before',
		imported: 'Imported',
		openTests: 'Open the tests'
	},

	importedNext: {
		viewSteps: 'View its steps',
		write: 'Let the AI write the steps from this plan',
		record: 'Record the steps yourself'
	},

	uft: {
		technical: (retireAfter: number | string) =>
			`Reads UFT GUI tests (Action<n>/Script.mts and object repositories exported as XML) from an uploaded folder or a Git repository and translates each into a Playwright test: SAP GUI for Windows into SAP WebGUI with SID locators (the IDs of SAP GUI Scripting that UFT recorded), web and SAPUI5 objects into UI5 locators. What has no certain counterpart stays in the test as a comment marked \`TODO UFT\`, and the test stays \`test.fixme\` until none is left. Each test also gets a plan in \`sap-tests/specs/uft-<name>.plan.md\`. A UFT test can go once its translation was checked and it has passed ${retireAfter} times in a row.`,
		plain:
			'Bring your UFT tests into this app. SAP GUI tests become WebGUI tests in the browser, Fiori tests stay Fiori tests. Steps the import cannot translate are marked for a person, and the list below shows when a UFT test can be retired.',
		where: 'Where the UFT tests are',
		upload: 'Folder on this computer',
		git: 'Git repository',
		uploadHint:
			'Choose the folder of a UFT test, or a folder with several. Only the scripts and the object repositories exported as XML are sent, not the binary files of UFT.',
		folder: 'Folder with UFT tests',
		chooseFolder: 'Choose folder…',
		gitNotSetUp: 'The Git repository is not set up yet.',
		read: 'Read the tests',
		working: 'Working',
		notRead: 'Not read yet: read the tests from the repository first.',
		noScripts:
			'The folder holds no UFT scripts (Script.mts). Choose the folder of a UFT test, or a folder with several.',
		tooManyFiles: (n: number) => `The folder holds more than ${n} UFT files. Choose a part of it.`,
		reading: (n: number, of: number) => `Reading ${n} of ${of} files`,
		readingRepository: 'Reading the repository',
		tests: 'UFT tests',
		found: (n: { found: number; origin?: string; imported: number; retired: number }) =>
			`${n.found} found${n.origin ? ` (${n.origin})` : ''} · ${n.imported} imported · ${n.retired} can be retired`,
		none: 'No UFT test in this source.',
		selectAll: 'Select all',
		drives: 'Drives',
		translated: 'Translated',
		status: 'Status',
		share: (translated: number, statements: number) => `${translated} of ${statements}`,
		shareName: (translated: number, statements: number) =>
			`${translated} of ${statements} statements translated`,
		target: {
			sapgui: 'SAP GUI → WebGUI',
			fiori: 'Fiori',
			mixed: 'SAP GUI → WebGUI and Fiori',
			other: 'Neither'
		} satisfies Record<UftTarget, string>,
		stage: {
			notImported: 'Not imported',
			open: (n: number) => `${n} to do`,
			openHint: 'Statements not translated yet, marked TODO UFT in the test file',
			ready: 'Ready to run',
			readyHint: 'Nothing left to translate: change test.fixme to test and run it',
			review: 'Needs review',
			reviewHint: 'Whoever checked the test puts their name in its first line',
			done: 'UFT test can go',
			doneHint: (streak: number, reviewer: string) =>
				`Passed ${streak} times in a row, checked by ${reviewer}`,
			lastRun: (status: string) => `Last run ${status}`,
			lastRunHint: 'See Results',
			streak: (streak: number, target: number) => `${streak} of ${target} passes`,
			streakHint: 'Passes in a row needed before the UFT test is retired'
		},
		folders: (webgui: string, fiori: string) =>
			`SAP GUI tests into tests/${webgui}, Fiori tests into tests/${fiori}`,
		replace: 'Replace them with the UFT test as it is now',
		neverReplaced:
			'A test file that is already there is never replaced: it may be worked on by now.',
		importedTechnical:
			'Do the steps marked TODO UFT, run each test, and check every line marked check once',
		importedPlain: 'Someone who writes the tests finishes the steps the import could not translate',
		/** `{name}` is where the page puts the test's name. */
		importedLine: (r: {
			translated: number;
			statements: number;
			spec: string;
			plan: string;
			technical: boolean;
		}) =>
			`{name}: ${r.translated} of ${r.statements} statements translated; test ${r.technical ? 'file ' : ''}${r.spec}, plan ${r.plan}`
	},

	octane: {
		technical:
			"Reads manual and Gherkin tests from OpenText Octane through its REST API, signed in with the API access key from {settings}. Each test becomes a plan in `sap-tests/specs/octane-<id>-<name>.plan.md` (the planner agent's format) and a test file in the chosen folder with one empty `test.step` per step, marked `test.fixme` and tagged `@octane-<id>`. A person checks the plan; the generator agent or a person fills in the steps. Importing again never replaces a test file, and a plan only when asked to.",
		plain:
			'Bring test cases written in OpenText Octane into the app. Each one becomes a plan with its steps and an empty test with the same steps, ready to be filled in and checked by a person.',
		notSetUp: (missing: string) =>
			`The connection to Octane is not set up yet${missing ? `: ${missing}` : ''}.`,
		tests: 'Tests in Octane',
		on: (server: string) => `Manual and Gherkin tests on ${server}`,
		searchPlaceholder: 'Part of the name, or the ID',
		searchName: 'Search tests by name or ID',
		none: 'No manual or Gherkin test matches.',
		selectAll: 'Select all on this page',
		kind: 'Kind',
		phase: 'Phase',
		open: 'Open in Octane',
		gherkin: 'Gherkin',
		manual: 'Manual',
		saveIn: 'Save the tests in',
		replace: 'Replace them with the test as it is in Octane now',
		tooMany: (n: number) => `At most ${n} tests at a time: unselect some.`,
		importedTechnical: 'Check each plan before code is written from it',
		importedPlain: 'A new test has its steps as headings, and nothing happens in them yet',
		/** `{name}` is where the page puts the test's name. */
		importedLine: (r: { id: string; spec: string; plan: string; technical: boolean }) =>
			`{name} (${r.id}): plan ${r.plan}, test ${r.technical ? 'file ' : ''}${r.spec}`
	},

	bestPractices: {
		technical:
			"Reads SAP Best Practices test scripts (.docx, as downloaded from SAP Signavio Process Navigator) in this browser: the file does not leave it, only the text of the procedures chosen goes to the server. Tables are found by their columns (Test Step Name, Instruction, Expected Result; Business Role; Sample Value), each test procedure by the heading above its table of steps. Each procedure becomes a plan in `sap-tests/specs/bp-<scope item>-<nn>-<name>.plan.md` (the planner agent's format) and a test file in the chosen folder with one empty `test.step` per step, marked `test.fixme` and tagged `@bp-<scope item>`. SAP's sample values (company code 1710, customer 17100001) are replaced by the name of their row of data, such as [Sold-to Party]: the data comes from this system. Importing again never replaces a test file, and a plan only when asked to.",
		plain:
			"Bring SAP's Best Practices test scripts into the app. Download the script of a scope item from SAP Signavio Process Navigator and choose it here. Each test procedure becomes a plan and an empty test with the same steps, ready to be filled in and checked by a person. SAP's example data stays out: the tests use the data of your systems.",
		scripts: 'Test scripts',
		choose: 'Choose test scripts',
		chooseName: 'Test scripts (.docx)',
		chooseHint:
			'The Word files (.docx) of SAP Best Practices test scripts, one or more. They are read in this browser and not sent anywhere.',
		reading: 'Reading the test scripts',
		problem: {
			tooLarge:
				'The file, or a part of it, is larger than the import reads (50 MB, 20 MB unpacked).',
			notZip:
				'This is no Word document (.docx). An older .doc file has to be saved as .docx first.',
			notWord: 'This file holds no Word document.',
			damaged: 'The file is damaged and cannot be read.',
			encrypted: 'The file is protected by a password. Save it without one first.',
			unsupported: 'The file is packed in a way the import does not read. Save it again in Word.',
			noSteps:
				'No table of test steps found: no table has the columns Instruction and Expected Result. Is this a test script?'
		} satisfies Record<BpProblem, string>,
		scopeItem: 'Scope item',
		scopeItemMissing: 'The script does not name its scope item: enter it, such as BD9.',
		scopeItemHint: 'Two to four letters and digits, such as BD9',
		facts: (f: { product?: string; language?: string; procedures: number; roles: number }) =>
			[
				f.product,
				f.language,
				`${f.procedures} test ${f.procedures === 1 ? 'procedure' : 'procedures'}`,
				f.roles > 0 ? `${f.roles} ${f.roles === 1 ? 'role' : 'roles'}` : undefined
			]
				.filter(Boolean)
				.join(' · '),
		procedure: 'Test procedure',
		steps: 'Steps',
		selectAll: (title: string) => `Select all procedures of ${title}`,
		remove: 'Remove',
		saveIn: 'Save the tests in',
		replace: 'Replace them with the procedure as it is in the script',
		importedTechnical: 'Check each plan before code is written from it',
		importedPlain: 'A new test has its steps as headings, and nothing happens in them yet',
		/** `{name}` is where the page puts the procedure's name. */
		importedLine: (r: { key: string; spec: string; plan: string; technical: boolean }) =>
			`{name} (${r.key}): plan ${r.plan}, test ${r.technical ? 'file ' : ''}${r.spec}`
	},

	/** A process from Signavio and its steps: what Processes and the Signavio page share. */
	process: {
		kind: PROCESS_KIND,
		unnamed: (kind: ProcessStepKind) => `(${PROCESS_KIND[kind].toLowerCase()} without a label)`,
		/** A step without a label where the flow goes on to it: "the decision". */
		theKind: (kind: ProcessStepKind) => `the ${PROCESS_KIND[kind].toLowerCase()}`,
		nextStep: 'the next step',
		facts: {
			system: 'IT system',
			reads: 'Reads',
			writes: 'Writes',
			data: 'Data',
			note: 'Note',
			calls: 'Calls the process'
		},
		note: {
			passed: 'Passed',
			failed: 'Failed',
			open: 'Not run yet',
			gap: 'No test',
			plain: ''
		} satisfies Record<StepState, string>,
		nodeTests: (n: number) => `${n} tests`,
		open: 'Open in Signavio',
		imported: 'Imported processes',
		process: 'Process',
		whole: 'Tests for the process as a whole'
	},

	processes: {
		/** `{signavio}` is the link to the Signavio page, named by its title. */
		technical:
			'The processes imported from Signavio, drawn by the app from their steps and connections (not with the positions of Signavio\'s editor). A step shows the tests whose annotation of type "signavio" names its BPMN ID, with each test\'s latest result. The line to copy for a step is on the {signavio} page.',
		/** `{signavio}` is the link to the Signavio page, named "Signavio". */
		plain:
			'Which steps of a process have a test, and how those tests went last time. The processes come from {signavio}; a task marked "No test" is a gap.',
		emptyTitle: 'No process imported yet',
		emptyText: 'Import the processes you test from Signavio; they show up here with their steps.',
		openSignavio: 'Open Processes from Signavio',
		withTest: 'Tasks with a test',
		latest: 'Latest results',
		show: (name: string) => `Show ${name}`,
		tasksOf: (n: number, of: number) => `${n} of ${of}`,
		gaps: (n: number) => plural(n, 'gap'),
		noTest: 'No test linked',
		failed: (n: number) => `${plural(n, 'test')} failed`,
		notRun: (n: number) => `${plural(n, 'test')} not run yet`,
		allPassed: 'All passed',
		revision: (revision: string, when: string) => `Revision ${revision}, ${when}`,
		legend: 'What the colours mean',
		runNone: 'No test is linked to this process yet',
		runAll: 'Runs every test linked to this process or to one of its steps',
		run: (n: number) => `Run its ${plural(n, 'test')}`,
		plan: 'Plan:',
		completePlan: 'Let the planner complete this plan',
		writeTests: 'Write tests from this plan',
		rewriteHint:
			'For admins: replaces the plan with one written from the diagram as it is imported now',
		rewrite: 'Write plan again',
		write: 'Write plan',
		writeHint: (scenarios: number) =>
			`A plan to start from in sap-tests/specs: ${plural(scenarios, 'scenario')}, one per path through the diagram, with the tasks as steps. Screens, data and expected results are added by exploring the system.`,
		rewriteConfirm:
			'Write the plan again from the diagram? What was added to it by hand or by the planner is lost.',
		kept: (file: string) => `The plan is there already and was kept: sap-tests/${file}.`,
		wrote: (r: { replaced: boolean; file: string; scenarios: number }) =>
			`${r.replaced ? 'Replaced' : 'Wrote'} sap-tests/${r.file} with ${plural(r.scenarios, 'scenario')}. Its steps are the diagram's tasks: read it and add what the system shows before tests are written from it.`,
		state: {
			passed: 'Every test linked to this step passed in its latest run.',
			failed: 'A test linked to this step did not pass in its latest run.',
			open: 'A test linked to this step has not run yet.',
			gap: 'No test is linked to this task.',
			plain: 'No test is linked to this step.'
		} satisfies Record<StepState, string>,
		runStep: (n: number): string => (n === 1 ? 'Run this test' : 'Run these tests'),
		/** `{signavio}` is the link to the Signavio page, named by its title. */
		toLink: "To link a test, copy the step's line on the {signavio} page into the test.",
		steps: 'Steps',
		selectStep: (tasks: number, withTest: number) =>
			`Select a step to see its tests. ${plural(tasks, 'task')}, ${withTest} with a test.`,
		lost: 'Links to steps the process does not have',
		elsewhere: 'Tests are linked to a process that is not imported, so they show on no drawing:',
		/** `{signavio}` is the link to the Signavio page, named by its title. */
		elsewhereFix: 'Import the process on the {signavio} page, or correct the link in the test.',
		unlinked: (n: number) => `${n === 1 ? '1 test names' : `${n} tests name`} no process`
	},

	signavio: {
		/** `{settings}` is the link to Settings. */
		technical:
			'Reads process models from SAP Signavio Process Manager through its API, signed in as the technical user from {settings}. A BPMN diagram is read from its BPMN 2.0 export into a list of steps, each with its BPMN ID, lane and connections. "Import" stores the export and the steps in the app\'s database; importing again replaces them and compares the steps by their BPMN ID. A test is linked to a step by a Playwright annotation of type "signavio" with the model ID, "#" and the step\'s BPMN ID; "Copy link" on an imported step gives that line. Nothing is written to Signavio.',
		plain:
			'Look up the processes modelled in SAP Signavio, see the steps of each one, and import those you test into the app. An imported process shows per step the tests linked to it and their latest result. Signavio stays the place where processes are changed: nothing is written back.',
		notSetUp: (missing: string) =>
			`The connection to Signavio is not set up yet${missing ? `: ${missing}` : ''}.`,
		elsewhere:
			'Tests are linked to a process that is not imported. Import it again, or correct the link in the test:',
		importedSub: 'As they were in Signavio when they were imported',
		revision: 'Revision',
		steps: 'Steps',
		lastChange: 'Last change',
		actions: 'Actions',
		by: (name: string) => `by ${name}`,
		stepsTasks: (steps: number, tasks: number) =>
			`${plural(steps, 'step')}, ${plural(tasks, 'task')}`,
		tasksWithTest: (n: number, tasks: number) => `${n} of ${plural(tasks, 'task')} with a test`,
		lostLinks: (n: number) => `${plural(n, 'link')} to a missing step`,
		importedOnce: 'Imported once',
		showImported: (name: string) => `Show the imported steps of ${name}`,
		showSteps: 'Show steps',
		removeName: (name: string) => `Remove ${name} from the app`,
		remove: 'Remove',
		removeConfirm: (name: string) => `Remove "${name}" from the app? Nothing changes in Signavio.`,
		/** What an import changed, in one line; empty when it changed nothing. */
		changeSummary: (n: { added: number; removed: number; changed: number }) =>
			[
				n.added > 0 && `${plural(n.added, 'step')} added`,
				n.removed > 0 && `${n.removed} removed`,
				n.changed > 0 && `${n.changed} changed`
			]
				.filter(Boolean)
				.join(', '),
		/** The two revisions an import lies between: "revision 5 to 7". */
		revisions: (from: number | string, to: number | string) =>
			from === to ? `revision ${to}` : `revision ${from} to ${to}`,
		differs: {
			name: 'name',
			kind: 'kind',
			lane: 'lane',
			flow: 'connections',
			details: 'description, attributes or data'
		} satisfies Record<StepDifference, string>,
		models: 'Models in Signavio',
		workspaceOn: (server: string) => `The workspace on ${server}`,
		searchPlaceholder: 'Part of the name',
		searchName: 'Search models by name',
		backToFolders: 'Back to the folders',
		matching: (text: string) => `Models that match "${text}"`,
		folder: 'Folder',
		workspace: 'Workspace',
		folders: 'Folders',
		noMatch: 'No model matches.',
		openFolder: 'Open a folder to see its models.',
		empty: 'This folder is empty.',
		noModels: 'No models directly in this folder.',
		model: 'Model',
		type: 'Type',
		changed: 'Changed',
		importedAt: (revision: number | string) => `Imported at revision ${revision}`,
		notBpmn: 'Not a BPMN diagram',
		showStepsOf: (name: string) => `Show the steps of ${name}`,
		importedFirst: (r: { name: string; revision?: number | string; steps: number }) =>
			`Imported "${r.name}"${r.revision === undefined ? '' : ` at revision ${r.revision}`}: ${plural(r.steps, 'step')}.`,
		/** `revisions` is "revision 5 to 7", or empty when Signavio gave no revision numbers. */
		importedAgain: (name: string, revisions: string, summary: string) =>
			`Imported "${name}" again${revisions ? ` (${revisions})` : ''}: ${summary}.`,
		noChange: (name: string) => `Imported "${name}" again: no step changed.`,
		added: 'Added:',
		removed: 'Removed:',
		changedStep: 'Changed:',
		isNow: (was: string, now: string) => `${was} is now ${now}`,
		toCheck: 'Tests to check:',
		stepsOf: (name: string) => `Steps of ${name}`,
		asImported: 'As imported',
		inSignavio: 'In Signavio now',
		tasks: (n: number) => plural(n, 'task'),
		factsApp: (r: { revision: number | string; when: string; by?: string }) =>
			`Revision ${r.revision}, imported ${r.when}${r.by ? ` by ${r.by}` : ''}.`,
		factsSignavio: (revision: number | string, when: string) =>
			`Revision ${revision}, changed ${when}.`,
		inApp: (revision: number | string, when: string) =>
			`In the app: revision ${revision}, imported ${when}.`,
		importAgain: 'Import again',
		/** `revisions` is "revision 5 to 7", or empty. */
		lastChangeBrought: (revisions: string) =>
			`What the last change brought${revisions ? ` (${revisions})` : ''}:`,
		lostSteps:
			'Tests are linked to steps this process does not have, for example because they were removed in Signavio:',
		copied: (onClipboard: boolean, name: string) =>
			`${onClipboard ? 'Copied the link' : 'The link'} for "${name}". It goes into the test between the title and the function:`,
		number: 'No.',
		step: 'Step',
		kind: 'Kind',
		lane: 'Lane',
		goesOn: 'Goes on to',
		inside: (name: string) => `in ${name}`,
		aSubprocess: 'a sub-process',
		copyName: (title: string) => `Copy the link for ${title}`,
		copyHint: 'Copy the line that links a test to this step',
		copy: 'Copy link',
		notLinkable: 'Cannot be linked: its ID has characters a link does not take'
	},

	settings: {
		/** `sap-tests/.env` in backticks shows as code. */
		technical:
			"Values saved here go into this computer's credential store (Keychain on macOS, Credential Manager on Windows, the keyring on Linux), not into a file in the project. They are used for runs and recordings started from this app and are never shown again. A value saved here wins over `sap-tests/.env`.",
		plain:
			"Tell the app where your SAP test system is and which user it should log in with. Everything is kept in this computer's password store and is never shown again, not even here. Use a test system and a test user, never your personal login.",
		systemsError:
			'The list of systems the tests sign in to cannot be read, so no test can run until it is fixed.',
		noStoreTechnical:
			'No credential store is available on this machine, so nothing can be saved here. Put the values in `sap-tests/.env` instead.',
		noStorePlain:
			'This computer has no password store, so nothing can be saved here. Ask the person who installed this app to enter the connection for you.',
		adminOnly: 'Only an admin can change these settings.',
		hostChangedTechnical: (names: string) =>
			`The URL now points at another host, so the saved ${names} were removed. Enter the credentials for the new system.`,
		hostChangedPlain:
			'The address now points at a different system, so the saved user name and password were removed. Enter them again for the new system.',
		and: ' and ',
		source: {
			keychain: 'Saved here',
			file: 'From .env',
			process: 'From environment'
		} satisfies Record<SettingSource, string>,
		saved: 'Saved',
		byAdmin: 'Set by your admin',
		notUsed: 'Not used',
		notSet: 'Not set',
		alreadySet: 'Already set. Type here to replace it',
		remove: 'Remove',
		withheldKeychain:
			'This was saved for a different address than the one this system has now, so it is not used. Enter it again for this address.',
		withheldTechnical: (name: string, where: 'file' | 'process') =>
			`${name} is set ${where === 'file' ? 'in sap-tests/.env' : 'in the environment'}, but not used: it belongs to the URL set there, and the URL saved here points at another host. Save it here for this host.`,
		withheldPlain:
			'Your admin set this for a different address than the one saved here, so it is not used. Enter it here for this address.',
		field: {
			url: 'Web address',
			user: 'User name',
			password: 'Password',
			client: 'Client',
			clientHint: 'Three digits, for example 100'
		},
		system: {
			urlHint: 'https://your-test-system.example.com',
			userHint: 'A test user that logs in with just a password',
			testUser: (id: string) => `Test user ${id}`,
			testUserPassword: (id: string) => `Password of ${id}`,
			onTarget: (system: string, target: string, isProtected: boolean) =>
				`${system}: ${target}${isProtected ? ' (protected)' : ''}`,
			testUserHint: (roles: string[], language?: string) =>
				(roles.length > 0
					? `Optional: a user with the role ${roles.join(', ')}`
					: 'Optional: a user with no test role') +
				(language ? `, signed in in language ${language}` : '')
		},
		api: {
			title: 'SAP services (API)',
			subtitle:
				'Optional: only for tests that call SAP services directly. They create and change data, so use a development system',
			urlHint: 'https://your-dev-system.example.com (no path)'
		},
		idoc: {
			title: (system: string) => `IDocs into ${system}`,
			subtitle: (system: string) =>
				`Optional: where the Mock IDoc receiver sends IDocs into ${system}, over HTTPS as SAP Cloud Integration does. Start the receiver again after a change`,
			urlHint: 'https://your-dev-system.example.com:44300 (no path)',
			userHint: 'A user allowed to post IDocs (inbound)'
		},
		octane: {
			title: 'OpenText Octane',
			subtitle:
				'Optional: only to import test cases from Octane (Import from Octane). Only this app uses these, never a test run',
			urlHint: 'https://octane.example.com (without /ui)',
			sharedSpace: 'Shared space',
			sharedSpaceHint: 'The first number after ?p= in a link to Octane',
			workspace: 'Workspace',
			workspaceHint: 'The second number after ?p= in a link to Octane',
			clientId: 'API client ID',
			clientIdHint: 'An API access key of the workspace that can read tests',
			clientSecret: 'API client secret'
		},
		uft: {
			title: 'UFT tests in Git',
			subtitle:
				'Optional: only to move UFT tests into this app from a Git repository (Move from UFT). Only this app uses these, never a test run',
			repository: 'Repository',
			repositoryHint: 'https://git.example.com/org/uft-tests.git',
			branch: 'Branch',
			branchHint: "Empty: the repository's default branch",
			userHint: 'For the token; empty: git (GitHub: x-access-token)',
			token: 'Access token',
			tokenHint: 'A token that can read the repository'
		},
		signavio: {
			title: 'SAP Signavio',
			subtitle:
				'Optional: only to read process models from SAP Signavio Process Manager (Processes from Signavio). Only this app uses these, never a test run',
			urlHint: 'The host you open Signavio on, for example https://editor.signavio.com',
			tenant: 'Workspace ID',
			tenantHint: 'In Signavio: Help > Workspace information',
			user: 'Technical user',
			userHint:
				'The e-mail address of a user with the API Edition licence, not a single sign-on user'
		},
		browser: {
			title: 'Browser',
			subtitle: 'Optional',
			chromium: 'Chromium path',
			chromiumHint: 'Only where playwright install cannot download',
			selfSigned: 'Accept the self-signed certificate of',
			selfSignedHint:
				'Host or IP of a trial SAP system, e.g. 203.0.113.10. Its browser then skips all certificate checks (README)'
		}
	},

	aiProvider: {
		title: 'AI provider',
		off: 'Off',
		/** Names in backticks show as code. */
		offTechnical:
			"The AI features are off. They work only through the company's Vertex AI or Microsoft Foundry: set `TEST_APP_AI` to `vertex` or `foundry`.",
		offPlain:
			"The AI features are off. They work only through the company's Vertex AI or Microsoft Foundry; your admin can switch them on.",
		model: 'Model:',
		anthropic:
			"For local tests with the demo tests only. With the company's systems, the AI goes through Vertex AI or Microsoft Foundry.",
		missing: 'Still needed:',
		check: 'Check connection',
		checkHint: 'Sends one short test message, nothing from a test or a system.',
		answered: (r: {
			model: string;
			reply: string;
			seconds: string;
			tokens?: { in: number | string; out: number | string };
		}) =>
			`${r.model} answered "${r.reply}" in ${r.seconds}${r.tokens ? ` (${r.tokens.in} tokens in, ${r.tokens.out} out)` : ''}.`,
		noAnswer: (error: string) => `No answer: ${error}`
	},

	aiAssistants: {
		title: 'AI assistants',
		subtitle:
			'Off until an admin turns them on: they send what the SAP screens show to the AI provider. Turning one off stops what it is working on',
		assistant: {
			planner: {
				title: 'Planner',
				what: 'Under "Record a test": clicks through an application on its own, with a test user\'s rights, and writes a test plan.'
			},
			generator: {
				title: 'Generator',
				what: 'Under "Record a test": walks through a plan in the application and writes its tests, which a person reads before they run.'
			},
			healer: {
				title: 'Healer',
				what: 'On a failed test of a run: looks for the cause and proposes a repair of the test, which a person reads before it runs.'
			}
		} satisfies Record<AiSwitch, { title: string; what: string }>,
		/** The setting in backticks shows as code. */
		fixedTechnical: (on: boolean, setting: string) =>
			`Fixed ${on ? 'on' : 'off'} by \`${setting}\`, set where the app is started.`,
		fixedPlain: 'Set by the person who installed this app; it cannot be changed here.'
	},

	people: {
		title: 'People',
		subtitle: 'Who can sign in. Admins change these settings and invite others.',
		name: 'Name',
		role: 'Role',
		passkeys: 'Passkeys',
		lastSignIn: 'Last sign-in',
		never: 'never',
		blocked: (name: string) => `${name} (blocked)`,
		roles: { admin: 'admin', member: 'member' },
		makeMember: 'Make member',
		makeAdmin: 'Make admin',
		block: 'Block',
		unblock: 'Unblock',
		remove: 'Remove',
		removeConfirm: (who: string) =>
			`Remove ${who}? Their passkeys and unused invites stop working at once.`,
		invite: 'Invite',
		theirName: 'Their name',
		member: 'Member',
		admin: 'Admin',
		createInvite: 'Create invite link',
		sendLink: (name: string, until: string) =>
			`Send this link to ${name}. It works once, until ${until}, and is not shown again:`,
		openInvite: 'Open invite',
		from: 'From',
		worksUntil: 'Works until',
		revoke: 'Revoke',
		activity: 'Activity',
		activitySub: 'Sign-ins, runs, recordings and changes, newest first. Kept on this computer.',
		when: 'When',
		who: 'Who',
		what: 'What'
	},

	signin: {
		title: 'Sign in',
		byAddress: 'A passkey belongs to a name, not an address, so open the app as localhost.',
		openLocalhost: 'Open as localhost',
		failed: 'That did not work.',
		setup: 'Nobody is registered yet. Create the first account: it becomes the admin.',
		recover:
			'Recover admin access: this creates a new admin account with a new passkey. Remove the old account afterwards under Settings → People.',
		yourName: 'Your name',
		create: 'Create a passkey',
		welcome: (name: string) => `Welcome, ${name}. Create a passkey to sign in to SAP Test Lab.`,
		inviteInvalid: 'This invite link is not valid any more. Ask an admin for a new one.',
		recoverInvalid:
			'This recovery link is not valid any more. Restart the app with TEST_APP_RECOVERY=on for a new one, or with TEST_APP_RECOVERY=force while an admin still exists.',
		needsSetup:
			"Nobody is registered yet. The server's log shows a link to create the first account.",
		signIn: 'Sign in with a passkey',
		noPasskey: 'No passkey yet? Ask an admin for an invite link.',
		/** Better Auth's answer for a blocked person (code BANNED_USER); auth.ts words it the same. */
		banned: 'Your access is blocked. Ask an admin of SAP Test Lab.',
		/** Why a passkey did not work, by Better Auth's code (sign-in-error.ts). */
		refused: {
			cancelled: 'The passkey dialog was closed or ran out of time. Try again.',
			previouslyRegistered: 'This passkey is registered already. Sign in with it.',
			unknownPasskey:
				'This app does not know that passkey. Sign in with one you created here, or ask an admin for an invite link.',
			notChecked: 'The passkey could not be checked. Try again.',
			tooLong: 'Signing in took too long, or the page was opened again. Try again.',
			notCreated: 'The passkey could not be created. Try again.',
			noSession: 'Signing in did not work. Try again.',
			notAllowed: 'This passkey cannot be registered here. Ask an admin for a new invite link.'
		}
	},

	/**
	 * What the app's server says, in the language the browser sends with each request
	 * (server/request-lang.ts). Plans and test files the app writes stay English.
	 */
	server: {
		run: {
			noPlace: (runs: number) =>
				runs === 1
					? 'A run is going, and only one runs at a time.'
					: `${runs} runs are going, as many as run at once (TEST_APP_MAX_RUNS).`,
			sameSystem: (system: string, run: string) =>
				`Run ${run} is going on ${system}; a second run there would replace its sign-in.`,
			playwrightMissing: (dir: string) =>
				`Playwright is not installed in ${dir}. Run "bun run setup" in the repo root.`,
			targetUnknown: (target: string) =>
				`No system in systems.json has the target "${target}". Choose another target in the top bar.`,
			targetMissing: (target: string, systems: string) =>
				`${systems} has no target "${target}" in systems.json, and this run would sign in there. Choose another target, or run only tests of other systems.`,
			protectedConfirm: (target: string) =>
				`${target} is protected: the run there needs to be confirmed.`,
			protectedAdmin: 'Only an admin can start a run on a protected target.',
			checkProtectedAdmin:
				'Only an admin can check the systems on a protected target: the check signs in there as each test user.',
			onlyDestructive: (target: string, tests: string) =>
				`Every test of this run is tagged @destructive, and ${target} is protected: such tests never run there (${tests}). Choose another target.`,
			notImported: 'This process is not imported.',
			noTestLinked: (about: LinkAbout) => `No test is linked to ${linkedTo(about)}.`,
			tooManyLinked: (max: number, about: LinkAbout) =>
				`More than ${max} tests in files that are only partly linked to ${linkedTo(about)}: run a step of it, or the files on the Tests page.`
		},
		runQueue: {
			full: (max: number) =>
				`${max} runs wait in the queue already. Start this one when fewer wait.`,
			othersWait:
				'Runs on the same system wait in the queue. Start this one when they have run, or take them out of the queue on the Results page.',
			gone: 'This run is no longer in the queue.',
			yoursFull: (max: number) =>
				`You have ${max} runs waiting in the queue already. Start this one when one of them has run, or take one out.`,
			notYours: 'Only the person who started this run, or an admin, can take it out of the queue.',
			queuedUnsigned:
				'This run was queued while sign-in was off, and now sign-in is on. Start it again.',
			queuedGone: 'The person who started this run can no longer sign in, so it did not start.'
		},
		testSets: {
			fileBroken: (problem: string) =>
				`sap-tests/test-sets.json cannot be read, so no test set is saved until it is fixed: ${problem}`,
			nameTaken: (name: string) => `There is a test set "${name}" already. Choose another name.`,
			gone: 'This test set is no longer there: it may have been deleted meanwhile.',
			noTests: (name: string) => `The test set "${name}" picks no test now, so no run starts.`,
			tooMany: (name: string, entries: number, max: number) =>
				`The test set "${name}" picks ${entries} files and tests, and a run takes at most ${max}. Narrow its rules.`
		},
		review: {
			generatorWaits: (title: string, files: string) =>
				`The tests the generator wrote from ${title} (${files}) have not been read yet. Open "Record a test", "Let the AI write tests", read them and run, keep or discard them`,
			healerWaits: (title: string, files: string, runId: string) =>
				`The healer's repair of "${title}" (${files}) has not been read yet. Open its run (${runId}), read the diff and press "Run the repaired test", or discard the repair`,
			unreadable: (record: string, problem: string) =>
				`The record of unread test code an AI assistant wrote (${record}) cannot be read, so no test code runs: ${problem}`,
			loadedByOthers: (waiting: string, file: string) =>
				`${waiting}. It changed ${file}, which other tests load too, so until then no test runs.`,
			notReadYet: (file: string) => `${file} has not been read yet`,
			namedBy: (waiting: string, file: string, names: string) =>
				`${waiting}. ${file} names ${names}, so it could load that code: until then no test runs.`,
			untilThen: (waiting: string, file: string) => `${waiting}; until then ${file} does not run.`,
			nobodyRead: (file: string) => `${file} holds code nobody has read yet, so it does not run.`
		},
		odata: {
			lost: 'The OData mock stopped',
			stopped: 'The OData mock was stopped',
			blocked: (what: string) =>
				`${what} while the API tests were set to call it, so no run starts: they would call the SAP system in the settings instead. Start the mock again on the Mock OData page, which puts the API tests back on it, or have an admin confirm there that they may call the SAP system.`,
			switchedOff:
				'The API tests were switched from the OData mock to the SAP system in the settings, so no run starts until that is confirmed. Have an admin switch them back to the mock on the Mock OData page or confirm there that they may call the SAP system; stopping the mock and starting it again also puts the API tests back on it.'
		},
		ai: {
			adminsOnly:
				"Only an admin can use the AI assistants and see their sessions: they show what the application's screens hold.",
			healerAdminsOnly: 'Only an admin can use the healer.',
			plannerOff:
				'The planner is off. It explores the application on its own, with a test user\'s rights, and sends what the screens show to the app\'s AI provider (TEST_APP_AI), so an admin turns it on once that is approved: Settings, "AI assistants" (or TEST_APP_PLANNER=on where the app is started).',
			generatorOff:
				'The generator is off. It walks through the application on its own, with a test user\'s rights, and sends what the screens show to the app\'s AI provider (TEST_APP_AI), so an admin turns it on once that is approved: Settings, "AI assistants" (or TEST_APP_GENERATOR=on where the app is started).',
			healerOff:
				'The healer is off. It sends the test, its error and what the SAP screens show to the app\'s AI provider (TEST_APP_AI), so an admin turns it on once that is approved: Settings, "AI assistants" (or TEST_APP_HEALER=on where the app is started).',
			healerNeedsProvider:
				"The healer reaches Claude through the app's AI provider: set TEST_APP_AI to vertex or foundry. Only a local app may use the Claude login of its computer.",
			needs: (names: string[]) => `The AI needs ${names.join(' and ')}.`,
			otherProject: (name: AiSwitch) =>
				`The ${name} works only on the test project in this repository (SAP_TESTS_DIR points elsewhere).`,
			definitionMissing: (name: AiSwitch, file: string) =>
				`The ${name}'s definition is missing: ${file}.`,
			needsBun: (name: AiSwitch) =>
				`The ${name} needs the app to run on Bun from this repository (it starts src/lib/server/healer-mask.ts).`,
			playwrightMissing: 'Playwright is not installed. Run "bun run setup" in the repository root.'
		},
		aiStatus: {
			badProvider:
				"TEST_APP_AI must be off, vertex or foundry (or anthropic for local tests). The AI is used only through the company's Vertex AI or Microsoft Foundry.",
			badModel: 'TEST_APP_AI_MODEL may only contain letters, digits and . - _ @.',
			badResource:
				'ANTHROPIC_FOUNDRY_RESOURCE must be the name of the Foundry resource (letters, digits and hyphens), not its address.',
			anthropicLocal:
				'TEST_APP_AI=anthropic is for local tests only: not with sign-in on or with HOST on the network. Use vertex or foundry there.',
			vertex: (project: string, location: string) =>
				`Vertex AI, project ${project}, location ${location}`,
			foundry: (resource: string) => `Microsoft Foundry, resource ${resource}`,
			anthropic: 'Anthropic API, for local tests only'
		},
		setup: {
			octaneUrl: 'OCTANE_URL is not a web address such as https://octane.example.com.',
			octaneHttps:
				'OCTANE_URL must start with https://. Over http:// the API access key would cross the network unencrypted; only an address on this computer (localhost) may use http://.',
			octaneNumber: (name: string) =>
				`${name} must be a number: in a link to Octane, ?p=<shared space>/<workspace>.`,
			signavioUrl: 'SIGNAVIO_URL is not a web address such as https://editor.signavio.com.',
			signavioHttps:
				'SIGNAVIO_URL must start with https://. Over http:// the password would cross the network unencrypted; only an address on this computer may use http://.',
			signavioTenant:
				'SIGNAVIO_TENANT must be the workspace ID, letters and digits only: in Signavio, Help > Workspace information.',
			gitUrl:
				'UFT_GIT_URL must be the HTTPS address of the repository, e.g. https://github.com/org/uft-tests.git.',
			gitHttps:
				'UFT_GIT_URL must start with https://: the access token would otherwise cross the network unencrypted.',
			gitCredentials:
				'UFT_GIT_URL must not hold a user or token: put them into UFT_GIT_USER and UFT_GIT_TOKEN.',
			correctIt: (problem: string) => `${problem} Correct it on the Settings page.`,
			octaneNotSetUp: (names: string) =>
				`Octane is not set up yet. Set ${names} on the Settings page.`,
			signavioNotSetUp: (names: string) =>
				`Signavio is not set up yet. Set ${names} on the Settings page.`
		},
		notes: {
			uftNoTest:
				'No UFT test found: a test is a folder with Action0, Action1, … folders, each with a Script.mts.',
			uftNoRepository:
				'No object repository in XML found. UFT keeps them in binary files (ObjectRepository.bdb, *.tsr) that the import cannot read: export them in UFT (Object Repository Manager › File › Export to XML) next to the tests, then the import knows the technical names of the fields.',
			uftKept: (file: string) => `The test file was imported before and is kept as it is: ${file}.`,
			octaneCalls: (calls: string) => `Calls ${calls}: those steps are not imported.`,
			octaneNoSteps: 'The test has no steps in Octane.',
			octaneImportedBefore: (file: string) => `Its test file was imported before: ${file}.`,
			bpNoSteps: 'The procedure has no steps in the script.',
			bpImportedBefore: (file: string) => `Its test file was imported before: ${file}.`
		},
		auth: {
			inviteUsed: 'This invite was used already.',
			recoveryUsed: 'This recovery link was used already.',
			signInOff: 'Sign-in is off.',
			inviteGone: 'This invite was used, has expired or was revoked already.',
			noPerson: 'No such person.',
			adminOnly: 'Only an admin can do this.',
			linkInvalid: 'This link is not valid (any more). Ask an admin for an invite.',
			namesFixed: 'Names cannot be changed.',
			freshForPasskey: 'Sign in again to add a passkey.',
			freshForAdminInvite: 'Sign in again to invite an admin.',
			usePeople: 'Use the People settings.',
			roleValues: 'The role is admin or member.',
			lastAdminRole: 'The last admin keeps the role.',
			lastAdminAccess: 'The last admin keeps the access.'
		},
		commands: {
			resultGone: 'This result no longer exists.',
			nothingWaiting: 'Nothing of this is waiting to be read.',
			onlyStarter: (name: string | undefined): string =>
				`Only ${name ?? 'who started it'} or an admin can stop this recording.`,
			couldNotSave: (name: string, reason: string) => `Could not save ${name}: ${reason}`,
			couldNotRemove: (name: string, reason: string) => `Could not remove ${name}: ${reason}`
		},
		octane: {
			signIn: 'Signing in to Octane',
			signOut: 'Signing out',
			search: 'Searching Octane',
			readTests: 'Reading the tests',
			readSteps: (id: string) => `Reading the steps of test ${id}`,
			tooLarge: (what: string, mb: number) =>
				`${what}: Octane's answer is larger than ${mb} MB and was not read.`,
			keyRefused: (what: string) =>
				`${what}: Octane did not accept the API access key (client ID and secret) or the session expired.`,
			noAccess: (what: string) =>
				`${what}: the API access key has no access to shared space or workspace (403).`,
			answered: (what: string, status: number, detail: string) =>
				`${what}: Octane answered ${status}${detail ? `: ${detail}` : ''}`,
			unreachable: (what: string, origin: string, reason: string) =>
				`${what}: could not reach ${origin} (${reason}).`,
			redirected: (what: string, target: string | null): string =>
				`${what}: Octane redirected to ${target ?? 'another page'}. Check the address in Settings: the server itself, without /ui.`,
			noCookie: 'Signing in to Octane: the answer carried no session cookie.',
			notTests: (what: string) => `${what}: Octane's answer is not a list of tests.`,
			idsAreNumbers: 'Octane ids are numbers.',
			notScript: (what: string) => `${what}: Octane's answer is not a script.`,
			noSystem: (folder: string) => `No system in systems.json records into tests/${folder}.`,
			unknownTests: (ids: string) => `Octane has no test ${ids} in this workspace.`,
			onlyManual: (tests: string) =>
				`Only manual and Gherkin tests have steps to import, not ${tests}.`,
			unknownKind: 'unknown',
			invalidName: 'Invalid file name.'
		},
		bestPractices: {
			noSystem: (folder: string) => `No system in systems.json records into tests/${folder}.`,
			noScopeItem: 'The scope item is missing, or it is no ID such as BD9.',
			noProcedure: (n: number) => `The script has no test procedure ${n}.`,
			invalidName: 'Invalid file name.'
		},
		signavio: {
			signIn: 'Signing in to Signavio',
			readFolders: 'Reading the folders of the workspace',
			readFolder: 'Reading the folder',
			search: 'Searching Signavio',
			readModel: 'Reading the model',
			readDiagram: 'Reading the diagram',
			tooLarge: (what: string) => `${what}: the answer is larger than the app reads.`,
			incomplete: (what: string, reason: string) =>
				`${what}: Signavio's answer did not arrive completely (${reason}).`,
			refused: (what: string) =>
				`${what}: Signavio did not accept the user and password, or the session expired. ${SSO_HINT}`,
			noAccess: (what: string) => `${what}: the user has no access to this in Signavio (403).`,
			unknown: (what: string) => `${what}: Signavio does not know it (404).`,
			answered: (what: string, status: number, said: string) =>
				`${what}: Signavio answered ${status}${said ? `: ${said}` : ''}`,
			unreachable: (what: string, url: string, reason: string) =>
				`${what}: could not reach ${url} (${reason}).`,
			redirected: (what: string, host: string | undefined): string =>
				`${what}: Signavio sent the request on to ${host ?? 'another page'}, as it does for a sign-in in the browser. ${SSO_HINT} Check the address in Settings as well: the workspace's host alone.`,
			notEntries: (what: string) => `${what}: Signavio's answer is not a list of entries.`,
			notToken: (what: string) => `${what}: the answer is not a session token. ${SSO_HINT}`,
			noCookie: (what: string) => `${what}: the answer carried no session cookie.`,
			folderId: 'A Signavio folder ID has letters and digits only.',
			modelId: 'A Signavio model ID has letters and digits only.',
			notModel: (what: string) => `${what}: Signavio's answer is not a model.`,
			noBpmnExport: (what: string) =>
				`${what}: Signavio has no BPMN 2.0 export for this model. Only BPMN diagrams have one.`,
			notBpmn: (what: string) => `${what}: Signavio's answer is not BPMN 2.0 XML.`,
			sharedDocuments: 'Shared documents',
			myDocuments: 'My documents',
			doctype: 'The diagram declares a document type, which the app does not read.',
			notXml: (reason: string) => `The diagram is not well-formed XML: ${reason}`,
			noDefinitions: 'The diagram is not BPMN 2.0 XML: no definitions.',
			noSteps: 'The diagram has no steps: no task, gateway or event was found in it.',
			notImported: 'This process is not imported.',
			savedDuringImport: 'The diagram was saved in Signavio during the import. Import it again.',
			noPlanName: (model: string) => `No plan can be named after the model ${model}.`
		},
		uft: {
			tooMuch: (files: number, millions: number) =>
				`The folder holds more than the importer reads at once (${files} files, ${millions} million characters). Import a part of it.`,
			uploadGone: 'This upload is no longer there. Choose the folder again.',
			notInUpload: (path: string) => `Not a file inside the upload: ${path}`,
			uploadTooMuch: (files: number) =>
				`The folder holds more than the importer reads at once (${files} files). Upload a part of it.`,
			gitMissing: 'Git is not installed on the server: the app needs the git command on its PATH.',
			readGitFirst: 'Read the tests from Git first.',
			noSystem: (folder: string) => `No SAP system in systems.json records into tests/${folder}.`,
			noTest: (path: string): string =>
				`The source has no UFT test ${path || '(its root folder)'}.`,
			invalidName: 'Invalid file name.'
		},
		uftNote: {
			actionsByNumber:
				'The flow calls its actions by name; which folder holds which action is in the binary Test.tsp, so they were matched in the order of their numbers. Check that each step holds the right action.',
			repositoryNotRead: (problem: string) => `Object repository not read: ${problem}`,
			iterations: (action: string, rows: string) =>
				`UFT runs the action "${action}" for the rows ${rows} of its data sheet; the test runs it once.`,
			dataSheet:
				'UFT runs a test once per row of its global data sheet (unless set to one iteration); the test file runs it once, with the values in DATA.'
		},
		workflow: {
			giveAddress: 'Give the address of the application.',
			secretInAddress:
				'The address holds a password from the settings. Give the address without it.',
			describe: 'Describe the business process to test.',
			gone: 'There is no such workflow.',
			cancelled: 'This workflow was cancelled.',
			planning: 'The planner is working on this workflow. Wait until it has finished, or stop it.',
			noPlan: 'This workflow has no plan to approve.',
			notAsRead:
				'The plan is not the text you read: it was changed since. It is shown again; read it before you approve it.',
			sayWhat: 'Say what the planner should change.',
			writing:
				'The generator is writing the tests of this workflow. Wait until it has finished, or stop it.',
			done: 'This workflow is done.',
			testing: 'The tests of this workflow are running. Wait until the run has ended.',
			repairFirst:
				'The tests of this workflow ran and failed. Repair them on its page, or finish it as it is.',
			noRepair: 'This test of the workflow does not wait for a repair.',
			notApproved: 'The plan of this workflow is not approved, or its tests are already under way.',
			approveAgain:
				'The plan was changed after it was approved. Read it and approve it again before tests are written from it.',
			notRecording: 'The tests of this workflow are not being recorded.',
			noTestsToRead: 'This workflow has no tests waiting to be read.',
			readFirst: 'Tests of this workflow wait to be read. Read or discard them first.',
			queued:
				'This workflow waits in the queue. Wait until its turn has come, or take it out of the queue.',
			notQueued: 'This workflow does not wait in the queue.',
			queuedNoAdmin:
				'The person who put it in the queue is no longer an admin of the app. An admin starts it again.',
			queuedUnsigned:
				'It was put in the queue while sign-in was off. With sign-in on, an admin starts it again.',
			testDataMissing:
				'The plan needs test data that is not there yet. The workflow lists what is missing.',
			testDataCatalog:
				'The test data catalog (sap-tests/test-data/catalog.ts) cannot be loaded as it is now, so nothing says which test data the plan needs. Correct the catalog first.',
			testDataUnchecked:
				"The app could not run its test data check, so nothing says which test data the plan needs. The app's log says why.",
			queuedBefore:
				'It was put in the queue by an earlier version of the app, which did not keep who asked. An admin starts it again.'
		},
		assistant: {
			describeProcess: 'Describe the business process to plan.',
			notAPlan: 'This is no plan of sap-tests/specs.',
			planTooLong: 'The plan is too long to save here.',
			planEmptyNotSaved: 'An empty plan is not saved.',
			workingOnPlan: (who: AiSwitch): string =>
				`The ${who} is working on this plan. Save once it has finished.`,
			planGone: 'The plan is no longer there.',
			planChanged:
				'The plan was changed since you opened it. Your text is still in the field: copy it, and open the plan again.',
			choosePlan: 'Choose a plan from sap-tests/specs.',
			planUnreadable: (plan: string) => `The plan ${plan} cannot be read.`,
			planEmpty: (plan: string) => `The plan ${plan} is empty.`,
			planTooLongToUse: (plan: string, max: number) =>
				`The plan ${plan} is longer than ${max} characters; split it.`,
			planNotAsRead: (plan: string) =>
				`The plan ${plan} is not the text you read: it was changed or replaced since this page showed it. Read it again.`,
			definitionUnreadable: (who: AiSwitch, reason: string): string =>
				`The ${who}'s definition cannot be read: ${reason}`,
			noSuchSystem: (id: string) => `There is no system "${id}" in sap-tests/systems.json.`,
			proxyFailed: (who: AiSwitch, reason: string): string =>
				`The ${who}'s proxy could not start: ${reason}`,
			internalHosts: (hosts: string) =>
				`${hosts} is an address on the app's own server or in its network, which a session does not reach. If it is the application, an operator adds the host to TEST_APP_PLANNER_HOSTS where the app is started.`,
			hostUnknown: (hosts: string, who: AiSwitch): string =>
				`This computer finds no address for ${hosts}. Check the address; the ${who} reaches an application only directly, not through a company proxy.`,
			working: (who: AiSwitch): string => `The ${who} is working already.`,
			healerWorking: (title: string | undefined) => `The healer is working on "${title}".`,
			healerBusy: (title: string) => `The healer is working on "${title}". Wait or stop it first.`,
			runGoing: (who: AiSwitch): string => `A run is going; start the ${who} when it has finished.`,
			noSession: 'The session could not be created.',
			boundaryFailed: (who: AiSwitch, reason: string): string =>
				`The run boundary of the ${who} could not be set up: ${reason}`,
			notSaved: (reason: string) => `The session could not be saved: ${reason}`,
			couldNotStart: (who: AiSwitch, reason: string): string =>
				`The ${who} could not start: ${reason}`,
			notGenerator: 'This is no session of the generator.',
			generatorWorking: 'The generator is still working.',
			justStopped:
				'The generator has only just stopped and a test may still be written. Try again in a few seconds.',
			unreadRecord: (reason: string) => `The record of unread code cannot be read: ${reason}`,
			notAsShown: (files: string) => `Not what this page showed: ${files}. Read the tests again.`,
			noTestLeft: 'No test of this session is left.',
			notRemoved: (reason: string) => `A test could not be removed: ${reason}`,
			badAddress:
				'The address must start with http:// or https:// and hold no user name or password.',
			giveAddress: 'Give the address of the application.',
			noAddressYet: (system: string, setting: string) =>
				`${system} has no address yet (${setting}, Settings page).`,
			onHost: (host: string, system: string) =>
				`The address must be on ${host}, the host of ${system}.`,
			startsWith: (origin: string, system: string) =>
				`The address must start with ${origin}, the address of ${system}.`,
			generatorBusy: 'The generator is writing tests in an application. Wait or stop it first.',
			plannerBusy: 'The planner is exploring an application. Wait or stop it first.',
			unknownRunTest: 'Unknown run or test.',
			detailsGone: 'The details of this run are no longer kept.',
			testFileGone: (file: string) => `The test file ${file} no longer exists.`,
			healerNoAddress: (system: string, setting: string) =>
				`${system} has no address yet (${setting}, Settings page), so the healer cannot keep the test's browser on it.`,
			runGone: 'This run no longer exists.',
			runStillGoing: 'The run is still going.',
			filesGone: 'The files of this run are no longer kept.',
			notInRun: 'This test is not part of the run.',
			notSignIn: 'The healer repairs tests, not the sign-in.',
			onlyFailed: 'The healer works on tests that failed.',
			healerNotOnTest: 'The healer did not work on this test.',
			healerStillWorking: 'The healer is still working.',
			originalsMissing:
				'The record of the files before the repair is missing; nothing was put back.',
			repairDiscarded: 'The repair was discarded.'
		},
		/** What an AI assistant did in a session, a line each (session-line.ts). */
		session: {
			/** A tool call: on a path as it is, on a name in quotes. */
			tool: {
				reads: (path?: string) => `Reads ${path ?? ''}`,
				searches: (path?: string) => `Searches ${path || 'the files'}`,
				changes: (path?: string) => `Changes ${path ?? ''}`,
				runsTest: (name?: string) => `Runs the test${quoted(name)}`,
				debugsTest: () => 'Runs the test and pauses where it fails',
				listsTests: () => 'Lists the tests',
				looksAtPage: () => 'Looks at the page',
				waitsForPage: () => 'Waits for the page',
				inspectsPage: () => 'Inspects the page',
				inspectsControl: () => 'Inspects a control',
				asksLocator: () => 'Asks Playwright for a locator',
				readsConsole: () => 'Reads the browser console',
				readsNetwork: () => 'Reads the network requests',
				opensBrowser: () => 'Opens the browser',
				readsBrowserLog: () => 'Reads what it did in the browser',
				writesTest: (name?: string) => `Writes the test${quoted(name)}`,
				checksLocator: (name?: string) => `Checks a locator${quoted(name)}`,
				savesPlan: (name?: string) => `Saves the plan${quoted(name)}`,
				opens: (name?: string) => `Opens${quoted(name)}`,
				goesBack: () => 'Goes back',
				takesScreenshot: () => 'Takes a screenshot',
				clicks: (name?: string) => `Clicks${quoted(name)}`,
				pointsAt: (name?: string) => `Points at${quoted(name)}`,
				typesInto: (name?: string) => `Types into${quoted(name)}`,
				choosesIn: (name?: string) => `Chooses in${quoted(name)}`,
				presses: (name?: string) => `Presses${quoted(name)}`,
				drags: () => 'Drags an element',
				answersDialog: () => 'Answers a dialog',
				closesBrowser: () => 'Closes the browser',
				readsTestCode: () => 'Reads the test code',
				/** A tool without words of its own: its name. */
				other: (name?: string) => name ?? ''
			},
			notAllowed: (call: string, reason: string) => `Not allowed: ${call} (${reason})`,
			reaches: (hosts: string) => `The test's browser reaches only: ${hosts}`,
			reachesNone:
				"The test's browser reaches no host: the test names no address and starts signed in to no system.",
			internalHosts: (hosts: string) =>
				`Not reachable in this session, as addresses on the app's server or in its network: ${hosts}`,
			unresolvedHosts: (hosts: string) =>
				`Not reachable in this session, as this computer finds no address: ${hosts}`,
			modelFailed: (error: string) => `The model call failed: ${error}`,
			diffNotSaved: (error: string) => `The diff could not be saved: ${error}`,
			notWritten: (file: string) =>
				`Not written: ${file} (the record of unread code could not be saved)`,
			outcome: { passed: 'passed', failed: 'failed' },
			locator: 'locator',
			noAnswer: 'no answer',
			matches: (matches: number, visible: number) =>
				`${matches} ${matches === 1 ? 'match' : 'matches'}, ${visible} visible`,
			checkFailed: (error: string) => `The check failed: ${error}`,
			staticSkipped: (why: string) => `not type-checked and linted (${why})`,
			staticClean: 'the type check and the linter found nothing',
			staticFound: (n: number) => `the type check and the linter found ${plural(n, 'problem')}`,
			canFailUnknown: (why: string) => `not known whether it can fail (${why})`,
			canFail: (line: number) => `fails when the expected value in line ${line} is changed`,
			cannotFail: (line: number) =>
				`still passes when the expected value in line ${line} is changed`,
			/** Why a session ended, when the app says so itself. */
			problem: {
				appStopped: 'The app stopped.',
				providerError: 'The AI provider answered with an error.',
				budget: (usd: number, setting: string) => `Stopped at the budget of $${usd} (${setting}).`,
				turns: (max: number) => `Stopped after ${max} turns.`,
				stoppedWithError: (who: AiSwitch) => `The ${who} stopped with an error.`
			}
		},
		/**
		 * A line of the activity list (Settings → People), by its event (activity.ts): the whole line,
		 * the action and what it was about. A row is worded from its event only while its English
		 * here matches the English stored with it (store.ts): a changed line leaves older rows in
		 * their English.
		 */
		activity: {
			signedIn: () => 'Signed in',
			signedOut: () => 'Signed out',
			registered: (e: { as: 'admin' | 'member' | 'recovery' }) =>
				`Registered: ${e.as === 'recovery' ? 'as admin with a recovery link' : `as ${e.as}`}`,
			recoveryLinkOpened: (e: { until: string }) => `Recovery link opened: valid until ${e.until}`,
			roleMadePlain: (e: { name: string }) =>
				`Made member: ${e.name}: the stored role was not a plain one`,
			invited: (e: { name: string; role: 'admin' | 'member' }) => `Invited: ${e.name} as ${e.role}`,
			inviteRevoked: (e: { name: string; role: 'admin' | 'member' }) =>
				`Revoked invite: ${e.name} as ${e.role}`,
			personChanged: (e: {
				change: 'madeAdmin' | 'madeMember' | 'blocked' | 'unblocked' | 'removed';
				name: string;
				revoked: number;
			}) =>
				`${PERSON_CHANGE[e.change]}: ${e.name}${e.revoked ? `; ${plural(e.revoked, 'unused invite')} of theirs revoked` : ''}`,
			runNamed: (e: { id: string }) => `Named a run: ${e.id}`,
			runStarted: (e: {
				about?: string;
				tests?: number;
				files?: string;
				target?: string;
				confirmed?: boolean;
			}) =>
				`Started a run: ${e.about === undefined ? (e.files ?? 'all tests') : `${e.about}: ${e.tests ?? 0} tests`}${onTarget(e)}`,
			runStopped: (e: { id: string }) => `Stopped a run: ${e.id}`,
			systemsChecked: (e: { target?: string }) =>
				`Checked the systems${e.target === undefined ? '' : ` on ${e.target}`}`,
			runQueued: (e: {
				about?: string;
				tests?: number;
				files?: string;
				target?: string;
				confirmed?: boolean;
			}) =>
				`Put a run in the queue, to start when its turn comes: ${e.about === undefined ? (e.files ?? 'all tests') : `${e.about}: ${e.tests ?? 0} tests`}${onTarget(e)}`,
			runQueueStarted: (e: { id: string }) =>
				`The turn of a run in the queue came, and it started: ${e.id}`,
			runQueueRefused: (e: { id: string }) =>
				`The turn of a run in the queue came, but it did not start; the Results page says why: ${e.id}`,
			runUnqueued: (e: { id: string }) => `Took a run out of the queue: ${e.id}`,
			octaneImported: (e: { ids: string }) => `Imported tests from Octane: ${e.ids}`,
			octanePlansReplaced: (e: { files: string }) =>
				`Replaced plans by an Octane import: ${e.files}`,
			uftRead: (e: { repository: string; commit: string }) =>
				`Read UFT tests from Git: ${e.repository} ${e.commit}`,
			uftImported: (e: { names: string }) => `Imported tests from UFT: ${e.names}`,
			uftPlansReplaced: (e: { files: string }) => `Replaced plans by a UFT import: ${e.files}`,
			bestPracticesImported: (e: { scopeItem: string; procedures: string }) =>
				`Imported test procedures of SAP Best Practices scope item ${e.scopeItem}: ${e.procedures}`,
			bestPracticesPlansReplaced: (e: { files: string }) =>
				`Replaced plans by an SAP Best Practices import: ${e.files}`,
			processImported: (e: { name: string; model: string }) =>
				`Imported a process from Signavio: ${e.name} (${e.model})`,
			processRemoved: (e: { name: string; model: string }) =>
				`Removed an imported process: ${e.name} (${e.model})`,
			processPlanWritten: (e: { name: string; model: string; file: string; replaced: boolean }) =>
				`${e.replaced ? 'Replaced a plan by one written from a Signavio process' : 'Wrote a plan from a Signavio process'}: ${e.name} (${e.model}): ${e.file}`,
			planCorrected: (e: { name: string }) => `Corrected a plan: ${e.name}`,
			plannerStarted: (e: { flow: string }) => `Started the planner: ${e.flow}`,
			generatorStarted: (e: { flow: string }) =>
				`Started the generator on a plan they read: ${e.flow}`,
			sessionStopped: (e: { who: 'planner' | 'generator'; id: string }) =>
				`Stopped the ${e.who}: ${e.id}`,
			generatedRan: (e: { id: string; files: string }) =>
				`Read and ran tests of the generator: ${e.id} ${e.files}`,
			generatedKept: (e: { id: string }) => `Read and kept tests of the generator: ${e.id}`,
			generatedDiscarded: (e: { id: string }) => `Discarded tests of the generator: ${e.id}`,
			workflowStarted: (e: { source: string; what: string }) =>
				`Started a workflow (${e.source}): ${e.what}`,
			workflowApproved: (e: { plan: string }) => `Approved the plan of a workflow: ${e.plan}`,
			workflowSentBack: (e: { plan: string }) =>
				`Sent the plan of a workflow back to the planner: ${e.plan}`,
			workflowCancelled: (e: { id: string }) => `Cancelled a workflow: ${e.id}`,
			workflowQueued: (e: { id: string }) =>
				`Put a workflow in the queue, to start when its turn comes: ${e.id}`,
			workflowClosed: (e: { plan: string }) =>
				`Finished a workflow with tests that still fail: ${e.plan}`,
			workflowQueueStarted: (e: { id: string }) =>
				`The turn of a workflow in the queue came, and its AI session started: ${e.id}`,
			workflowQueueRefused: (e: { id: string }) =>
				`The turn of a workflow in the queue came, but its AI session did not start; the workflow's page says why: ${e.id}`,
			workflowUnqueued: (e: { id: string }) => `Took a workflow out of the queue: ${e.id}`,
			workflowWrites: (e: { plan: string }) =>
				`Started the generator on the approved plan of a workflow: ${e.plan}`,
			workflowRecords: (e: { plan: string }) =>
				`Chose to record the tests of a workflow: ${e.plan}`,
			workflowRecorded: (e: { plan: string }) =>
				`Finished a workflow with recorded tests: ${e.plan}`,
			reviewAsked: (e: { runId: string; testId: string }) =>
				`Asked for a review of AI-written tests: ${e.runId} ${e.testId}`,
			healerStarted: (e: { runId: string; testId: string }) =>
				`Started the healer: ${e.runId} ${e.testId}`,
			healerStopped: (e: { runId: string; testId: string }) =>
				`Stopped the healer: ${e.runId} ${e.testId}`,
			repairRan: (e: { runId: string; testId: string }) =>
				`Read and ran a repair of the healer: ${e.runId} ${e.testId}`,
			repairDiscarded: (e: { runId: string; testId: string }) =>
				`Discarded a repair of the healer: ${e.runId} ${e.testId}`,
			aiChecked: (e: { ok: boolean }) =>
				`Checked the AI connection: ${e.ok ? 'answered' : 'failed'}`,
			aiSwitched: (e: { who: AiSwitch; on: boolean; stopped: boolean }) =>
				`Turned the ${e.who} ${e.on ? 'on' : 'off'}${e.stopped ? ': and stopped its session' : ''}`,
			settingChanged: (e: { name: string }) => `Changed a setting: ${e.name}`,
			settingRemoved: (e: { name: string }) => `Removed a setting: ${e.name}`,
			recordingStarted: (e: { file: string }) => `Started a recording: ${e.file}`,
			recordingStopped: (e: { file?: string }) =>
				`Stopped a recording${e.file ? `: ${e.file}` : ''}`,
			testsCommitted: (e: { branch: string; pushed: boolean }) =>
				`Committed saved tests on branch ${e.branch}${e.pushed ? ' and pushed it' : ''}`,
			testsNotCommitted: (e: { branch?: string }) =>
				e.branch
					? `Committed saved tests on branch ${e.branch}, but could not push it`
					: 'Saved tests, but could not commit them'
		},
		/** Why a recording cannot start (recorder.ts). */
		recorder: {
			noSystem: (folder: string) => `No system in systems.json records into tests/${folder}.`,
			running: 'A recording is already running.',
			giveName: 'Give the flow a name.',
			invalidName: 'Invalid file name.',
			exists: (file: string) => `${file} already exists.`,
			noUrl: (urlVar: string) =>
				`No URL given and ${urlVar} is not set (Settings page or sap-tests/.env).`,
			notWebAddress: 'The start URL must start with https:// or http://.',
			credentialsMissing: (user: string, password: string) =>
				`${user} / ${password} missing (Settings page or sap-tests/.env).`,
			sameHost: (title: string, urlVar: string) =>
				`The recorder logs in with the stored credentials of ${title}, so the start URL must be on the same host as ${urlVar}.`,
			httpsOnly: (title: string) =>
				`The recorder logs in with the stored credentials of ${title}, so the start URL must start with https:// (http:// only on this computer).`,
			ownAddressUnset: (urlVar: string, title: string) =>
				`${urlVar} is not set, and only an admin can record on an address that is not ${title}'s own.`,
			ownAddressOnly: (urlVar: string) =>
				`Only an admin can record on another address: the start URL must be on the same host as ${urlVar}.`,
			ui5Missing: (dir: string) => `The UI5 recorder is missing in ${dir}/sap-plugin.`,
			playwrightMissing: (dir: string) =>
				`Playwright is not installed in ${dir}. Run "bun run setup" in the repo root.`,
			webguiMissing: (dir: string) =>
				`The WebGUI recorder (Playwright-SAP) is not installed in ${dir}. Run "bun run setup" in the repo root.`
		}
	},

	/** What the check of a test file found, by its rule (spec-parser.ts); the page words it. */
	finding: {
		'no-fixed-wait': 'Fixed wait. Wait for a control or status message instead.',
		'no-css-xpath': (selector: string) =>
			`${selector.toUpperCase()} selector on an SAP screen. Use getByRoleUI5 / getByRoleSID / locateSID.`,
		'no-locate-ui5':
			'locateUI5 is no longer part of the SAP plugin. Use getByRoleUI5 or locateUI5Control.',
		'avoid-nth': '.nth() only when no property identifies the control uniquely.',
		'prefer-sap-locator': 'Standard locator on an SAP screen. Prefer the SAP locator or a helper.',
		'no-literal-secret': 'Password typed as a literal. Read it from .env.',
		'no-secret-fill':
			'fill writes the password into the report and the step list. Use fillSecret from sap-plugin.',
		'assert-after-change': 'Data-changing step without an assertion right after it.',
		'literal-number':
			'SAP number written into the test (document, customer or material). Use the number the test created or read, or testData() for master data.',
		'latest-row':
			"Picks a list row by its place (first or last). Find the test's own document by the reference it created (newReference) or its number.",
		'read-back':
			'Saves without reading back what was stored. Check it through the API, or open the document again with the number the test read.',
		'number-as-number':
			'Document number turned into a number, which drops its leading zeros. SAP numbers are text: keep them as strings.',
		'has-assertion': 'Test has no assertion.',
		'process-link':
			'This link to a Signavio process cannot be read. Write the description as text in the file: the model ID, "#" and the BPMN ID of the step, as the Processes from Signavio page copies it.',
		tag: 'The tags of this test cannot be read. Write them as text in the call ({ tag: "@destructive" }): the Test Lab app reads tags from the file to know which tests a run on a protected system leaves out.',
		'ai-review':
			'AI-generated test without a named reviewer. Whoever reviewed it puts their name in the comment at the top of the file.',
		'uft-review':
			'Test translated from UFT without a named reviewer. Whoever checked the translation puts their name in the comment at the top of the file.'
	}
};
