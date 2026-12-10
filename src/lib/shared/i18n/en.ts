// The app's texts in English: the complete catalogue every other language is checked against and
// falls back to (catalogue.ts). Sentences are whole templates with named values, never pieces
// joined in code, so that a language can order them its own way. `{name}` in a text marks where a
// page puts a link (segments in catalogue.ts).
import { cap, targetEn, valueEn, type Target, type Value } from './grammar.js';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
		line: (line: number) => `Line ${line}: `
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
		signOut: (name: string, admin: boolean) => `Sign out: ${name}${admin ? ' (admin)' : ''}`,
		pageTitle: (page: string) => `${page} · SAP Test Lab`
	},

	nav: {
		home: 'Home',
		tests: 'Tests',
		runs: 'Results',
		processes: 'Processes',
		recorder: 'Record a test',
		import: 'Bring tests in',
		octane: 'Import from Octane',
		uft: 'Move from UFT',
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
		running: 'Tests are running right now.',
		watch: 'Watch the progress',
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
		viewSteps: 'View steps',
		run: 'Run',
		hidden: (n: number) =>
			`${plural(n, 'file')} with tests of the app's own tools ${n === 1 ? 'is' : 'are'} not listed. “Technical details” in the top bar shows them.`
	},

	runs: {
		title: 'Results',
		nothingYet: 'Nothing has run yet',
		empty: 'Run tests from the {home} or the {tests}; every run is listed here afterwards.',
		homePage: 'home page',
		testsPage: 'tests page',
		run: 'Run',
		tests: 'Tests',
		whatRan: 'What ran',
		showing: (shown: number, total: number) => `Showing ${shown} of ${total} results`,
		older: 'Show older results'
	},

	run: {
		from: (when: string) => `Run from ${when}`,
		rename: (named: boolean): string => (named ? 'Change the name' : 'Name this run'),
		stop: 'Stop',
		again: 'Run again',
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
		group: 'Group of steps'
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
	}
};
