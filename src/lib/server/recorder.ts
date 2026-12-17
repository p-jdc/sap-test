import ts from 'typescript';
import { z } from 'zod';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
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
import { requestLang } from './request-lang.js';
import { commitTests, committedNote, testsGitMode } from './tests-git.js';
import { API_SYSTEM, onEachTarget, readSystems, signInPasswords, userSettings } from './systems.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import type { RecordTarget, SignInSystemInfo } from '#lib/shared/types.js';
import { processState } from './process-state.js';

/** Why a recording cannot start, in the language of the person asking (request-lang.ts). */
const say = () => texts(requestLang()).server.recorder;

export type RecorderState = {
	status: 'idle' | 'recording' | 'saved' | 'error';
	file?: string;
	log: string[];
	startedAt?: string;
	/** The name of who started the recording, with sign-in on. */
	startedBy?: string;
	/** How the recording was made; the way to record a check differs. */
	recorder?: RecordTarget['recorder'];
	/** How many checks (`expect`) the saved test has. Without one it proves little. */
	checks?: number;
};

/** Who asks: the signed-in user, or nobody with sign-in off. */
type Person = { id: string; name: string; role: 'admin' | 'member' };

/** What this module started, kept for the process (process-state.ts). */
const held = processState(
	'recorder',
	(): {
		state: RecorderState;
		proc: ChildProcess | null;
		/** The id of who started the running recording, with sign-in on. */
		owner: string | undefined;
	} => ({
		state: { status: 'idle', log: [] },
		proc: null,
		owner: undefined
	})
);

/**
 * Whether `user` may stop the running recording: whoever started it, or an admin. A recording
 * started with sign-in off has no owner, and anyone who reaches the app may stop it.
 */
export function mayStopRecording(user?: Pick<Person, 'id' | 'role'>): boolean {
	if (!held.proc || held.owner === undefined) return true;
	return user?.role === 'admin' || user?.id === held.owner;
}

/**
 * How many checks a recorded test makes: its statements that start with `expect(…)`, also
 * `expect.soft` and `expect.poll`. The recorders write one such line per check the person asked
 * for. Counted by line and not by removing comments first: a `/*` inside a string (an address,
 * a glob) would otherwise take the checks after it with it.
 */
export function countChecks(source: string): number {
	const check = /^(?:await\s+)?expect(?:\.soft|\.poll)?\s*\(/;
	return source.split('\n').filter((line) => check.test(line.trimStart())).length;
}

export function recorderState(): RecorderState {
	return held.state;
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
	/** With an email, the author of the commit of the recording (tests-git.ts). */
	by?: Pick<Person, 'id' | 'name'> & { email?: string };
	/**
	 * The caller may only start on the system's own address: a member with sign-in on. An admin,
	 * and anyone with sign-in off, may give another start URL.
	 */
	ownAddressOnly?: boolean;
};

/**
 * Why a start URL is refused to a caller who may only record on the system's own address, or
 * undefined when it is allowed. The recording browser opens on the app's computer, so a free
 * address would let a member make that computer open any page, also one inside its network.
 * `url` is what the caller sent (empty: the system's address), `home` the system's address from
 * the settings.
 */
export function startAddressRefusal(
	ownAddressOnly: boolean,
	url: string | undefined,
	home: string | undefined,
	urlVar: string,
	title: string
): string | undefined {
	if (!ownAddressOnly) return undefined;
	if (!home) return say().ownAddressUnset(urlVar, title);
	if (url && !sameOrigin(url, home)) return say().ownAddressOnly(urlVar);
	return undefined;
}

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

/** A field that is a password field for certain: its locator says so by the input type. */
const PASSWORD_TYPE = /type\s*=\s*["']?password/i;
/**
 * Words that name a password field, in the languages a login page is likely to be in, without
 * accents (the names sap/no-secret-fill goes by are among them); `pwd` also as the prefix of a
 * WebGUI id. The list cannot be complete: a field labelled in another language, or with another
 * word, is not found by its name (the log says so after a `web` recording).
 */
const PASSWORD_WORDS = [
	'password',
	'passwort',
	'kennwort',
	'passcode',
	'passphrase',
	'passwd',
	'pwd',
	'pin',
	'secret',
	'mot de passe',
	'motdepasse',
	'contrasena',
	'senha',
	'wachtwoord',
	'losenord',
	'passord',
	'adgangskode',
	'salasana',
	'hasło',
	'haslo',
	'heslo',
	'jelszo',
	'sifre',
	'пароль'
];
/** The same in scripts that write no spaces between words: found anywhere in the locator. */
const PASSWORD_SIGNS = ['密码', '密碼', 'パスワード', '비밀번호'];
/** A text as lower-case words without accents, each with a blank on both sides. */
function asWords(text: string): string {
	const words = text
		.replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		.toLowerCase()
		.replaceAll(/[^\p{L}]+/gu, ' ');
	return ` ${words} `;
}
/**
 * Whether a locator names a password field: one of the words above as a whole word. "Passenger",
 * "Passport", "txtSBOOK-PASSNAME" and "Secretary" are none; `#j_password`, `pwdRSYST-BCODE`,
 * `newPasscode` and "Mot de passe" are.
 */
function namedLikePassword(locator: string): boolean {
	const words = asWords(locator);
	return (
		PASSWORD_WORDS.some((word) => words.includes(` ${word} `)) ||
		PASSWORD_SIGNS.some((sign) => locator.includes(sign))
	);
}
/** A quoted text as the recorders write it. */
const QUOTED = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`;
/**
 * `await <locator>.fill('<text>');`, on one line as codegen writes it or wrapped over several by
 * the formatter (sap-plugin/record.mjs runs it). The locator part never crosses a statement's end.
 */
const TYPED = new RegExp(
	String.raw`^([ \t]*)await ((?:(?!;[ \t]*\n)[\s\S])*?)\.(?:fill|type|pressSequentially)\(\s*(${QUOTED})\s*(?:,\s*)?\);[ \t]*$`,
	'gm'
);
/** Any step that types a text. */
const TYPED_ANYWHERE = /\.(?:fill|type|pressSequentially)\(\s*['"`]/;
/**
 * What to tell the person after a `web` recording that types something: codegen does not say which
 * field is a password field, and a field's name tells only in the languages and words this app
 * knows, so a password typed into a field named otherwise is still in the test.
 */
export function typedNote(recorder: RecordTarget['recorder'], spec: string): string[] {
	if (recorder !== 'web' || !TYPED_ANYWHERE.test(spec)) return [];
	return [
		'Check what the test types: if you signed in during the recording and the password field has an unusual name, the password may still be in the test. Delete the sign-in steps.'
	];
}
const FIRST_IMPORT = /^import \{([^}]*)\} from /m;
/** The variable a recorded password is read from, as in the UI5 recorder's specs (sap-plugin/recorder.ts). */
const PASSWORD_VARIABLE = 'RECORDED_PASSWORD';

/** The text between a literal's quotes, as it was typed. */
const unquoted = (literal: string) => literal.slice(1, -1).replaceAll(/\\(.)/g, '$1');
/** From this length on a password is also looked for anywhere inside a longer text; a shorter one would match ordinary words. */
const MIN_EMBEDDED = 8;
/** Calls whose texts say where a field is, not what was typed or passed. */
const LOCATOR_CALL = /^(?:locator|frameLocator|filter|getBy\w*|locate\w*)$/;
const NAME_BEFORE = /([A-Za-z_$][\w$]*)\s*$/;
/** After these a `/` starts a regular expression, not a division. */
const BEFORE_REGEX = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';']);
const forRegExp = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * `secret` as it may stand inside a quoted text: as typed (with the quote's escapes) and as part
 * of an address.
 */
function writtenForms(secret: string, quote: string): string[] {
	const typed = secret.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
	let inAddress = typed;
	try {
		inAddress = encodeURIComponent(secret);
	} catch {
		// A half character pair cannot be part of an address.
	}
	return [...new Set([typed, inAddress])];
}

/**
 * A quoted text (with its quotes) without the passwords of `known`: `'***'` when it is one, else
 * with `***` where one stands in it. A short password goes only from where an address holds a
 * password or a value (`//user:…@`, `?name=…`), not from every word that contains it.
 */
function withoutPasswordsIn(literal: string, known: string[]): string {
	const quote = literal.charAt(0);
	let text = literal.slice(1, -1);
	for (const secret of known) {
		for (const form of writtenForms(secret, quote)) {
			if (text === form) return "'***'";
			if (secret.length >= MIN_EMBEDDED) {
				text = text.replaceAll(form, '***');
				continue;
			}
			const found = forRegExp(form);
			text = text
				.replaceAll(new RegExp(String.raw`(?<=:\/\/[^/@\s]*:)${found}(?=@)`, 'g'), '***')
				.replaceAll(new RegExp(String.raw`(?<=[?&#;][^=&#;]*=)${found}(?=$|[&#;])`, 'g'), '***');
		}
	}
	return quote + text + quote;
}

/** Where the quoted text that starts at `from` ends (the index after its closing quote). */
function quotedEnd(source: string, from: number): number {
	const quote = source.charAt(from);
	let at = from + 1;
	while (at < source.length) {
		const c = source.charAt(at);
		if (c === '\\') at += 2;
		else if (c === quote) return at + 1;
		else if (c === '\n' && quote !== '`') return at;
		else at += 1;
	}
	return source.length;
}

/** Where the regular expression that starts at `from` ends; it stays on its line. */
function regexEnd(source: string, from: number): number {
	let at = from + 1;
	let inClass = false;
	while (at < source.length) {
		const c = source.charAt(at);
		if (c === '\n') return at;
		if (c === '\\') at += 2;
		else if (c === '/' && !inClass) return at + 1;
		else {
			if (c === '[') inClass = true;
			else if (c === ']') inClass = false;
			at += 1;
		}
	}
	return source.length;
}

/**
 * `source` without the passwords of `known` in the texts it types or passes: the arguments of
 * goto, insertText, press and every other call. What says where a field is (the texts of a
 * locator) and comments stay as they are: a password that is an ordinary word, "password" itself
 * on a demo system, would otherwise go from `input[type="password"]` and leave a step that finds
 * no field.
 */
function withoutKnownPasswords(source: string, known: string[]): string {
	if (known.length === 0) return source;
	let out = '';
	/** For each open bracket, whether it belongs to a locator call. */
	const calls: boolean[] = [];
	let before = '';
	let at = 0;
	while (at < source.length) {
		const c = source.charAt(at);
		const next = source.charAt(at + 1);
		let end = at + 1;
		let piece = c;
		if (c === '/' && next === '/') {
			const line = source.indexOf('\n', at);
			end = line === -1 ? source.length : line;
			piece = source.slice(at, end);
		} else if (c === '/' && next === '*') {
			const close = source.indexOf('*/', at + 2);
			end = close === -1 ? source.length : close + 2;
			piece = source.slice(at, end);
		} else if (c === '/' && BEFORE_REGEX.has(before)) {
			end = regexEnd(source, at);
			piece = source.slice(at, end);
			before = '/';
		} else if (c === "'" || c === '"' || c === '`') {
			end = quotedEnd(source, at);
			piece = source.slice(at, end);
			const closed = piece.length > 1 && piece.endsWith(c);
			if (closed && !calls.includes(true)) piece = withoutPasswordsIn(piece, known);
			before = c;
		} else {
			if (c === '(') {
				const name = NAME_BEFORE.exec(out.slice(-80))?.[1];
				calls.push(name !== undefined && LOCATOR_CALL.test(name));
			} else if (c === ')') calls.pop();
			if (c.trim()) before = c;
		}
		out += piece;
		at = end;
	}
	return out;
}

/**
 * Codegen writes whatever is typed into the spec, a password too: `.fill('the password')`. Returns
 * the spec without the typed text of
 *
 * - a step on a password field by its input type: replaced by `fillSecret` reading an environment
 *   variable;
 * - a step on a field that is only named like a password field, and a step that types one of
 *   `secrets` (the passwords in the settings) into any other field: replaced by a comment with the
 *   `fillSecret` line to take over. `fillSecret` refuses a field that is no password field, so a
 *   live step there could never pass, and the name alone does not say what the field is.
 *
 * A password of the settings that is left in what another statement types or passes (another call,
 * part of an address) is replaced by `***`: none may stay there, whatever the statement looks like
 * (`withoutKnownPasswords`).
 */
export function withoutTypedPasswords(source: string, secrets: string[] = []): string {
	const known = new Set(secrets.filter(Boolean));
	let without = source.replaceAll(
		TYPED,
		(statement: string, indent: string, wrapped: string, literal: string) => {
			const locator = wrapped.replaceAll(/\s*\n\s*/g, '');
			const typedKnown = known.has(unquoted(literal));
			const byType = PASSWORD_TYPE.test(locator);
			if (!byType && !typedKnown && !namedLikePassword(locator)) return statement;
			const step = `await fillSecret(${locator}, process.env.${PASSWORD_VARIABLE}!);`;
			if (byType) {
				return [
					`${indent}// FIXME: a password was typed here. It was not recorded: set ${PASSWORD_VARIABLE} or name the variable that holds it.`,
					`${indent}${step}`
				].join('\n');
			}
			const why = namedLikePassword(locator)
				? 'what was typed into this field was not recorded, because the field is named like a password field'
				: 'a password of the settings was typed into this field, which is not named like a password field, and was not recorded';
			return [
				`${indent}// FIXME: ${why}. If it is a password field, use the next line and set ${PASSWORD_VARIABLE}; if not, type its value with fill().`,
				`${indent}// ${commentText(step)}`
			].join('\n');
		}
	);
	without = withoutKnownPasswords(without, [...known]);
	// The import only for a step that calls it: a comment needs none, and an unused one fails the lint.
	if (without === source || !/^[ \t]*await fillSecret\(/m.test(without)) return without;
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
		...systems
			.flatMap((s) => onEachTarget(s))
			.flatMap((s) => [s.env.user, s.env.password].concat(userSettings(s))),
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
				hint: say().ui5Missing(TESTS_ROOT)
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
				hint: say().playwrightMissing(PACKAGES_DIR)
			}
		};
	}
	return {
		...recorderCommand([...codegen, ...certificate, '--sap-login-from-env']),
		env: { ...blank, SAP_USERNAME: env[user] ?? '', SAP_PASSWORD: env[password] ?? '' },
		needs: {
			path: RECORDER_PACKAGE,
			hint: say().webguiMissing(PACKAGES_DIR)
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

const LOCATE_UI5 = '.locateUI5(';

/**
 * `code` as the text of `//` comments, one per `\n` line. U+2028, U+2029 and a lone `\r` also end
 * a line comment: a typed text that holds one would leave what follows it as code. They are
 * written as escapes, which mean the same inside the text.
 */
function commentText(code: string): string {
	return code
		.replaceAll('\u2028', String.raw`\u2028`)
		.replaceAll('\u2029', String.raw`\u2029`)
		.replaceAll(/\r(?!\n)/g, String.raw`\r`);
}
const LOCATE_UI5_FIXME =
	'FIXME: this step was recorded with locateUI5, a locator the SAP plugin no longer has. Write it with getByRoleUI5 or locateUI5Control, or record it again as a Fiori test.';

/**
 * The Playwright-SAP recorder, which records WebGUI, proposes `locateUI5('<xpath>')` on a page
 * where UI5 is loaded (a transaction opened from the launchpad). sap-plugin has no such locator
 * any more, so a step with it could not run. Returns the spec with each statement that calls it
 * as a comment, all its lines, under a FIXME that says what to write instead.
 */
export function withoutLocateUI5(source: string): string {
	if (!source.includes(LOCATE_UI5)) return source;
	const sf = ts.createSourceFile('recording.ts', source, ts.ScriptTarget.Latest, true);
	/**
	 * Where each statement that calls locateUI5 starts and ends, as positions in the text. Not as
	 * lines: TypeScript also counts U+2028, U+2029 and a lone `\r` as line breaks, `split('\n')`
	 * does not, and a typed text may hold one.
	 */
	const found = new Map<number, number>();
	const visit = (node: ts.Node, around?: ts.Node) => {
		// The innermost statement that stands in a block: the step, not the test around it.
		const statement =
			ts.isStatement(node) && (ts.isBlock(node.parent) || ts.isSourceFile(node.parent))
				? node
				: around;
		if (
			statement &&
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === 'locateUI5'
		) {
			found.set(statement.getStart(sf), statement.getEnd());
		}
		ts.forEachChild(node, (child) => {
			visit(child, statement);
		});
	};
	visit(sf);
	let out = '';
	let at = 0;
	for (const [start, end] of [...found].toSorted((a, b) => a[0] - b[0])) {
		// A statement inside one that is already a comment (the body of an `if`) went with it.
		if (start < at) continue;
		const lineStart = Math.max(source.lastIndexOf('\n', start - 1) + 1, at);
		const before = source.slice(lineStart, start);
		// Code before the statement on its line stays as it is; the comment starts after it.
		const from = before.trim() ? start : lineStart;
		const indent = before.trim() ? '' : before;
		const commented = commentText(source.slice(from, end))
			.split('\n')
			.map(
				(line) =>
					`${indent}// ${line.startsWith(indent) ? line.slice(indent.length) : line.trimStart()}`
			);
		out += `${source.slice(at, from)}${indent}// ${LOCATE_UI5_FIXME}\n${commented.join('\n')}`;
		// What follows on the same line is another statement: it keeps a line of its own.
		const lineEnd = source.indexOf('\n', end);
		if (source.slice(end, lineEnd === -1 ? source.length : lineEnd).trim()) out += `\n${indent}`;
		at = end;
	}
	out += source.slice(at);
	// A fillSecret step on such a locator is a comment now; an import nothing uses fails the lint.
	if (/^[ \t]*await fillSecret\(/m.test(out)) return out;
	return out.replace(FIRST_IMPORT, (line: string) =>
		line.replace(/,\s*fillSecret\b|\bfillSecret\s*,\s*/, '')
	);
}

/** What the log says when `withoutLocateUI5` left steps out of a recording: how many, and where to look. */
export function locateUI5Note(before: string, after: string): string[] {
	if (before === after) return [];
	const left = after.split('\n').filter((line) => line.includes(LOCATE_UI5_FIXME)).length;
	return [
		`${left} recorded ${left === 1 ? 'step was' : 'steps were'} left out of the test, because the recorder wrote ${left === 1 ? 'it' : 'them'} with locateUI5, which the SAP plugin no longer has: see the FIXME ${left === 1 ? 'comment' : 'comments'} in the test and write ${left === 1 ? 'it' : 'them'} again. Until then the test may fail at a later step or check less than was recorded.`
	];
}

/** A recording as the app keeps it: without the path of a saved session and without typed passwords. */
const cleaned = (recorded: string, passwords: string[]) =>
	withoutTypedPasswords(withoutRecordedSession(recorded), passwords);

/**
 * Takes typed passwords out of the recordings an earlier recorder left under tests/: one whose
 * app went away before it could save (the recorder writes what was typed, as it is), or whose
 * spec could not be saved. A file that cannot be read is removed. No recording runs when this is
 * called, so none of these files is being written.
 */
function cleanLeftRecordings(passwords: string[]): void {
	if (!existsSync(TESTS_DIR)) return;
	for (const entry of readdirSync(TESTS_DIR, { recursive: true, encoding: 'utf8' })) {
		if (!entry.endsWith('.recording.ts')) continue;
		const left = join(TESTS_DIR, entry);
		try {
			const recorded = readFileSync(left, 'utf8');
			const without = cleaned(recorded, passwords);
			if (without !== recorded) writeFileSync(left, without);
		} catch {
			rmSync(left, { force: true });
		}
	}
}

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

/** Why a recording is left out of git: what it types may be a password the app did not see as one. */
const TYPED_NOT_COMMITTED =
	'Git: not committed, because the test types text that may be a password. Check the test, then commit it yourself.';

/**
 * The saved recording in git, with TEST_APP_TESTS_GIT: the answer goes into the recorder's log,
 * while that is still the log of this recording. A recording that types text the app could not
 * tell from a password (typedNote) is not committed: a commit, and a pushed branch, would keep
 * the password even after the person deletes the step.
 */
async function commitRecording(file: string, by: RecordInput['by'], typesText: boolean) {
	if (typesText) {
		if (testsGitMode() !== 'off' && held.state.file === file && held.state.status === 'saved')
			held.state = { ...held.state, log: [...held.state.log, TYPED_NOT_COMMITTED] };
		return;
	}
	const result = await commitTests({
		files: [resolve(TESTS_DIR, file)],
		message: `Record tests/${file}`,
		...(by?.email ? { author: { name: by.name, email: by.email } } : {})
	});
	const note = committedNote(result);
	if (!note) return;
	if (result.outcome === 'failed') console.error(`Recording ${file}: ${note}`);
	if (held.state.file === file && held.state.status === 'saved')
		held.state = { ...held.state, log: [...held.state.log, note] };
}

/**
 * Starts a recording. Credentials come from the settings and never go back to the UI. The browser
 * opens on the machine running this app. A recording still running after `limitMs` is stopped,
 * which saves what it has.
 */
export async function startRecording(
	input: RecordInput,
	limitMs = RECORDING_LIMIT_MS
): Promise<{ ok: true; file: string } | { ok: false; error: string; refused?: boolean }> {
	const { systems, error } = readSystems();
	if (error) return { ok: false, error };
	const system = systems.find((s) => s.record.some((t) => t.folder === input.folder));
	const target = system?.record.find((t) => t.folder === input.folder);
	if (!system || !target)
		return {
			ok: false,
			error: say().noSystem(input.folder)
		};
	const env = await readTestEnv();
	// Checked after the await: nothing below yields, so two requests cannot both start a recording.
	if (held.state.status === 'recording') return { ok: false, error: say().running };
	const slug = input.name
		.trim()
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, '-')
		.replaceAll(/^-|-$/g, '');
	if (!slug) return { ok: false, error: say().giveName };
	const noLogin = target.noLoginFolder !== undefined && input.noLogin === true;
	// The tests in a system's folders start from its saved session, which a run first signs in for
	// (playwright.config.ts). A page recorded without login needs none, so its test goes to a
	// folder the system excludes.
	const file = `${noLogin ? target.noLoginFolder : target.folder}/${slug}.spec.ts`;
	const full = within(TESTS_DIR, file);
	if (!full) return { ok: false, error: say().invalidName };
	if (existsSync(full)) return { ok: false, error: say().exists(file) };

	const { url: urlVar, user, password } = system.env;
	const refusal = startAddressRefusal(
		input.ownAddressOnly === true,
		input.url,
		env[urlVar],
		urlVar,
		system.title
	);
	if (refusal) return { ok: false, refused: true, error: refusal };
	const url = input.url || env[urlVar];
	if (!url)
		return {
			ok: false,
			error: say().noUrl(urlVar)
		};
	// Also for an address from the settings file, which no Settings page checked.
	if (!isWebAddress(url)) return { ok: false, error: say().notWebAddress };

	if (target.recorder !== 'web' && !noLogin) {
		if (!env[user] || !env[password]) {
			return {
				ok: false,
				error: say().credentialsMissing(user, password)
			};
		}
		// The recorder types the credentials into the page it opens, so that page must be the
		// configured system and not any URL a caller sends.
		const home = env[urlVar];
		if (!home || !sameOrigin(url, home)) {
			return {
				ok: false,
				error: say().sameHost(system.title, urlVar)
			};
		}
		// An address from .env was never checked on a Settings page.
		if (!allowsCredentials(url)) {
			return {
				ok: false,
				error: say().httpsOnly(system.title)
			};
		}
	}
	// The recorder writes next to the spec, and the app saves the spec when it is done: a recorder
	// would overwrite a file that appeared under the spec's name in the meantime.
	const recording = recordingFile(file);
	const recordingFull = within(TESTS_DIR, recording);
	if (!recordingFull) return { ok: false, error: say().invalidName };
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
	// Every password in the settings: none may stay in a spec, whichever field it was typed into.
	const passwords = [...signInPasswords(systems), API_SYSTEM.password]
		.map((name) => env[name])
		.filter((value): value is string => !!value);
	// What an earlier recording that never finished left behind: under this name it goes, under
	// another it stays, without what was typed into password fields.
	rmSync(recordingFull, { force: true });
	cleanLeftRecordings(passwords);

	// The fork's recorder is the one part that still needs the tested Node; say so where a hang
	// would show.
	// The Node warning is about the fork, which only records WebGUI.
	const nodeWarning = target.recorder === 'webgui' ? playwrightNode().warning : null;
	const sessionNote = target.recorder === 'web' ? [webSessionNote(system, invocation)] : [];
	held.state = {
		status: 'recording',
		file,
		recorder: target.recorder,
		log: [
			`Recording ${file} – browser opens on the app host.`,
			...sessionNote,
			...(nodeWarning ? [`Warning: ${nodeWarning}`] : [])
		],
		startedAt: new Date().toISOString(),
		...(input.by ? { startedBy: input.by.name } : {})
	};
	held.owner = input.by?.id;
	held.proc = spawn(invocation.cmd, invocation.args, {
		cwd: TESTS_ROOT,
		// The recorders load their packages from the install checked above (needs.path), not from
		// one they would find on their own.
		env: childEnv({ ...invocation.env, ...NO_TEST_SWITCHES, TEST_APP_PACKAGES_DIR: PACKAGES_DIR }),
		stdio: ['ignore', 'pipe', 'pipe']
	});
	// A recording must not outlive the app: its browser would stay open with nobody to save it, and
	// the recorder process holds the SAP password in its environment.
	const recorder = held.proc;
	const stopWithApp = () => {
		recorder.kill('SIGTERM');
	};
	process.once('exit', stopWithApp);
	const limit = setTimeout(() => {
		if (held.proc !== recorder) return;
		const minutes = Math.round(limitMs / 60_000);
		held.state = {
			...held.state,
			log: [
				...held.state.log,
				`The recording reached its limit of ${minutes} minutes and was stopped.`
			].slice(-200)
		};
		stopRecording();
	}, limitMs);
	// The timer alone must not keep the app alive.
	limit.unref();
	const secret = env[password];
	const onLine = (line: string) => {
		if (!line) return;
		// Never echo the password back: the recorder process holds it in its environment. Masked per
		// whole line, so a password split between two output chunks is still caught.
		held.state.log.push(secret ? line.replaceAll(secret, '***') : line);
		held.state.log = held.state.log.slice(-200);
	};
	const outputs = [held.proc.stdout, held.proc.stderr].flatMap((stream) => {
		if (!stream) return [];
		const lines = lineSplitter(onLine);
		stream.setEncoding('utf8');
		stream.on('data', (chunk: string) => {
			lines.push(chunk);
		});
		return [lines];
	});
	held.proc.on('error', (e) => {
		held.state = { ...held.state, status: 'error', log: [...held.state.log, e.message] };
	});
	held.proc.on('close', (code) => {
		process.off('exit', stopWithApp);
		clearTimeout(limit);
		held.proc = null;
		held.owner = undefined;
		for (const lines of outputs) lines.flush();
		if (!existsSync(recordingFull)) {
			held.state = {
				...held.state,
				status: 'error',
				log: [...held.state.log, `The recorder exited with code ${code} and wrote no file.`]
			};
			return;
		}
		let spec: string | undefined;
		try {
			const recorded = readFileSync(recordingFull, 'utf8');
			// Passwords first: a step that becomes a comment is no longer looked at for one.
			const clean = cleaned(recorded, passwords);
			const runnable = withoutLocateUI5(clean);
			spec = withPluginImport(runnable, full);
			const savedAs = saveNew(file, spec);
			rmSync(recordingFull, { force: true });
			const notes = [
				...typedNote(target.recorder, spec),
				...locateUI5Note(clean, runnable),
				...(savedAs === file
					? []
					: [`${file} appeared during the recording and was left as it is.`]),
				...(spec.includes(PASSWORD_VARIABLE) && !recorded.includes(PASSWORD_VARIABLE)
					? [
							`What was typed into a password field during the recording was left out of the test: see the FIXME in the test (${PASSWORD_VARIABLE}).`
						]
					: []),
				`Saved ${savedAs}`
			];
			held.state = {
				...held.state,
				status: 'saved',
				file: savedAs,
				checks: countChecks(spec),
				log: [...held.state.log, ...notes]
			};
			void commitRecording(savedAs, input.by, typedNote(target.recorder, spec).length > 0);
		} catch (failure) {
			const reason = failure instanceof Error ? failure.message : String(failure);
			// The recorder's own file holds what was typed, a password too: it stays only without.
			let kept = false;
			try {
				if (spec === undefined) rmSync(recordingFull, { force: true });
				else {
					writeFileSync(recordingFull, spec);
					kept = true;
				}
			} catch {
				rmSync(recordingFull, { force: true });
			}
			held.state = {
				...held.state,
				status: 'error',
				log: [
					...held.state.log,
					kept
						? `The recording could not be saved (${reason}). It is in ${recording}, without typed passwords.`
						: `The recording could not be saved (${reason}) and was removed.`
				]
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
	const stopping = held.proc;
	if (!stopping) return;
	stopping.kill('SIGTERM');
	const timer = setTimeout(() => {
		if (held.proc !== stopping) return;
		held.state = {
			...held.state,
			log: [...held.state.log, 'The recorder did not stop when asked and was ended.'].slice(-200)
		};
		stopping.kill('SIGKILL');
	}, graceMs);
	// The timer alone must not keep the app alive.
	timer.unref();
	stopping.once('close', () => {
		clearTimeout(timer);
	});
}
