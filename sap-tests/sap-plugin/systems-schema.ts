// The rules for sap-tests/systems.json, in one place: the test project builds its projects from
// what this accepts (systems.ts), and the test app checks the file with the same rules
// (app/src/lib/server/systems.ts imports this file). No imports and nothing that depends on where
// the file is: it is bundled into the app's server.

/**
 * How a system is signed in to:
 * - `sapLogin`: page.SAPLogin, the NetWeaver or Fiori launchpad login of an SAP system.
 * - `ias`: the login page of SAP Cloud Identity Services, which SuccessFactors, IBP and other SAP
 *   cloud applications send you to.
 * - `form`: a login page of the application itself, found by the labels of its user and password
 *   fields and the name of its button.
 * `ias` and `form` also handle a page that asks for the user first and for the password on a
 * second page.
 */
export type SignInMethod = (
	| { method: 'sapLogin' }
	| { method: 'ias' }
	| { method: 'form'; user: string; password: string; submit: string }
) & {
	/**
	 * Hosts besides the system's own where its login page may be (an identity service). With
	 * `sapLogin` the password is typed only on the system's own host or one of these; with `ias`
	 * and `form` the list is checked when it is given.
	 */
	loginHosts?: string[];
};

/** What kind of system the tests may run on. A productive system is none of them. */
export const TARGET_ROLES = ['test', 'development', 'sandbox', 'demo', 'training'] as const;
export type TargetRole = (typeof TARGET_ROLES)[number];

/**
 * The system the tests are allowed to run on. The sign-in checks the address in the system's URL
 * setting against it before it types a password, and the OData tests check SAP_API_URL.
 */
export type Target = {
	/** Host names or IP addresses the URL setting may point at. */
	hosts: string[];
	/** The client (three digits). The sign-in adds it to the address as sap-client. */
	client?: string;
	role: TargetRole;
};

export type SignInSystem = {
	/** Project name and session file name: lower case letters, digits and dashes. */
	id: string;
	/** Shown in the test app (Settings, Home) and in the sign-in's title. */
	title: string;
	description?: string;
	/** Not needed for the SAP tests to run; the app does not ask for it to get started. */
	optional?: boolean;
	signIn: SignInMethod;
	/** The environment variables (sap-tests/.env or the app's Settings) with the address and the user. */
	env: { url: string; user: string; password: string };
	/** Folders under tests/ whose tests start signed in to this system. */
	tests: string[];
	/** Folders inside those that do not (for example fiori/demokit, SAP's public demo apps). */
	exclude?: string[];
	/** The hosts and client the tests may run on. Without it nothing checks where they run. */
	target?: Target;
	/**
	 * The file with this system's values of the test data catalog, as SAP_TEST_DATA names one: a
	 * name ("qas-100" for test-data/qas-100.json) or an absolute path to a .json file. Tests that
	 * start signed in to the system read it; without it they read the file SAP_TEST_DATA names.
	 */
	testData?: string;
	/**
	 * The systems of one landscape the same tests can run on (development, quality assurance,
	 * pre-production), instead of `target` and `testData`. A run chooses one of them by its id
	 * (SAP_TEST_TARGET, sap-plugin/landscape.ts) for every system that has a target of that id. The
	 * first uses the system's settings as named in `env` and `users`; each other one the same names
	 * with `_<ID>` added (targetSetting).
	 */
	targets?: SystemTarget[];
	/**
	 * Further test users of the system, besides the one in `env`, each with the test roles it has.
	 * A test picks one by role (sap-plugin/users.ts); the sign-in signs in each that is set up.
	 */
	users?: SystemUser[];
};

/** One system of a landscape that a system's tests can run on (SignInSystem, `targets`). */
export type SystemTarget = {
	/** Lower case letters, digits and dashes, like "qa": the same id in every system of a landscape. */
	id: string;
	/** Shown in the test app where a run's target is chosen. */
	title: string;
	/** The hosts and client of this system: the sign-in refuses an address elsewhere. */
	target: Target;
	/** The values file of the test data catalog for this system, as the system's `testData`. */
	testData?: string;
	/**
	 * A system where a run needs care (pre-production): the test app asks to confirm a run there,
	 * and with sign-in on only an admin may start one.
	 */
	protected?: boolean;
};

/**
 * A test user of a system, chosen by its roles. Only the names of its settings are in the file:
 * the user names and passwords are settings like the system's own.
 */
export type SystemUser = {
	/** Unique in its system: lower case letters, digits and dashes, like "sales-1". */
	id: string;
	/**
	 * The test roles the user has, as keys of this project ("sales"), not the SAP role names. Empty
	 * for a user with none of them, for tests that need a user without a role.
	 */
	roles: string[];
	/** The settings with its user name and password. */
	env: { user: string; password: string };
	/**
	 * The language it signs in with, as SAP's two-letter ISO key ("DE", "EN"). Without it the user
	 * signs in in its default language. A test gets such a user only when it asks for the language.
	 */
	language?: string;
};

/** A logon language: SAP's two-letter ISO key (T002C), upper case. */
const LANGUAGE = /^[A-Z]{2}$/;

const ID = /^[a-z][a-z0-9-]*$/;
// A system's settings are named by what they hold: <NAME>_URL, <NAME>_USER or _USERNAME,
// <NAME>_PASS or _PASSWORD. A name of any other shape could be a variable of the run's own
// environment, whose value the sign-in would then type into the system's login page.
const VAR = {
	url: /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_URL$/,
	user: /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_USER(?:NAME)?$/,
	password: /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_PASS(?:WORD)?$/
} as const;
const VAR_HINT = {
	url: 'a name that ends with _URL, like SAP_URL',
	user: 'a name that ends with _USER or _USERNAME, like SAP_USERNAME',
	password: 'a name that ends with _PASS or _PASSWORD, like SAP_PASSWORD'
} as const;
const CLIENT = /^\d{3}$/;
/** A values file of the test data catalog: a name, or an absolute path to a .json file. */
const TEST_DATA = /^(?:[a-z0-9][a-z0-9-]*|(?:\/|[A-Za-z]:[\\/]).*\.json)$/;
/** The file with made-up values (test-data/example.json), by name or at the end of a path. */
const EXAMPLE_DATA = /(?:^|[\\/])example(?:\.json)?$/i;
const FOLDER = /^[\w-]+(\/[\w-]+)*$/;

type Fail = (message: string) => never;

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- this is where the file is parsed: every value read from it is checked by its user below
const record = (value: unknown): Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value))
		: {};
const isFolderList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((f) => isText(f) && FOLDER.test(f));

function folders(value: unknown, where: string, fail: Fail): string[] {
	if (value === undefined) return [];
	if (!isFolderList(value))
		fail(`${where} must be a list of folders under tests/, like "fiori" or "fiori/demokit"`);
	return value;
}

/** A typo in a key ("exlude") would otherwise change what runs without a word. */
function knownKeys(value: unknown, keys: readonly string[], where: string, fail: Fail) {
	for (const key of Object.keys(record(value)))
		if (!keys.includes(key)) fail(`${where}: unknown key "${key}" (known: ${keys.join(', ')})`);
}

/** A host name or IP address alone, lower case: no scheme, port, path or user. */
function asHost(value: unknown): string | undefined {
	if (!isText(value)) return undefined;
	const host = value.trim().toLowerCase();
	const url = URL.canParse(`https://${host}/`) ? new URL(`https://${host}/`) : undefined;
	return url?.hostname === host && !url.port && !url.username ? host : undefined;
}

function hosts(value: unknown, where: string, fail: Fail): string[] {
	const list = Array.isArray(value) ? value.map(asHost) : [];
	const found = list.filter((host): host is string => host !== undefined);
	if (found.length === 0 || found.length !== list.length)
		fail(
			`${where} must be a list of host names or IP addresses, without https://, port or path, like ["s4-test.example.com"]`
		);
	return found;
}

function target(value: unknown, where: string, fail: Fail): Target {
	knownKeys(value, ['hosts', 'client', 'role'], where, fail);
	const t = record(value);
	const role = TARGET_ROLES.find((r) => r === t.role);
	if (!role)
		fail(
			`${where}.role must be one of ${TARGET_ROLES.join(', ')}: the tests create and change data and never run on a productive system`
		);
	if (t.client !== undefined && !(isText(t.client) && CLIENT.test(t.client)))
		fail(`${where}.client must be the three digits of the client, like "100"`);
	return {
		hosts: hosts(t.hosts, `${where}.hosts`, fail),
		...(isText(t.client) ? { client: t.client } : {}),
		role
	};
}

/** The name of a system's or user's setting, checked for its kind (`key`). */
function settingName(value: unknown, key: keyof typeof VAR, where: string, fail: Fail): string {
	if (!isText(value)) return fail(`${where}.${key} is missing`);
	// Before the shape: a name like NODE_OPTIONS gets the reason that matters.
	if (RESERVED.test(value))
		fail(`${where}.${key}: "${value}" is a variable other programs read, not a setting`);
	if (!VAR[key].test(value)) fail(`${where}.${key} must be ${VAR_HINT[key]}`);
	return value;
}

function users(value: unknown, where: string, fail: Fail): SystemUser[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) return fail(`${where} must be a list of users`);
	const list = value.map((raw, i): SystemUser => {
		const at = `${where}[${i}]`;
		knownKeys(raw, ['id', 'roles', 'env', 'language'], at, fail);
		const u = record(raw);
		if (!isText(u.id) || !ID.test(u.id))
			fail(`${at}.id must be lower case letters, digits and dashes, like "sales-1"`);
		const { roles } = u;
		if (!Array.isArray(roles) || !roles.every((r) => isText(r) && ID.test(r)))
			fail(
				`${at}.roles must be a list of role keys (lower case letters, digits and dashes, like "sales"), or [] for a user with none`
			);
		knownKeys(u.env, ['user', 'password'], `${at}.env`, fail);
		const env = record(u.env);
		const { language } = u;
		if (language !== undefined && !(isText(language) && LANGUAGE.test(language)))
			fail(`${at}.language must be a two-letter language key in upper case, like "DE"`);
		return {
			id: u.id,
			roles: roles.map(String),
			env: {
				user: settingName(env.user, 'user', `${at}.env`, fail),
				password: settingName(env.password, 'password', `${at}.env`, fail)
			},
			...(isText(language) ? { language } : {})
		};
	});
	list.forEach((a, i) => {
		if (list.slice(i + 1).some((b) => b.id === a.id))
			fail(`${where}: the id "${a.id}" is used twice`);
	});
	return list;
}

function testDataFile(value: unknown, where: string, fail: Fail): string | undefined {
	if (value === undefined) return undefined;
	// "example" holds made-up values (test-data/example.json): never those of a system. A path
	// is judged by its file name, because this file cannot know where the repository is.
	if (!(isText(value) && TEST_DATA.test(value) && !EXAMPLE_DATA.test(value)))
		fail(
			`${where} must be the name of the system's values file (lower case letters, digits and dashes, like "qas-100" for test-data/qas-100.json; not "example") or an absolute path to a .json file that is not called example.json`
		);
	return value;
}

function targets(value: unknown, where: string, fail: Fail): SystemTarget[] {
	if (value === undefined) return [];
	if (!Array.isArray(value) || value.length === 0)
		return fail(`${where} must be a list of at least one target`);
	const list = value.map((raw, i): SystemTarget => {
		const at = `${where}[${i}]`;
		knownKeys(raw, ['id', 'title', 'target', 'testData', 'protected'], at, fail);
		const t = record(raw);
		if (!isText(t.id) || !ID.test(t.id))
			fail(`${at}.id must be lower case letters, digits and dashes, like "qa"`);
		if (!isText(t.title) || /[\r\n]/.test(t.title))
			fail(`${at}.title is missing or has a line break`);
		if (t.target === undefined)
			fail(`${at}.target is missing: the hosts and client the tests may run on`);
		if (t.protected !== undefined && typeof t.protected !== 'boolean')
			fail(`${at}.protected must be true or false`);
		const testData = testDataFile(t.testData, `${at}.testData`, fail);
		return {
			id: t.id,
			title: t.title,
			target: target(t.target, `${at}.target`, fail),
			...(testData === undefined ? {} : { testData }),
			...(t.protected === true ? { protected: true } : {})
		};
	});
	list.forEach((a, i) => {
		if (list.slice(i + 1).some((b) => b.id === a.id))
			fail(`${where}: the id "${a.id}" is used twice`);
	});
	// A run without a chosen target, the recorder and the AI assistants go to the first one,
	// without the confirmation and the admin a protected target needs.
	if (list[0]?.protected)
		fail(
			`${where}[0]: the first target cannot be protected: runs that choose no target, recordings and the AI assistants go there. Put a target that is not protected first.`
		);
	return list;
}

/**
 * The name of a target's setting: the system's own name for its first target, and for each other
 * one the name with the target's id added in upper case, "_" for "-" (SAP_URL_QA,
 * SAP_SALES_1_PASSWORD_PRE_PROD).
 */
export function targetSetting(
	system: Pick<SignInSystem, 'targets'>,
	targetId: string,
	name: string
): string {
	const first = system.targets?.[0]?.id;
	return first === undefined || first === targetId
		? name
		: `${name}_${targetId.toUpperCase().replaceAll('-', '_')}`;
}

/** The names of a system's own settings, as `env` and `users` name them. */
export const systemSettings = (system: Pick<SignInSystem, 'env' | 'users'>): string[] => [
	system.env.url,
	system.env.user,
	system.env.password,
	...(system.users ?? []).flatMap((u) => [u.env.user, u.env.password])
];

/**
 * The system as it is on one of its targets: the settings named for that target (targetSetting),
 * and its hosts, client and values file. A system without targets is returned as it is; undefined
 * when it has targets but none of this id.
 */
export function systemOnTarget(system: SignInSystem, targetId: string): SignInSystem | undefined {
	if (!system.targets) return system;
	const chosen = system.targets.find((t) => t.id === targetId);
	if (!chosen) return undefined;
	const named = (name: string) => targetSetting(system, chosen.id, name);
	const { testData: _testData, target: _target, ...rest } = system;
	return {
		...rest,
		env: {
			url: named(system.env.url),
			user: named(system.env.user),
			password: named(system.env.password)
		},
		...(system.users
			? {
					users: system.users.map((u) => ({
						...u,
						env: { user: named(u.env.user), password: named(u.env.password) }
					}))
				}
			: {}),
		target: chosen.target,
		...(chosen.testData === undefined ? {} : { testData: chosen.testData })
	};
}

/** A system's settings on each of its targets: its own names, then each further target's. */
export const allSettings = (system: SignInSystem): string[] =>
	(system.targets ?? [undefined]).flatMap((t) =>
		systemSettings(t ? (systemOnTarget(system, t.id) ?? system) : system)
	);

/** A landscape: the targets of one id across the systems. */
export type Landscape = { id: string; title: string; protected: boolean; systems: string[] };

/**
 * The landscapes the systems name, in the order they first appear. The title is that of the first
 * target of the id; a landscape is protected when any of its targets is.
 */
export function landscapes(systems: readonly Pick<SignInSystem, 'id' | 'targets'>[]): Landscape[] {
	const found = new Map<string, Landscape>();
	for (const system of systems)
		for (const t of system.targets ?? []) {
			const known = found.get(t.id);
			if (known) {
				known.systems.push(system.id);
				known.protected ||= t.protected === true;
			} else
				found.set(t.id, {
					id: t.id,
					title: t.title,
					protected: t.protected === true,
					systems: [system.id]
				});
		}
	return [...found.values()];
}

function method(value: unknown, where: string, fail: Fail): SignInMethod {
	const m = record(value);
	const loginHosts =
		m.loginHosts === undefined
			? {}
			: { loginHosts: hosts(m.loginHosts, `${where}.loginHosts`, fail) };
	if (m.method === 'sapLogin' || m.method === 'ias') {
		knownKeys(value, ['method', 'loginHosts'], where, fail);
		return { method: m.method, ...loginHosts };
	}
	if (m.method === 'form') {
		knownKeys(value, ['method', 'user', 'password', 'submit', 'loginHosts'], where, fail);
		const { user, password, submit } = m;
		if (!isText(user) || !isText(password) || !isText(submit))
			fail(
				`${where}: method "form" needs "user", "password" and "submit" (field labels and button name)`
			);
		return { method: 'form', user, password, submit, ...loginHosts };
	}
	return fail(`${where}.method must be "sapLogin", "ias" or "form"`);
}

const inside = (folder: string, root: string) => folder === root || folder.startsWith(`${root}/`);

/**
 * The system whose sign-in a test file starts with, the same rule as sap-plugin/systems.ts
 * (testFiles): inside one of its folders and not inside one it excludes. `file` is relative to
 * tests/, with `/`.
 */
export function systemOfFile<T extends Pick<SignInSystem, 'tests' | 'exclude'>>(
	file: string,
	systems: readonly T[]
): T | undefined {
	return systems.find(
		(s) =>
			s.tests.some((t) => file.startsWith(`${t}/`)) &&
			!(s.exclude ?? []).some((e) => file.startsWith(`${e}/`))
	);
}

/**
 * The login hosts of the system whose user and password settings have these names, which is how
 * the recorder is told its system (record.mjs, `--env`). Undefined when it names none.
 */
export function loginHostsFor(
	systems: readonly Pick<SignInSystem, 'env' | 'signIn'>[],
	names: { user: string; password: string }
): string[] | undefined {
	return systems.find((s) => s.env.user === names.user && s.env.password === names.password)?.signIn
		.loginHosts;
}

/**
 * The settings of the test project that belong to no system. A system must not use their names.
 */
export const FIXED_SETTINGS = [
	'SAP_API_URL',
	'SAP_API_USERNAME',
	'SAP_API_PASSWORD',
	'SAP_CLIENT',
	'CHROMIUM_PATH',
	// self-signed.ts
	'SAP_SELF_SIGNED_HOST',
	// The SAP systems the IDoc receiver sends IDocs into (idoc/server.mts). The receiver gets them, test runs
	// don't: they send through the receiver.
	'IDOC_S4_URL',
	'IDOC_S4_CLIENT',
	'IDOC_S4_USER',
	'IDOC_S4_PASSWORD',
	'IDOC_EWM_URL',
	'IDOC_EWM_CLIENT',
	'IDOC_EWM_USER',
	'IDOC_EWM_PASSWORD',
	// Where the app imports test cases from: OpenText Octane (src/lib/shared/octane.ts). Only the app
	// reads them; test runs and recordings never get them.
	'OCTANE_URL',
	'OCTANE_SHARED_SPACE',
	'OCTANE_WORKSPACE',
	'OCTANE_CLIENT_ID',
	'OCTANE_CLIENT_SECRET',
	// Where the app reads UFT tests from to translate them: a Git repository (src/lib/shared/uft.ts).
	// Only the app reads them; test runs and recordings never get them.
	'UFT_GIT_URL',
	'UFT_GIT_BRANCH',
	'UFT_GIT_USER',
	'UFT_GIT_TOKEN',
	// Where the app proposes saved tests as pull requests: a GitHub repository
	// (src/lib/shared/changes.ts). Only the app reads them; test runs and recordings never get them.
	'TESTS_GIT_URL',
	'TESTS_GIT_BASE',
	'TESTS_GIT_USER',
	'TESTS_GIT_TOKEN',
	// Where the app reads process models from: SAP Signavio (src/lib/shared/signavio.ts). Only the
	// app reads them; test runs and recordings never get them.
	'SIGNAVIO_URL',
	'SIGNAVIO_TENANT',
	'SIGNAVIO_USER',
	'SIGNAVIO_PASSWORD'
] as const;

// A value saved for a setting becomes an environment variable of every run. Names that the
// shell, Node, Bun, Playwright or the app read themselves are not settings.
// The loader's, the proxy's, Git's and the certificate store's variables change what every program
// of a run loads, where its requests go and whom it trusts.
const RESERVED =
	/^(?:PATH|HOME|USER|SHELL|CI|DEBUG|TMPDIR|(?:HTTPS?|ALL|NO|FTP)_PROXY|SSL_CERT_(?:FILE|DIR)|(?:NODE|NPM|BUN|PLAYWRIGHT|PW|TEST_APP|MFS|LD|DYLD|GIT|SSH|SAP_SIGNIN)_.*)$/;

/**
 * Checks the text of systems.json. Every problem is an error that names `file`.
 */
export function parseSystems(text: string, file: string): SignInSystem[] {
	const fail: Fail = (message) => {
		throw new Error(`${file}: ${message}`);
	};
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch (error) {
		return fail(`not valid JSON: ${String(error)}`);
	}
	knownKeys(data, ['$schema', 'systems'], 'the file', fail);
	const list = record(data).systems;
	if (!Array.isArray(list)) fail('needs a "systems" list');
	const systems = list.map((raw, i): SignInSystem => {
		const s = record(raw);
		const where = `systems[${i}]`;
		knownKeys(
			raw,
			[
				'id',
				'title',
				'description',
				'optional',
				'signIn',
				'env',
				'tests',
				'exclude',
				'target',
				'testData',
				'targets',
				'users'
			],
			where,
			fail
		);
		// "<id>-sign-in" and "<id>-sign-out" are the names of each system's own projects.
		if (!isText(s.id) || !ID.test(s.id) || s.id === 'chromium' || /-sign-(?:in|out)$/.test(s.id))
			fail(
				`${where}.id must be lower case letters, digits and dashes, not "chromium" and not ending with -sign-in or -sign-out`
			);
		if (!isText(s.title)) fail(`${where}.title is missing`);
		// The title is part of the sign-in's test title, where "@" starts a tag: the tag of another
		// system would run this sign-in in that system's project.
		if (/[@\r\n]/.test(s.title)) fail(`${where}.title must not contain "@" or a line break`);
		knownKeys(s.env, ['url', 'user', 'password'], `${where}.env`, fail);
		const env = record(s.env);
		for (const key of ['url', 'user', 'password'] as const)
			settingName(env[key], key, `${where}.env`, fail);
		const signIn = method(s.signIn, `${where}.signIn`, fail);
		const systemUsers = users(s.users, `${where}.users`, fail);
		// Only the SAP login has a sign-out (setup/sign-out.setup.ts): another system's users would
		// leave their sessions in sap-tests/.auth after every run.
		if (systemUsers.length > 0 && signIn.method !== 'sapLogin')
			fail(`${where}.users: test users need signIn method "sapLogin"`);
		const testData = testDataFile(s.testData, `${where}.testData`, fail);
		const systemTargets = targets(s.targets, `${where}.targets`, fail);
		// With targets, each target has its own hosts and values file: one for the whole system
		// would apply to all of them.
		if (systemTargets.length > 0 && (s.target !== undefined || testData !== undefined))
			fail(
				`${where}: a system with "targets" has "target" and "testData" in each target, not of its own`
			);
		const tests = folders(s.tests, `${where}.tests`, fail);
		if (tests.length === 0) fail(`${where}.tests needs at least one folder`);
		const exclude = folders(s.exclude, `${where}.exclude`, fail);
		for (const e of exclude)
			if (!tests.some((t) => e.startsWith(`${t}/`)))
				fail(`${where}.exclude: "${e}" is not inside one of its tests folders`);
		return {
			id: s.id,
			title: s.title,
			...(isText(s.description) ? { description: s.description } : {}),
			...(s.optional === true ? { optional: true } : {}),
			signIn,
			env: { url: String(env.url), user: String(env.user), password: String(env.password) },
			tests,
			...(exclude.length > 0 ? { exclude } : {}),
			...(s.target === undefined ? {} : { target: target(s.target, `${where}.target`, fail) }),
			...(testData === undefined ? {} : { testData }),
			...(systemTargets.length > 0 ? { targets: systemTargets } : {}),
			...(systemUsers.length > 0 ? { users: systemUsers } : {})
		};
	});
	systems.forEach((a, i) => {
		for (const b of systems.slice(i + 1)) {
			if (a.id === b.id) fail(`the id "${a.id}" is used twice`);
			// A test in two systems' folders would run twice, signed in to each.
			for (const fa of a.tests)
				for (const fb of b.tests)
					if (inside(fa, fb) || inside(fb, fa))
						fail(`"${a.id}" and "${b.id}" both claim tests/${inside(fa, fb) ? fa : fb}`);
		}
	});
	// One name for two values would hand one system's user or password to another, or one target's
	// to another target.
	const names: string[] = [...FIXED_SETTINGS];
	for (const system of systems)
		for (const name of allSettings(system)) {
			if (names.includes(name)) fail(`the setting ${name} is used twice`);
			names.push(name);
		}
	return systems;
}

/**
 * Every account of these systems that signs in with a password: each system's own user and its
 * further users. Their passwords are held away from the test workers (sign-in-broker.ts).
 */
export const signInAccounts = (systems: readonly SignInSystem[]) =>
	systems.flatMap((s): { env: { user: string; password: string } }[] => [s, ...(s.users ?? [])]);
