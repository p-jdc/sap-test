import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// The test project's own rules for systems.json, so the app and a run cannot disagree on whether
// the file is valid. The module has no imports and is bundled into the app's server.
import {
	FIXED_SETTINGS,
	parseSystems,
	systemOfFile,
	type SignInSystem
} from '../../../sap-tests/sap-plugin/systems-schema.js';
import { TESTS_ROOT } from './paths.js';
import type { RecordTarget, SettingName, SignInSystemInfo } from '#lib/shared/types.js';

/**
 * The systems the tests sign in to, from sap-tests/systems.json. The test project makes its
 * projects from the file (sap-plugin/systems.ts); the app needs each system's texts and the names
 * of its settings.
 */
const SYSTEMS_FILE = resolve(TESTS_ROOT, 'systems.json');

/** The system the OData tests call: it has credentials, but no sign-in. */
export const API_SYSTEM = {
	url: 'SAP_API_URL',
	user: 'SAP_API_USERNAME',
	password: 'SAP_API_PASSWORD'
} as const;

/** The SAP systems the IDoc receiver sends IDocs into: credentials, but no sign-in, and only for the receiver. */
export const IDOC_SYSTEMS = [
	{ url: 'IDOC_S4_URL', user: 'IDOC_S4_USER', password: 'IDOC_S4_PASSWORD' },
	{ url: 'IDOC_EWM_URL', user: 'IDOC_EWM_USER', password: 'IDOC_EWM_PASSWORD' }
] as const;

/** The Octane server test cases are imported from: an API access key (client ID and secret), no sign-in. */
export const OCTANE_SYSTEM = {
	url: 'OCTANE_URL',
	user: 'OCTANE_CLIENT_ID',
	password: 'OCTANE_CLIENT_SECRET'
} as const;

/** The Git repository UFT tests are read from: a user and access token, no sign-in. */
export const UFT_GIT_SYSTEM = {
	url: 'UFT_GIT_URL',
	user: 'UFT_GIT_USER',
	password: 'UFT_GIT_TOKEN'
} as const;

/** The Signavio workspace process models are read from: a technical user and its password, no sign-in. */
export const SIGNAVIO_SYSTEM = {
	url: 'SIGNAVIO_URL',
	user: 'SIGNAVIO_USER',
	password: 'SIGNAVIO_PASSWORD'
} as const;

/**
 * Where a recording for the system can be saved, and with which recorder: each of its folders
 * except those starting with `_` (reference and agent tests). An SAP system records with the UI5
 * recorder, in a folder named `webgui` with the Playwright-SAP recorder signed in to SAP; any other
 * system with stock Playwright's codegen, which starts from the session of the last test run or
 * else lets the person sign in. A UI5 recording without
 * sign-in goes to a folder the system excludes inside the target (fiori/demokit).
 */
function recordTargets(system: SignInSystem): RecordTarget[] {
	return system.tests
		.filter((folder) => !hidden(folder))
		.map((folder): RecordTarget => {
			if (system.signIn.method !== 'sapLogin') return { folder, recorder: 'web' };
			if (folder.split('/').at(-1) === 'webgui') return { folder, recorder: 'webgui' };
			const target: RecordTarget = { folder, recorder: 'ui5' };
			const noLoginFolder = system.exclude?.find((e) => e.startsWith(`${folder}/`));
			if (noLoginFolder) target.noLoginFolder = noLoginFolder;
			return target;
		});
}

/** Reference and agent tests (`_reference`, `x/_agents`): nothing is recorded into them. */
const hidden = (folder: string) => folder.split('/').some((part) => part.startsWith('_'));

function parsed(file: string): { systems: SignInSystem[]; error?: string } {
	if (!existsSync(file)) return { systems: [] };
	try {
		return { systems: parseSystems(readFileSync(file, 'utf8'), file) };
	} catch (e) {
		return { systems: [], error: e instanceof Error ? e.message : String(e) };
	}
}

/**
 * Reads systems.json. `error` says what is wrong with the file, in words that name it; the
 * systems are then none, so that the pages still open and can show the error. A missing file is
 * no error for the app: a test project without sign-ins.
 */
export function readSystems(file: string = SYSTEMS_FILE): {
	systems: SignInSystemInfo[];
	error?: string;
} {
	const { systems, error } = parsed(file);
	const infos = systems.map((s) => {
		const { id, title, description, optional, signIn, env, users = [] } = s;
		const system: SignInSystemInfo = {
			id,
			title,
			method: signIn.method,
			env,
			users,
			record: recordTargets(s)
		};
		if (description) system.description = description;
		if (optional) system.optional = true;
		return system;
	});
	return error ? { systems: infos, error } : { systems: infos };
}

/**
 * The values file of the test data catalog a system names as its own (`testData`), as
 * SAP_TEST_DATA would name one; undefined for a system without one, or no system.
 */
export const testDataOfSystem = (
	id: string | undefined,
	file: string = SYSTEMS_FILE
): string | undefined =>
	id === undefined ? undefined : parsed(file).systems.find((s) => s.id === id)?.testData;

/**
 * For each spec file (relative to tests/), the system its tests start signed in to.
 */
export function systemsOfFiles(
	files: string[],
	file: string = SYSTEMS_FILE
): Map<string, { id: string; title: string } | undefined> {
	const { systems } = parsed(file);
	return new Map(
		files.map((f) => {
			const system = systemOfFile(f, systems);
			return [f, system && { id: system.id, title: system.title }];
		})
	);
}

/** The test every system's project runs signed in (playwright.config.ts, SIGNED_IN_SEED). */
const SIGNED_IN_SEED = '_agents/seed-signed-in.spec.ts';

/**
 * The systems a run of these entries may sign in to, by id: a run signs in each of them, and each
 * of their test users, once (setup/sign-in.setup.ts), so two runs that share one would replace each
 * other's saved sessions. An entry is a file, `file:line` or a folder, relative to tests/. Playwright
 * takes it as a pattern of the path, so it stands for every file whose path begins with it: counted
 * wide, never short. Without entries the run runs every test, and with it every system.
 */
export function systemsOfRun(entries: readonly string[], file: string = SYSTEMS_FILE): string[] {
	const { systems } = parsed(file);
	const paths = entries.map((entry) => entry.split(':')[0]?.replace(/^\.\//, '') ?? '');
	return systems
		.filter((system) => paths.length === 0 || paths.some((path) => touches(system, path)))
		.map((system) => system.id);
}

/** Whether a run of the entry `path` (systemsOfRun) may sign in to the system. */
function touches(system: SignInSystem, path: string): boolean {
	if (SIGNED_IN_SEED.startsWith(path) || path.startsWith(SIGNED_IN_SEED)) return true;
	if ((system.exclude ?? []).some((folder) => path === folder || path.startsWith(`${folder}/`)))
		return false;
	return system.tests.some((folder) => path.startsWith(folder) || folder.startsWith(path));
}

/** A system's title for a person, by its id; the id itself when systems.json no longer has it. */
export const systemTitle = (id: string, file: string = SYSTEMS_FILE): string =>
	parsed(file).systems.find((s) => s.id === id)?.title ?? id;

/**
 * The system a new test file would start signed in to (its id), for a file relative to tests/;
 * undefined when it would start without a sign-in.
 */
export const systemOfTest = (test: string, file: string = SYSTEMS_FILE): string | undefined =>
	systemOfFile(test, parsed(file).systems)?.id;

/**
 * Where a test that starts signed in to `system` goes: that system's folders. Without one: the
 * folders the systems leave out of their sign-in. Never a folder for references or agents.
 */
export function testFolders(system?: string, file: string = SYSTEMS_FILE): string[] {
	const { systems } = parsed(file);
	const folders = system
		? (systems.find((s) => s.id === system)?.tests ?? [])
		: systems.flatMap((s) => s.exclude ?? []);
	return folders.filter((folder) => !hidden(folder));
}

/** The systems of systems.json; none when the file is missing or broken (see systemsProblem). */
export function signInSystems(file: string = SYSTEMS_FILE): SignInSystemInfo[] {
	return readSystems(file).systems;
}

/** What is wrong with systems.json, or undefined. No run or recording starts while it is broken. */
export function systemsProblem(file: string = SYSTEMS_FILE): string | undefined {
	return readSystems(file).error;
}

/** The password settings of the systems and of their test users. */
export const signInPasswords = (systems: readonly SignInSystemInfo[]): SettingName[] => [
	...systems.map((s) => s.env.password),
	...systems.flatMap((s) => s.users.map((u) => u.env.password))
];

/** The user and password settings of a system's test users (systems.json, "users"). */
export const userSettings = (system: Pick<SignInSystemInfo, 'users'>): SettingName[] =>
	system.users.flatMap((u) => [u.env.user, u.env.password]);

/**
 * Every setting the app knows: each system's address, user and password and those of its test
 * users, then the fixed ones.
 */
export function settingNames(systems = signInSystems()): SettingName[] {
	return [
		...systems.flatMap((s) => [s.env.url, s.env.user, s.env.password, ...userSettings(s)]),
		...FIXED_SETTINGS
	];
}

/** The settings that hold passwords: stored exactly as typed and masked in everything a run records. */
export function secretSettings(systems = signInSystems()): SettingName[] {
	return [
		...signInPasswords(systems),
		API_SYSTEM.password,
		...IDOC_SYSTEMS.map((s) => s.password),
		OCTANE_SYSTEM.password,
		UFT_GIT_SYSTEM.password,
		SIGNAVIO_SYSTEM.password
	];
}
