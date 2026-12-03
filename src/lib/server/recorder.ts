import { z } from 'zod';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import {
	acceptsSelfSigned,
	SELF_SIGNED_SETTING
} from '../../../sap-tests/sap-plugin/self-signed.js';
import { readTestEnv } from './env-file.js';
import { lineSplitter } from './lines.js';
import { allowsCredentials, sameOrigin } from './origin.js';
import {
	childEnv,
	PLAYWRIGHT_PACKAGE,
	playwrightCommand,
	playwrightNode,
	RECORDER_PACKAGE,
	recorderCommand,
	UI5_RECORDER,
	ui5RecorderCommand
} from './node-cli.js';
import { PACKAGES_DIR, TESTS_DIR, TESTS_ROOT, toPosix, within } from './paths.js';
import { API_SYSTEM, readSystems } from './systems.js';
import type { RecordTarget, SignInSystemInfo } from '#lib/shared/types.js';

export type RecorderState = {
	status: 'idle' | 'recording' | 'saved' | 'error';
	file?: string;
	log: string[];
	startedAt?: string;
	/** The name of who started the recording, with sign-in on. */
	startedBy?: string;
};

/** Who asks: the signed-in user, or nobody with sign-in off. */
type Person = { id: string; name: string; role: 'admin' | 'member' };

let state: RecorderState = { status: 'idle', log: [] };
let proc: ChildProcess | null = null;
/** The id of who started the running recording, with sign-in on. */
let owner: string | undefined;

/**
 * Whether `user` may stop the running recording: whoever started it, or an admin. A recording
 * started with sign-in off has no owner, and anyone who reaches the app may stop it.
 */
export function mayStopRecording(user?: Pick<Person, 'id' | 'role'>): boolean {
	if (!proc || owner === undefined) return true;
	return user?.role === 'admin' || user?.id === owner;
}

export function recorderState(): RecorderState {
	return state;
}

export type RecordInput = {
	/** The folder under tests/ to save in: one of a system's record targets (systems.ts). */
	folder: string;
	name: string;
	url?: string;
	/**
	 * UI5 recorder only: record a page that needs no SAP login, such as a demo app. Any start page
	 * is allowed, because the recorder then gets no credentials it could type into it.
	 */
	noLogin?: boolean;
	/** Who starts the recording, with sign-in on: only they and admins may stop it. */
	by?: Pick<Person, 'id' | 'name'>;
};

const RECORDED_IMPORT = /from\s+['"]@playwright\/test['"]/;

/**
 * The recorder writes `from '@playwright/test'`, but the SAP methods it uses (page.getByRoleUI5,
 * locateSID, …) exist only on the `test` of sap-tests/sap-plugin. Returns the spec with that import
 * pointed at the plugin, relative to the spec's own folder.
 */
export function withPluginImport(source: string, specFile: string): string {
	const plugin = toPosix(relative(dirname(specFile), resolve(TESTS_ROOT, 'sap-plugin')));
	return source.replace(RECORDED_IMPORT, `from '${plugin}'`);
}

const RECORDED_SESSION = /^[ \t]*storageState: '(?:[^'\\\n]|\\.)*',?[ \t]*\n/m;
const EMPTY_USE = /^test\.use\(\{\s*\}\);\n+/m;

/**
 * Codegen started with `--load-storage <file>` writes `test.use({ storageState: '<file>' })` into
 * the spec. That absolute path exists only on this machine, and the line would replace the
 * session the system's project gives each test (sap-plugin's storageState fixture). Returns the
 * spec without it.
 */
export function withoutRecordedSession(source: string): string {
	const without = source.replace(RECORDED_SESSION, '');
	return without === source ? source : without.replace(EMPTY_USE, '');
}

/** A field a password goes into, by what its locator says: the names sap/no-secret-fill goes by, and the input type. */
const PASSWORD_FIELD = /pass|kennwort|pwd|secret/i;
/** `await <locator>.fill('<text>');` as codegen writes it, one statement on a line. */
const TYPED =
	/^([ \t]*)await (.+)\.(?:fill|type|pressSequentially)\('((?:[^'\\\n]|\\.)*)'\);[ \t]*$/gm;
const FIRST_IMPORT = /^import \{([^}]*)\} from /m;
/** The variable a recorded password is read from, as in the UI5 recorder's specs (sap-plugin/recorder.ts). */
const PASSWORD_VARIABLE = 'RECORDED_PASSWORD';

/**
 * Codegen writes whatever is typed into the spec, a password too: `.fill('the password')`. Returns
 * the spec with every such step on a password field, and every step that types one of `secrets`
 * (the passwords in the settings) anywhere, replaced by `fillSecret` reading an environment
 * variable. The typed text is dropped.
 */
export function withoutTypedPasswords(source: string, secrets: string[] = []): string {
	const known = new Set(secrets.filter(Boolean));
	const without = source.replaceAll(
		TYPED,
		(statement: string, indent: string, locator: string, raw: string) => {
			const typed = raw.replaceAll(/\\(.)/g, '$1');
			if (!PASSWORD_FIELD.test(locator) && !known.has(typed)) return statement;
			return [
				`${indent}// FIXME: a password was typed here. It was not recorded: set ${PASSWORD_VARIABLE} or name the variable that holds it.`,
				`${indent}await fillSecret(${locator}, process.env.${PASSWORD_VARIABLE}!);`
			].join('\n');
		}
	);
	if (without === source) return source;
	return without.replace(FIRST_IMPORT, (line: string, names: string) =>
		/\bfillSecret\b/.test(names) ? line : `import {${names.trimEnd()}, fillSecret } from `
	);
}

export type Invocation = {
	cmd: string;
	args: string[];
	/** Extra environment for the recorder process. */
	env: Record<string, string>;
	/** What must exist for this recorder to start, and how to get it. */
	needs: { path: string; hint: string };
	/** `web` only: the saved session the recording starts from, if a test run left one. */
	session?: string;
};

/** A saved session (Playwright's storageState file); only whether it holds anything matters. */
const SessionSchema = z.object({ cookies: z.array(z.unknown()), origins: z.array(z.unknown()) });

/**
 * The session a test run's sign-in saved for a system (sap-plugin/session.ts), if it holds one.
 * A failed or skipped sign-in leaves an empty one, which would start the recording signed out
 * all the same.
 */
export function savedSession(systemId: string): string | undefined {
	const file = resolve(TESTS_ROOT, '.auth', `${systemId}-session.json`);
	try {
		const saved = SessionSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
		return saved.cookies.length > 0 || saved.origins.length > 0 ? file : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Blank values for the user and password of every system: a recorder inherits this app's
 * environment, and gets only the login of the system it records.
 */
function blankLogins(systems: SignInSystemInfo[]): Record<string, string> {
	const names = [
		...systems.flatMap((s) => [s.env.user, s.env.password]),
		API_SYSTEM.user,
		API_SYSTEM.password,
		// The names the Playwright-SAP recorder reads (recorder/codegen.cjs).
		'SAP_USERNAME',
		'SAP_PASSWORD'
	];
	return Object.fromEntries(names.map((name) => [name, '']));
}

/**
 * The switches record.mjs has for its own automated checks, blanked: set in this app's environment,
 * they would record without a window (so with nobody watching what the page does) or open the
 * recording browser, signed in to SAP, to anything on this computer that connects to the port.
 */
const NO_TEST_SWITCHES = { SAP_RECORD_HEADLESS: '', SAP_RECORD_DEBUG_PORT: '' };

/**
 * The recorder process for one recording. `file` is the spec relative to tests/, `url` the start
 * page, `env` the settings, `systems` every system of systems.json.
 *
 * `ui5` records with the UI5 recorder of sap-plugin (stock Playwright): UI5 itself describes each
 * control, so the locators need no positions. It gets the system's credentials through its
 * environment and writes a spec that starts with page.SAPLogin and reads them by the system's
 * variable names. `webgui` records with the Playwright-SAP fork in sap-tests/recorder (guide §4.4:
 * `codegen <url> --sap-login <user> <password>`), because the UI5 recorder's WebGUI support has
 * not been tried on a real system. The fork runs behind recorder/codegen.cjs, which hands it the
 * login from the environment: on the command line every user of the machine could read the
 * password. `web` (Ariba and other systems with a login page of their own) records with stock
 * Playwright's codegen: those tests use standard locators, which it writes as well. It gets no
 * password: it starts from the session the last test run's sign-in saved (`--load-storage`), and
 * without one the person signs in in its window.
 */
export function recorderInvocation(
	input: Pick<RecordInput, 'name' | 'noLogin'> & { recorder: RecordTarget['recorder'] },
	system: SignInSystemInfo,
	systems: SignInSystemInfo[],
	file: string,
	url: string,
	env: Record<string, string>
): Invocation {
	const blank = blankLogins(systems);
	const { url: urlVar, user, password } = system.env;
	// An SAP system with its own certificate on the host of SAP_SELF_SIGNED_HOST: its recorders
	// accept that certificate, as its test runs do (playwright.config.ts). Never for `web`.
	const certificate =
		system.method === 'sapLogin' && acceptsSelfSigned(url, env[SELF_SIGNED_SETTING])
			? ['--ignore-https-errors']
			: [];
	if (input.recorder === 'ui5') {
		const login = input.noLogin ? [] : ['--login'];
		const flags = [
			'--name',
			input.name.trim(),
			...login,
			'--env',
			`${urlVar},${user},${password}`,
			...certificate
		];
		if (url === env[urlVar]) flags.push('--url-from-env');
		return {
			...ui5RecorderCommand([url, 'tests/' + file, ...flags]),
			// Without a login the credentials stay blank, so no password reaches a recorder that opens
			// a page of the caller's choosing.
			env: input.noLogin
				? blank
				: { ...blank, [user]: env[user] ?? '', [password]: env[password] ?? '' },
			needs: {
				path: UI5_RECORDER,
				hint: `The UI5 recorder is missing in ${TESTS_ROOT}/sap-plugin.`
			}
		};
	}
	const codegen = ['codegen', url, '--target', 'playwright-test', '-o', 'tests/' + file];
	if (input.recorder === 'web') {
		// Starting signed in keeps the sign-in out of the recording: codegen writes what is typed
		// into a password field into the spec as it is. The session goes only to a recording that
		// starts on the system's own address: its browser would otherwise open a page of the
		// caller's choosing signed in to the system.
		const home = env[urlVar];
		const onSystem = !!home && sameOrigin(url, home) && allowsCredentials(url);
		const session = onSystem ? savedSession(system.id) : undefined;
		return {
			...playwrightCommand(session ? [...codegen, '--load-storage', session] : codegen),
			// The recorder gets no password, only the session.
			env: blank,
			...(session ? { session } : {}),
			needs: {
				path: PLAYWRIGHT_PACKAGE,
				hint: `Playwright is not installed in ${PACKAGES_DIR}. Run "bun run setup" in the repo root.`
			}
		};
	}
	return {
		...recorderCommand([...codegen, ...certificate, '--sap-login-from-env']),
		env: { ...blank, SAP_USERNAME: env[user] ?? '', SAP_PASSWORD: env[password] ?? '' },
		needs: {
			path: RECORDER_PACKAGE,
			hint: `The WebGUI recorder (Playwright-SAP) is not installed in ${PACKAGES_DIR}. Run "bun run setup" in the repo root.`
		}
	};
}

/** What the log tells the person about signing in to a `web` recording. */
function webSessionNote(system: SignInSystemInfo, invocation: Invocation): string {
	const { title } = system;
	if (invocation.session)
		return `Starting with the session the last test run saved for ${title}. If it has expired, the page asks you to sign in: delete those steps from the test afterwards.`;
	const reason = savedSession(system.id)
		? `the saved session of ${title} is used only when the start page is on ${system.env.url} and that address starts with https://`
		: `no saved session for ${title}; a test run of ${title} saves one for the next recording`;
	return `Starting signed out (${reason}). Sign in in the browser window, then delete the sign-in steps from the test.`;
}

/** Whether a start page is a web address: a recorder opens nothing else (file:, data:, javascript:). */
function isWebAddress(url: string): boolean {
	try {
		return ['http:', 'https:'].includes(new URL(url).protocol);
	} catch {
		return false;
	}
}

/** How long a recording may run. One that nobody stops would keep everyone else from recording. */
const RECORDING_LIMIT_MS = 60 * 60_000;

/**
 * Where the recorder writes while it records, next to the spec so that relative imports are the
 * same. Not a `.spec.ts`: no test run picks up a half-written recording.
 */
const recordingFile = (file: string) => file.replace(/\.spec\.ts$/, '.recording.ts');

/**
 * Writes the recorded spec where nothing is yet. The name was free when the recording started; if
 * a file appeared there since (another person, an import, git), that file stays and the recording
 * goes next to it as `<name>-2.spec.ts` and so on. Returns the file written, relative to tests/.
 */
function saveNew(file: string, source: string): string {
	for (let n = 1; ; n++) {
		const candidate = n === 1 ? file : file.replace(/\.spec\.ts$/, `-${n}.spec.ts`);
		const full = within(TESTS_DIR, candidate);
		if (!full) throw new Error('Invalid file name.');
		try {
			// wx: fails instead of overwriting, also for a file made since the check.
			writeFileSync(full, source, { flag: 'wx' });
			return candidate;
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST') || n >= 50)
				throw error;
		}
	}
}

/**
 * Starts a recording. Credentials come from the settings and never go back to the UI. The browser
 * opens on the machine running this app. A recording still running after `limitMs` is stopped,
 * which saves what it has.
 */
export async function startRecording(
	input: RecordInput,
	limitMs = RECORDING_LIMIT_MS
): Promise<{ ok: true; file: string } | { ok: false; error: string }> {
	const { systems, error } = readSystems();
	if (error) return { ok: false, error };
	const system = systems.find((s) => s.record.some((t) => t.folder === input.folder));
	const target = system?.record.find((t) => t.folder === input.folder);
	if (!system || !target)
		return {
			ok: false,
			error: `No system in systems.json records into tests/${input.folder}.`
		};
	const env = await readTestEnv();
	// Checked after the await: nothing below yields, so two requests cannot both start a recording.
	if (state.status === 'recording') return { ok: false, error: 'A recording is already running.' };
	const slug = input.name
		.trim()
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, '-')
		.replaceAll(/^-|-$/g, '');
	if (!slug) return { ok: false, error: 'Give the flow a name.' };
	const noLogin = target.noLoginFolder !== undefined && input.noLogin === true;
	// The tests in a system's folders start from its saved session, which a run first signs in for
	// (playwright.config.ts). A page recorded without login needs none, so its test goes to a
	// folder the system excludes.
	const file = `${noLogin ? target.noLoginFolder : target.folder}/${slug}.spec.ts`;
	const full = within(TESTS_DIR, file);
	if (!full) return { ok: false, error: 'Invalid file name.' };
	if (existsSync(full)) return { ok: false, error: `${file} already exists.` };

	const { url: urlVar, user, password } = system.env;
	const url = input.url || env[urlVar];
	if (!url)
		return {
			ok: false,
			error: `No URL given and ${urlVar} is not set (Settings page or sap-tests/.env).`
		};
	// Also for an address from the settings file, which no Settings page checked.
	if (!isWebAddress(url))
		return { ok: false, error: 'The start URL must start with https:// or http://.' };

	if (target.recorder !== 'web' && !noLogin) {
		if (!env[user] || !env[password]) {
			return {
				ok: false,
				error: `${user} / ${password} missing (Settings page or sap-tests/.env).`
			};
		}
		// The recorder types the credentials into the page it opens, so that page must be the
		// configured system and not any URL a caller sends.
		const home = env[urlVar];
		if (!home || !sameOrigin(url, home)) {
			return {
				ok: false,
				error: `The recorder logs in with the stored credentials of ${system.title}, so the start URL must be on the same host as ${urlVar}.`
			};
		}
		// An address from .env was never checked on a Settings page.
		if (!allowsCredentials(url)) {
			return {
				ok: false,
				error: `The recorder logs in with the stored credentials of ${system.title}, so the start URL must start with https:// (http:// only on this computer).`
			};
		}
	}
	// The recorder writes next to the spec, and the app saves the spec when it is done: a recorder
	// would overwrite a file that appeared under the spec's name in the meantime.
	const recording = recordingFile(file);
	const recordingFull = within(TESTS_DIR, recording);
	if (!recordingFull) return { ok: false, error: 'Invalid file name.' };
	const invocation = recorderInvocation(
		{ name: input.name, noLogin, recorder: target.recorder },
		system,
		systems,
		recording,
		url,
		env
	);
	// Checked last, so a wrong name, URL or missing credentials are reported first.
	if (!existsSync(invocation.needs.path)) return { ok: false, error: invocation.needs.hint };
	mkdirSync(dirname(full), { recursive: true });
	// What an earlier recording that never finished left behind.
	rmSync(recordingFull, { force: true });

	// The fork's recorder is the one part that still needs the tested Node; say so where a hang
	// would show.
	// The Node warning is about the fork, which only records WebGUI.
	const nodeWarning = target.recorder === 'webgui' ? playwrightNode().warning : null;
	const sessionNote = target.recorder === 'web' ? [webSessionNote(system, invocation)] : [];
	state = {
		status: 'recording',
		file,
		log: [
			`Recording ${file} – browser opens on the app host.`,
			...sessionNote,
			...(nodeWarning ? [`Warning: ${nodeWarning}`] : [])
		],
		startedAt: new Date().toISOString(),
		...(input.by ? { startedBy: input.by.name } : {})
	};
	owner = input.by?.id;
	proc = spawn(invocation.cmd, invocation.args, {
		cwd: TESTS_ROOT,
		// The recorders load their packages from the install checked above (needs.path), not from
		// one they would find on their own.
		env: childEnv({ ...invocation.env, ...NO_TEST_SWITCHES, TEST_APP_PACKAGES_DIR: PACKAGES_DIR }),
		stdio: ['ignore', 'pipe', 'pipe']
	});
	// A recording must not outlive the app: its browser would stay open with nobody to save it, and
	// the recorder process holds the SAP password in its environment.
	const recorder = proc;
	const stopWithApp = () => {
		recorder.kill('SIGTERM');
	};
	process.once('exit', stopWithApp);
	const limit = setTimeout(() => {
		if (proc !== recorder) return;
		const minutes = Math.round(limitMs / 60_000);
		state = {
			...state,
			log: [
				...state.log,
				`The recording reached its limit of ${minutes} minutes and was stopped.`
			].slice(-200)
		};
		stopRecording();
	}, limitMs);
	// The timer alone must not keep the app alive.
	limit.unref();
	const secret = env[password];
	// Every password in the settings: none may stay in a spec, whichever field it was typed into.
	const passwords = [...systems.map((s) => env[s.env.password]), env[API_SYSTEM.password]].filter(
		(value): value is string => !!value
	);
	const onLine = (line: string) => {
		if (!line) return;
		// Never echo the password back: the recorder process holds it in its environment. Masked per
		// whole line, so a password split between two output chunks is still caught.
		state.log.push(secret ? line.replaceAll(secret, '***') : line);
		state.log = state.log.slice(-200);
	};
	const outputs = [proc.stdout, proc.stderr].flatMap((stream) => {
		if (!stream) return [];
		const lines = lineSplitter(onLine);
		stream.setEncoding('utf8');
		stream.on('data', (chunk: string) => {
			lines.push(chunk);
		});
		return [lines];
	});
	proc.on('error', (e) => {
		state = { ...state, status: 'error', log: [...state.log, e.message] };
	});
	proc.on('close', (code) => {
		process.off('exit', stopWithApp);
		clearTimeout(limit);
		proc = null;
		owner = undefined;
		for (const lines of outputs) lines.flush();
		if (!existsSync(recordingFull)) {
			state = {
				...state,
				status: 'error',
				log: [...state.log, `The recorder exited with code ${code} and wrote no file.`]
			};
			return;
		}
		try {
			const recorded = readFileSync(recordingFull, 'utf8');
			const spec = withPluginImport(
				withoutTypedPasswords(withoutRecordedSession(recorded), passwords),
				full
			);
			const savedAs = saveNew(file, spec);
			rmSync(recordingFull, { force: true });
			const notes = [
				...(savedAs === file
					? []
					: [`${file} appeared during the recording and was left as it is.`]),
				...(spec.includes(PASSWORD_VARIABLE) && !recorded.includes(PASSWORD_VARIABLE)
					? [
							`A password was typed during the recording. It was left out of the test, which reads it from ${PASSWORD_VARIABLE}: see the FIXME in the test.`
						]
					: []),
				`Saved ${savedAs}`
			];
			state = { ...state, status: 'saved', file: savedAs, log: [...state.log, ...notes] };
		} catch (failure) {
			const reason = failure instanceof Error ? failure.message : String(failure);
			state = {
				...state,
				status: 'error',
				log: [...state.log, `The recording could not be saved (${reason}). It is in ${recording}.`]
			};
		}
	});
	return { ok: true, file };
}

/** How long a recorder gets to save and close its browser before it is ended. */
const STOP_GRACE_MS = 10_000;

/**
 * Asks the recorder to save and stop. One that does not exit in time is ended, so the page never
 * stays on "recording" with a browser nobody can close.
 */
export function stopRecording(graceMs = STOP_GRACE_MS) {
	const stopping = proc;
	if (!stopping) return;
	stopping.kill('SIGTERM');
	const timer = setTimeout(() => {
		if (proc !== stopping) return;
		state = {
			...state,
			log: [...state.log, 'The recorder did not stop when asked and was ended.'].slice(-200)
		};
		stopping.kill('SIGKILL');
	}, graceMs);
	// The timer alone must not keep the app alive.
	timer.unref();
	stopping.once('close', () => {
		clearTimeout(timer);
	});
}
