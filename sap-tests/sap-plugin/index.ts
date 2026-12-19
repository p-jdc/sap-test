// SAP locators on stock Playwright. Specs import `test` and `expect` from here instead of
// '@playwright/test' and keep calling page.getByRoleUI5 / locateSID / getByRoleSID /
// SAPLogin exactly as with the Playwright-SAP fork, so code recorded with the fork's codegen runs
// unchanged. The selector strings and the login flow follow the fork's client code
// (packages/playwright-core/src/utils/isomorphic/sap/locatorUtils.ts and client/page.ts,
// Apache-2.0, Copyright Arpit Sureka). waitForUI5 and the ui5* model reads (ui5.ts) are our own
// additions; the fork has no counterpart.
import { existsSync } from 'node:fs';
import { test as base, expect, selectors } from '@playwright/test';
import type { BrowserContext, Locator, Page, Response, TestInfo } from '@playwright/test';
import { agentLimited, agentProxy, limitHosts } from './agent-hosts';
import { ENGINES, ENGINE_NAMES, engineSource } from './engines';
import { sapLogin } from './login';
import type { LoginRules } from './login';
import { fillSecret } from './secret';
import { sessionFile } from './session';
import { forgetBroker } from './sign-in-broker';
import { signInProject, signInSystem, signInSystems } from './systems';
import { signInAccounts } from './systems-schema';
import { withClient, withLanguage } from './target';
import {
	UI5_CHART_POINT_ENGINE,
	UI5_CONTROL_ENGINE,
	ui5ChartPointEngine,
	ui5ControlEngine,
	ui5ControlSelector
} from './ui5control';
import type { UI5ControlSelector } from './ui5control';
import { ui5BoundData, ui5HasPendingChanges, ui5ModelProperty, waitForUI5 } from './ui5';
import type { WaitForUI5Options } from './ui5';
import { sidPrefixMapping } from './vendor/playwright-sap/isomorphic/sidPrefixMapping';
import {
	currentTestData,
	lookup,
	testDataSetting,
	type TestDataKey,
	type TestDataValue
} from './test-data';
import { notReadyReason } from './preflight-problems';
import { chooseTestData, noLookUpForOwnFile } from './test-data-lookup';
import {
	chooseUser,
	describeChoice,
	testUser,
	userSessionKey,
	type TestUser,
	type UserChoice
} from './users';
import { attachWebGUIState } from './webgui';
import { readUserFormats, startUpAddress, type UserFormats } from './user-formats';

export type ByRoleUI5Properties = Record<string, string>;
export type ByRoleUI5Options = { exact?: boolean };
export type ByRoleSIDOptions = { name?: string; pos?: number; wnd?: number; sub?: string };

export interface SapPageMethods {
	/** A UI5 control by its type (last part of the class name) and property values. */
	getByRoleUI5(role: string, properties?: ByRoleUI5Properties, options?: ByRoleUI5Options): Locator;
	/**
	 * SPIKE. A UI5 control by a control selector in UI5's own format (OPA5, wdi5, RecordReplay):
	 * control type, properties, binding path and the control it sits in.
	 */
	locateUI5Control(selector: UI5ControlSelector): Locator;
	/** A WebGUI element by its full SID path, e.g. `wnd[0]/tbar[1]/btn[8]`. */
	locateSID(sid: string): Locator;
	/** A WebGUI element by role and name or position, e.g. `('textField', { name: 'VBAK-VBELN' })`. */
	getByRoleSID(role: string, options: ByRoleSIDOptions): Locator;
	/**
	 * Logs in on a Fiori launchpad or NetWeaver login page. When the test starts with a saved
	 * session (the SAP projects, see session.ts), it only opens `url` and types nothing; a login
	 * page there means the session has expired, which fails the test. Tests get no password (it
	 * stays with the sign-in setup), so `process.env.SAP_PASSWORD!` is undefined there. Without a saved session a
	 * test types nothing either, because its trace would record the password; a test against a
	 * stand-in page allows it with `test.use({ allowPasswordInTrace: true })`.
	 */
	SAPLogin(username: string, password: string, url?: string): Promise<Response | null>;
	/**
	 * Waits until UI5 has rendered and is at rest (no open request, timer or rendering). For state
	 * that does not retry, such as the model reads below; clicks and `expect` wait on their own.
	 */
	waitForUI5(options?: WaitForUI5Options): Promise<void>;
	/** The entries a list or table has loaded from its model ('items', or 'rows' for sap.ui.table). */
	ui5BoundData(control: Locator, aggregation?: string): Promise<unknown[]>;
	/** A model value: '/absolute' from the model's root, otherwise relative to the control's entity. */
	ui5ModelProperty(control: Locator, path: string, model?: string): Promise<unknown>;
	/** Whether the control's OData model holds changes that are not saved yet. */
	ui5HasPendingChanges(control: Locator, model?: string): Promise<boolean>;
	/**
	 * The date format and decimal notation the page's SAP user has in SU01, from the launchpad's
	 * start-up service, with `date(day)`, `number(value, places)` and `amount(value, currency)` to
	 * write values as SAP shows them and reads them typed (sap-plugin/user-formats.ts).
	 */
	userFormats(): Promise<UserFormats>;
}

/**
 * The UI5 locators on a locator: what is inside the control it stands for, as with Playwright's
 * own `row.getByRole(...)`. `page.getByRoleUI5('ColumnListItem', …).getByRoleUI5('Text')`.
 */
export type SapLocatorMethods = Pick<SapPageMethods, 'getByRoleUI5' | 'locateUI5Control'>;

declare module 'playwright-core' {
	// oxlint-disable-next-line no-shadow -- declaration merging: this extends Playwright's Page
	interface Page extends SapPageMethods {}
	// oxlint-disable-next-line no-shadow -- declaration merging: this extends Playwright's Locator
	interface Locator extends SapLocatorMethods {}
}

// Same escaping as Playwright's escapeForAttributeSelector: `s` = exact, `i` = case-insensitive.
const attributeValue = (value: string, exact: boolean) =>
	`"${value.replace(/\\/g, '\\\\').replace(/["]/g, '\\"')}"${exact ? 's' : 'i'}`;

export function getByRoleUI5Selector(
	role: string,
	properties: ByRoleUI5Properties = {},
	options: ByRoleUI5Options = {}
): string {
	const attributes = Object.entries(properties).map(
		([key, value]) => `[${key}=${attributeValue(value, !!options.exact)}]`
	);
	return `${ENGINES.ui5role}=${role}${attributes.join('')}`;
}

export const locateSIDSelector = (sid: string) => `${ENGINES.sid}=${sid}`;

export function getByRoleSIDSelector(role: string, options: ByRoleSIDOptions): string {
	const prefix = Object.entries(sidPrefixMapping).find(([, name]) => name === role)?.[0];
	if (!prefix) throw new Error(`Invalid SID role name provided: ${role}`);
	if (options.name && options.pos) throw new Error('Both name and pos provided. Only one allowed');
	const wnd = `wnd[${options.wnd ?? 0}]`;
	const sub = options.sub || 'usr';
	const position = options.pos !== undefined ? `[${options.pos}]` : '';
	return `${ENGINES.sid}=${wnd}/${sub}/${prefix}${options.name ?? ''}${position}`;
}

/**
 * Adds the UI5 locators to Playwright's locators, once: all of them share one prototype, so the
 * locators that `filter`, `first` or another page return have the methods too.
 */
function withSapLocatorMethods(page: Page) {
	const prototype: unknown = Object.getPrototypeOf(page.locator(':root'));
	if (typeof prototype !== 'object' || prototype === null || 'getByRoleUI5' in prototype) return;
	const methods: SapLocatorMethods & ThisType<Locator> = {
		getByRoleUI5(role, properties, options) {
			return this.locator(getByRoleUI5Selector(role, properties, options));
		},
		locateUI5Control(selector) {
			return this.locator(ui5ControlSelector(selector));
		}
	};
	Object.assign(prototype, methods);
}

/**
 * Adds the SAP methods to one page object. The fixture below does this for every page of the
 * worker's browser; call it yourself only for a page from another browser (a second launch, a
 * persistent context, a remote connection).
 */
/**
 * What the running test lets SAPLogin do, set by the `sapLoginRules` fixture below. One test at a
 * time runs in a worker. Undefined outside a test of this plugin (a script of its own, the
 * recorder), which decides for itself.
 */
let currentTest:
	| { system: string | undefined; rules: LoginRules; language: string | undefined }
	| undefined;

/**
 * The logon language of each context `userPage` opened, which is that of its user, not of the
 * test's own page (`currentTest`). Also when it has none, so the test's language is not taken for
 * it. Per context, so popups and new tabs of such a page follow its user.
 */
const contextLanguages = new WeakMap<BrowserContext, string | undefined>();

/** `mode` of Playwright's `trace` option, which is that or an object holding it. */
const traceMode = (trace: unknown): unknown =>
	typeof trace === 'object' && trace !== null && 'mode' in trace ? trace.mode : trace;

function rulesFor(
	system: string | undefined,
	trace: unknown,
	allowPasswordInTrace: boolean
): LoginRules {
	const found = system ? signInSystems().find((s) => s.id === system) : undefined;
	const address = found ? process.env[found.env.url] : undefined;
	const rules: LoginRules = {
		...(address && URL.canParse(address) ? { origin: new URL(address).origin } : {}),
		...(found?.signIn.loginHosts ? { loginHosts: found.signIn.loginHosts } : {})
	};
	if (traceMode(trace) === 'off' || allowPasswordInTrace) return rules;
	const why = found
		? `this browser context has no saved session of "${found.id}" (its sign-in was skipped or left out with --no-deps, or the test opened a context of its own)`
		: 'this test starts without a saved session: its folder belongs to no system in systems.json';
	return {
		...rules,
		refuse: `SAPLogin: ${why}, and the test's trace would record the password, so none was typed. Tests that sign in belong in a folder of a system in systems.json, which signs in once without a trace. A test against a stand-in login page allows it with test.use({ allowPasswordInTrace: true }).`
	};
}

/**
 * An address on the running test's system gets that system's client (systems.json, `target`). One
 * without a host (`/sap/bc/ui2/flp`) too: it is read against the system's address, which is the
 * project's base address.
 */
function inClient<T extends string | undefined>(
	url: T,
	system: string | undefined,
	language?: string
): T | string {
	const found = system ? signInSystems().find((s) => s.id === system) : undefined;
	if (!url || !found) return url;
	const address = process.env[found.env.url];
	return withLanguage(withClient(url, found, address), language, address);
}

export function withSapMethods(page: Page): Page {
	withSapLocatorMethods(page);
	// The language of the page's user: one of `userPage`, or the test's own (`user`).
	const language = () => {
		const context = page.context();
		return contextLanguages.has(context) ? contextLanguages.get(context) : currentTest?.language;
	};
	const methods: SapPageMethods = {
		getByRoleUI5: (role, properties, options) =>
			page.locator(getByRoleUI5Selector(role, properties, options)),
		locateUI5Control: (selector) => page.locator(ui5ControlSelector(selector)),
		locateSID: (sid) => page.locator(locateSIDSelector(sid)),
		getByRoleSID: (role, options) => page.locator(getByRoleSIDSelector(role, options)),
		SAPLogin: (username, password, url) =>
			sapLogin(
				page,
				username,
				password,
				inClient(url, currentTest?.system, language()),
				currentTest?.rules
			),
		waitForUI5: (options) => waitForUI5(page, options),
		ui5BoundData,
		ui5ModelProperty,
		ui5HasPendingChanges,
		userFormats: () => {
			const system = currentTest?.system;
			const found = system ? signInSystems().find((s) => s.id === system) : undefined;
			const address = startUpAddress(process.env[found?.env.url ?? 'SAP_URL']);
			return readUserFormats(page, inClient(address, system, language()));
		}
	};
	// page.goto as well: a test that opens a path of its system would otherwise land in the
	// system's default client. Without a client in systems.json the address stays as it is.
	const goto = page.goto.bind(page);
	const inSystemClient: Pick<Page, 'goto'> = {
		goto: (url, options) => goto(inClient(url, currentTest?.system, language()), options)
	};
	return Object.assign(page, methods, inSystemClient);
}

/** The open browser contexts of this worker: those of the running test, one test at a time. */
const liveContexts = new Set<BrowserContext>();
const onContext = (context: BrowserContext) => {
	liveContexts.add(context);
	context.once('close', () => liveContexts.delete(context));
	context.on('page', withSapMethods);
};

/** Options of the projects in playwright.config.ts. */
export type SapOptions = {
	/**
	 * The id of the system in systems.json whose saved session the tests start with (session.ts),
	 * or none. Set per project; the sign-in project that saves it must be one of its dependencies.
	 */
	system: string | undefined;
	/**
	 * Lets page.SAPLogin type a password in a test that records a trace. Off by default: the trace
	 * holds the typed password. Only for tests against a stand-in login page with a made-up password.
	 */
	allowPasswordInTrace: boolean;
	/**
	 * The test user the page starts as, by role: `test.use({ user: { role: 'sales' } })`, or
	 * `{ role: 'sales', without: true }` for one that lacks it, or one user by its id:
	 * `{ id: 'sales-1' }`. A user of the system's "users" in systems.json (README, "Test users per
	 * role"). Without it: the system's own user.
	 */
	user: UserChoice | undefined;
};

/** Registers an undo step for data the test created. */
export type Cleanup = (label: string, undo: () => Promise<unknown>) => void;

export type SapFixtures = {
	/**
	 * A value of the test data catalog (test-data/catalog.ts) for the SAP system under test, from
	 * the file SAP_TEST_DATA names: `const { customer } = await testData('customer-blocked')`.
	 * Without a value there, an entry with `lookup` is found in the system the OData clients call
	 * (test-data/lookups.ts). Skips the test when neither has the data; fails it when the chosen
	 * file is missing or does not match the catalog, or when a lookup fails.
	 */
	testData: <K extends TestDataKey>(key: K) => Promise<TestDataValue<K>>;
	/**
	 * Undo steps for data the test created, in every test: they run after it, newest first, also
	 * when the test failed, timed out or the run was stopped. A failing undo step fails the test:
	 * data it leaves behind would break later runs. Register a step before the step that creates
	 * the data where the number is not known yet (a save in the UI), so a failure in between
	 * still cleans up.
	 */
	cleanup: Cleanup;
	/** The test user the page runs as (`user` option), or undefined for the system's own user. */
	sapUser: TestUser | undefined;
	/**
	 * Opens a page as another test user of the system, signed in with the session the sign-in
	 * setup saved: one with the role, or (`without: true`) one that lacks it. Never the user of
	 * `page` or of an earlier `userPage`, so a lock test gets a second user with the same role.
	 * Skips the test when no such user is set up; fails it when systems.json declares none or its
	 * sign-in failed.
	 */
	userPage: (choice: UserChoice) => Promise<{ page: Page; user: TestUser }>;
};

type CleanupStep = { label: string; undo: () => Promise<unknown> };

/** The attachment name of a page's screen: the test's page and those of `userPage` have one. */
const stateNames = new WeakMap<Page, string>();
const statesAttached = new WeakSet<TestInfo>();

/**
 * For a failed test: the WebGUI screen of each of its open pages (webgui.ts), once, before the
 * first undo step changes it. Every fixture that runs undo steps calls this first, as Playwright
 * ends them in an order that depends on how the test lists them.
 */
async function attachFailureStates(testInfo: TestInfo) {
	if (testInfo.status === testInfo.expectedStatus || statesAttached.has(testInfo)) return;
	statesAttached.add(testInfo);
	let other = 0;
	for (const context of liveContexts)
		for (const page of context.pages())
			await attachWebGUIState(
				page,
				testInfo,
				stateNames.get(page) ?? `webgui-state page ${++other}`
			);
}

/**
 * The test user for a choice (users.ts), not one in `taken`. Skips the test when none is set up,
 * fails it when systems.json declares none or the sign-in of each failed.
 */
function pickUser(
	system: string | undefined,
	choice: UserChoice,
	taken: string[],
	testInfo: TestInfo,
	offset = 0
): TestUser {
	if (!system)
		throw new Error(
			`A test user ${describeChoice(choice)} needs a test in a folder of a system in systems.json: only those start signed in.`
		);
	const chosen = chooseUser(signInSystem(system), choice, {
		exclude: taken,
		spread: testInfo.parallelIndex + offset
	});
	if ('skip' in chosen) testInfo.skip(true, chosen.skip);
	if ('fail' in chosen) throw new Error(chosen.fail);
	if (!('user' in chosen)) throw new Error('unreachable: the test was skipped');
	return testUser(chosen.user);
}

/**
 * Runs and removes the undo steps in their order, each as a step of the report. Every step runs,
 * also after one failed; then the failures fail the test.
 */
async function runCleanup(steps: CleanupStep[]) {
	const failures: unknown[] = [];
	for (let step = steps.shift(); step; step = steps.shift()) {
		const { label, undo } = step;
		try {
			await base.step(`cleanup: ${label}`, async () => {
				await undo();
			});
		} catch (error) {
			failures.push(error);
		}
	}
	if (failures.length > 0)
		throw new AggregateError(failures, `${failures.length} cleanup step(s) failed`);
}

export const test = base.extend<
	SapOptions & SapFixtures & { sapLoginRules: void; sapCleanupSteps: CleanupStep[] },
	{ sapSelectorEngines: void; sapNoPasswords: void }
>({
	system: [undefined, { option: true }],
	allowPasswordInTrace: [false, { option: true }],
	user: [undefined, { option: true }],
	sapLoginRules: [
		async ({ system, trace, allowPasswordInTrace, sapUser }, use) => {
			currentTest = {
				system,
				rules: rulesFor(system, trace, allowPasswordInTrace),
				language: sapUser?.language
			};
			await use();
			currentTest = undefined;
		},
		{ auto: true }
	],
	// A worker that runs tests has no use for a password or for the way to ask for one: only the
	// sign-in projects type it (sign-in-broker.ts).
	sapNoPasswords: [
		// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
		async ({}, use, workerInfo) => {
			const systems = signInSystems();
			if (!systems.some((s) => signInProject(s) === workerInfo.project.name))
				forgetBroker(signInAccounts(systems));
			await use();
		},
		{ scope: 'worker', auto: true }
	],
	// Read on first use, so a test that asks for no test data does not depend on the file.
	// The file is the one of the system the test starts signed in to, when that names one.
	testData: async ({ system }, use, testInfo) => {
		const testData = async <K extends TestDataKey>(key: K): Promise<TestDataValue<K>> => {
			const ofSystem = signInSystems().find((s) => s.id === system);
			const setting = testDataSetting(ofSystem);
			const { data, source } = setting === null ? {} : currentTestData(setting);
			// A system with values of its own (its file, or its targets') is not searched in the
			// system of SAP_API_URL, which may be another one.
			const own = ofSystem !== undefined && (ofSystem.testData !== undefined || setting === null);
			const chosen = await chooseTestData(
				key,
				lookup(data, source, key, system),
				own ? noLookUpForOwnFile(ofSystem.id) : undefined
			);
			// A value from the file may no longer hold in the system (test-data/checks.ts): the test
			// is skipped as "system not ready" then. Only where a lookup would search, for the same
			// reason: the system of SAP_API_URL. Loaded only here, as the lookups are. A check that
			// cannot run (a service the test does not need is not active, or not allowed for the API
			// user) stops no test: the value goes out unchecked, with a note why.
			if ('value' in chosen && chosen.from === 'file' && !own) {
				const { testDataProblem, uncheckedNote } = await import('./preflight');
				const problem = await testDataProblem(key, chosen.value, source).catch((error: unknown) => {
					testInfo.annotations.push({ type: 'test-data', description: uncheckedNote(key, error) });
					return undefined;
				});
				if (problem) {
					const skip = notReadyReason(key, problem);
					testInfo.skip(true, skip);
					throw new Error(skip);
				}
			}
			if ('value' in chosen) {
				// Which data it is shows in the test's steps; the note only says where it came from.
				if (chosen.from === 'lookup')
					testInfo.annotations.push({
						type: 'test-data',
						description: `${key}: looked up in SAP (test-data/lookups.ts)`
					});
				return chosen.value;
			}
			const { skip } = chosen;
			testInfo.skip(true, skip);
			// testInfo.skip throws; this line only tells TypeScript so.
			throw new Error(skip);
		};
		await use(testData);
	},
	// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
	sapCleanupSteps: async ({}, use) => {
		await use([]);
	},
	cleanup: async ({ sapCleanupSteps }, use, testInfo) => {
		// Newest first, so an order is deleted before the product it uses.
		await use((label, undo) => {
			sapCleanupSteps.unshift({ label, undo });
		});
		await attachFailureStates(testInfo);
		await runCleanup(sapCleanupSteps);
	},
	sapUser: async ({ system, user }, use, testInfo) => {
		await use(user ? pickUser(system, user, [], testInfo) : undefined);
	},
	// Read when the test starts, after the setup project has saved the session: the system's own,
	// or that of the test user the test asked for. Without the file (the setup was left out, e.g.
	// with --no-deps), the test starts signed out.
	storageState: async ({ system, storageState, sapUser }, use) => {
		const key = system && sapUser ? userSessionKey(system, sapUser.id) : system;
		const file = key ? sessionFile(key) : undefined;
		await use(file && existsSync(file) ? file : storageState);
	},
	// Each page in a browser context of its own, with the options the test's page has that matter
	// here. The undo steps run before these contexts close, as in `page`, so a step can use them.
	userPage: async (
		{ browser, system, sapUser, sapCleanupSteps, baseURL, ignoreHTTPSErrors, proxy, viewport },
		use,
		testInfo
	) => {
		const contexts: { context: BrowserContext; user: string }[] = [];
		const taken = sapUser ? [sapUser.id] : [];
		await use(async (choice) => {
			const user = pickUser(system, choice, taken, testInfo, contexts.length);
			taken.push(user.id);
			const context = await browser.newContext({
				baseURL,
				ignoreHTTPSErrors,
				proxy,
				viewport,
				storageState: sessionFile(userSessionKey(system!, user.id))
			});
			contexts.push({ context, user: user.id });
			contextLanguages.set(context, user.language);
			if (agentLimited(testInfo.project.testDir)) await limitHosts(context);
			const page = await context.newPage();
			stateNames.set(page, `webgui-state ${user.id}`);
			return { page, user };
		});
		try {
			await attachFailureStates(testInfo);
			await runCleanup(sapCleanupSteps);
		} finally {
			for (const { context } of contexts) await context.close();
		}
	},
	// A test agent's session that limits its hosts (SAP_AGENT_HOSTS, agent-hosts.ts): every test
	// of it goes through the session's proxy and reaches no other host, not only the agents' seeds.
	// The sign-in projects are left out: they may need an identity provider's host, and run only
	// the sign-in of setup/.
	proxy: async ({ proxy }, use, testInfo) => {
		await use(agentLimited(testInfo.project.testDir) ? (agentProxy() ?? proxy) : proxy);
	},
	context: async ({ context }, use, testInfo) => {
		if (agentLimited(testInfo.project.testDir)) await limitHosts(context);
		await use(context);
	},
	// Once per worker. Not a content script: the UI5 engines read window.sap, which only the page's
	// own JavaScript world has.
	sapSelectorEngines: [
		// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
		async ({}, use) => {
			for (const name of ENGINE_NAMES)
				await selectors.register(name, { content: engineSource(name) });
			await selectors.register(UI5_CONTROL_ENGINE, ui5ControlEngine);
			await selectors.register(UI5_CHART_POINT_ENGINE, ui5ChartPointEngine);
			await use();
		},
		{ scope: 'worker', auto: true }
	],
	// A failed test that ends on a WebGUI screen gets the status bar and open popups attached
	// (webgui.ts), before any undo step. Only tests that use a page pay for it, and only when they
	// fail. The undo steps run here, while the page is still open, so a step can undo in the UI
	// (VF11) however the test lists its fixtures: Playwright closes the page before `cleanup` ends
	// when the test asks for `cleanup` first.
	page: async ({ page, sapCleanupSteps }, use, testInfo) => {
		stateNames.set(page, 'webgui-state');
		await use(page);
		await attachFailureStates(testInfo);
		await runCleanup(sapCleanupSteps);
	},
	// Every page of every context of this worker's browser gets the methods: the test's own page,
	// popups, new tabs, and the pages of contexts a test opens itself (browser.newContext()).
	browser: [
		async ({ browser }, use) => {
			browser.on('context', onContext);
			await use(browser);
			browser.off('context', onContext);
		},
		{ scope: 'worker' }
	]
});

export { expect, fillSecret };
export { sapLoginPage } from './login';
export { clearSession, removeSession, saveSession, signingIn } from './session';
export { signIn, signOut } from './sign-in';
export {
	signInSystem,
	signInSystems,
	signInTag,
	signOutTag,
	testFiles,
	type SignInMethod,
	type SignInSystem
} from './systems';
export type { Locator, Page } from '@playwright/test';
export type { TestDataKey, TestDataValue } from './test-data';
export { testDataInFile } from './test-data';
export type { TestUser, UserChoice } from './users';
export type { WaitForUI5Options } from './ui5';
export type { DateFormat, DecimalNotation, DecimalValue, UserFormats } from './user-formats';
export { currencyDecimals, userFormats } from './user-formats';
export type { UI5ChartPoint, UI5ControlSelector } from './ui5control';
export { ui5ChartPointSelector, ui5ControlSelector } from './ui5control';
