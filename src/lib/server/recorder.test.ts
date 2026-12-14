import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { RecorderState } from './recorder.js';
import { must } from '../../test/must.js';
import { copySystems } from '../../test/systems.js';

async function recorderWith(envFile: string, systemsJson?: string) {
	// A stand-in test project, and its install in a folder of its own: the recorders must load from
	// the install the app names (TEST_APP_PACKAGES_DIR), not from one they find next to them.
	const dir = join(mkdtempSync(join(tmpdir(), 'recorder-')), 'sap-tests');
	mkdirSync(dir);
	const packages = mkdtempSync(join(tmpdir(), 'recorder-packages-'));
	vi.stubEnv('TEST_APP_PACKAGES_DIR', packages);
	writeFileSync(join(dir, '.env'), envFile);
	if (systemsJson) writeFileSync(join(dir, 'systems.json'), systemsJson);
	else copySystems(dir);
	vi.stubEnv('SAP_TESTS_DIR', dir);
	vi.resetModules();
	const { readSystems } = await import('./systems.js');
	const { systems } = readSystems();
	/** A system of the stand-in's systems.json. */
	const system = (id: string) => must(systems.find((s) => s.id === id));
	return { dir, packages, systems, system, recorder: await import('./recorder.js') };
}

/** Every login a recorder could inherit from this app's environment, blanked. */
const BLANK = {
	SAP_USERNAME: '',
	SAP_PASSWORD: '',
	// The test users of the SAP system (systems.json, "users"): a recorder never gets them.
	SAP_SALES_1_USERNAME: '',
	SAP_SALES_1_PASSWORD: '',
	SAP_SALES_2_USERNAME: '',
	SAP_SALES_2_PASSWORD: '',
	SAP_SALES_EN_USERNAME: '',
	SAP_SALES_EN_PASSWORD: '',
	SAP_SALES_DE_USERNAME: '',
	SAP_SALES_DE_PASSWORD: '',
	SAP_NO_ROLE_USERNAME: '',
	SAP_NO_ROLE_PASSWORD: '',
	ARIBA_USER: '',
	ARIBA_PASS: '',
	SAP_API_USERNAME: '',
	SAP_API_PASSWORD: ''
};

const SAP = `SAP_URL=https://sap.example.com/fiori\nSAP_USERNAME=U\nSAP_PASSWORD=P\n`;

/** This repository's wrapper around the fork's CLI, which the stand-in test projects get a copy of. */
const CODEGEN_WRAPPER = resolve(import.meta.dirname, '../../../sap-tests/recorder/codegen.cjs');

beforeEach(() => {
	vi.unstubAllEnvs();
	for (const name of ['SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD', 'ARIBA_URL']) vi.stubEnv(name, '');
});

describe('the start page of a recording', () => {
	const HOME = 'https://sap.example.com/fiori';
	/** The rule for a member (`true`) or for an admin and sign-in off (`false`). */
	async function rule() {
		const { recorder } = await recorderWith(SAP);
		return (ownAddressOnly: boolean, url?: string, home: string | undefined = HOME) =>
			recorder.startAddressRefusal(ownAddressOnly, url, home, 'SAP_URL', 'SAP test system');
	}

	test('a member records on the system: its address, a page on it, or no start page', async () => {
		const refusal = await rule();
		expect(refusal(true)).toBeUndefined();
		expect(refusal(true, HOME)).toBeUndefined();
		expect(refusal(true, 'https://sap.example.com/sap/bc/gui/sap/its/webgui')).toBeUndefined();
	});

	test('a member is refused another host, port or scheme, and an address that is none', async () => {
		const refusal = await rule();
		for (const url of [
			'https://evil.example.net/fiori',
			'https://sap.example.com:8443/fiori',
			'http://sap.example.com/fiori',
			'https://sap.example.com.evil.example.net/',
			'http://169.254.169.254/latest/meta-data/',
			'not an address'
		])
			expect(refusal(true, url)).toContain('Only an admin can record on another address');
	});

	test('a member is refused when the system has no address, with or without a start page', async () => {
		const refusal = await rule();
		expect(refusal(true, undefined, '')).toContain('SAP_URL is not set');
		expect(refusal(true, 'https://sap.example.com/', '')).toContain('SAP_URL is not set');
	});

	test('an admin, and anyone with sign-in off, may give any start page', async () => {
		const refusal = await rule();
		expect(refusal(false, 'https://evil.example.net/')).toBeUndefined();
		expect(refusal(false, undefined, '')).toBeUndefined();
	});
});

// Every case here is refused before the recorder would start a browser.
describe('startRecording refuses', () => {
	test('a start URL on another host when it would log in with the .env credentials', async () => {
		const { dir, recorder } = await recorderWith(SAP);
		const result = await recorder.startRecording({
			folder: 'fiori',
			name: 'Create order',
			url: 'https://evil.example.net/login'
		});
		expect(result.ok).toBe(false);
		expect(JSON.stringify(result)).toContain('same host as SAP_URL');
		expect(recorder.recorderState().status).toBe('idle');
		expect(existsSync(join(dir, 'tests'))).toBe(false);
	});

	test('a start URL over http, which would send the password unencrypted', async () => {
		const { recorder } = await recorderWith(
			`SAP_URL=http://sap.example.com/fiori\nSAP_USERNAME=U\nSAP_PASSWORD=P\n`
		);
		const fiori = await recorder.startRecording({ folder: 'fiori', name: 'x' });
		expect(JSON.stringify(fiori)).toContain('must start with https://');
		const webgui = await recorder.startRecording({ folder: 'webgui', name: 'x' });
		expect(JSON.stringify(webgui)).toContain('must start with https://');
		expect(recorder.recorderState().status).toBe('idle');
	});

	test('a start page that is no web address', async () => {
		const { dir, recorder } = await recorderWith(SAP);
		for (const url of [
			'data:text/html,<script>window.sapRecorderReport({})</script>',
			'file:///etc/passwd',
			'javascript:alert(1)',
			'chrome://settings'
		]) {
			// Without login any host is allowed, but only a web address.
			// oxlint-disable-next-line no-await-in-loop
			const result = await recorder.startRecording({
				folder: 'fiori',
				name: 'x',
				url,
				noLogin: true
			});
			expect(result).toEqual({
				ok: false,
				error: 'The start URL must start with https:// or http://.'
			});
		}
		expect(existsSync(join(dir, 'tests'))).toBe(false);
	});

	test('a name without letters or digits', async () => {
		const { recorder } = await recorderWith(SAP);
		expect(await recorder.startRecording({ folder: 'fiori', name: ' ../ ' })).toEqual({
			ok: false,
			error: 'Give the flow a name.'
		});
	});

	test('another host for WebGUI even when asked to skip the login', async () => {
		const { recorder } = await recorderWith(SAP);
		const result = await recorder.startRecording({
			folder: 'webgui',
			name: 'x',
			url: 'https://evil.example.net/login',
			noLogin: true
		});
		expect(JSON.stringify(result)).toContain('same host as SAP_URL');
	});

	test('a member a start page that is not on the system, also for a page without login', async () => {
		const { dir, recorder } = await recorderWith(`${SAP}ARIBA_URL=https://ariba.example.com/\n`);
		const results = await Promise.all(
			[
				{ folder: 'ariba', name: 'x', url: 'https://evil.example.net/' },
				{ folder: 'ariba', name: 'x', url: 'http://127.0.0.1:8080/' },
				{ folder: 'fiori', name: 'x', url: 'https://ui5.example.com/cart/', noLogin: true }
			].map((input) => recorder.startRecording({ ...input, ownAddressOnly: true }))
		);
		for (const result of results) {
			expect(result).toMatchObject({ ok: false, refused: true });
			expect(JSON.stringify(result)).toContain('Only an admin can record on another address');
		}
		expect(recorder.recorderState().status).toBe('idle');
		expect(existsSync(join(dir, 'tests'))).toBe(false);
	});

	test('a member any start page for a system whose address is not set', async () => {
		const { recorder } = await recorderWith(SAP);
		const result = await recorder.startRecording({
			folder: 'ariba',
			name: 'x',
			url: 'https://ariba.example.com/',
			ownAddressOnly: true
		});
		expect(result).toMatchObject({ ok: false, refused: true });
		expect(JSON.stringify(result)).toContain('ARIBA_URL is not set');
	});

	test('a folder no system records into', async () => {
		const { recorder } = await recorderWith(SAP);
		const folders = ['_reference', 'nowhere', 'fiori/demokit'];
		const results = await Promise.all(
			folders.map((folder) => recorder.startRecording({ folder, name: 'x' }))
		);
		expect(results).toEqual(
			folders.map((folder) => ({
				ok: false,
				error: `No system in systems.json records into tests/${folder}.`
			}))
		);
	});

	test('missing credentials and a missing URL', async () => {
		const { recorder } = await recorderWith(`SAP_URL=https://sap.example.com\n`);
		const webgui = await recorder.startRecording({ folder: 'webgui', name: 'x' });
		expect(JSON.stringify(webgui)).toContain('SAP_USERNAME / SAP_PASSWORD missing');
		const ariba = await recorder.startRecording({ folder: 'ariba', name: 'x' });
		expect(JSON.stringify(ariba)).toContain('ARIBA_URL is not set');
	});
});

// A stand-in for the Playwright-SAP recorder's CLI: it notes its arguments and, as FAKE_RECORDER
// says, writes the spec a recording would write, exits without one, or waits to be stopped.
const FAKE_RECORDER = String.raw`
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
writeFileSync('argv.json', JSON.stringify(args));
const mode = process.env.FAKE_RECORDER;
// Before the first line: the tests stop the recorder as soon as they see it, and a SIGTERM that
// came before the handler would end the process at once.
if (mode === 'stuck') process.on('SIGTERM', () => {});
if (mode === 'hang') process.on('SIGTERM', () => process.exit(0));
const output = args[args.indexOf('-o') + 1];
// Saves when asked to stop, as a recording does.
if (mode === 'late')
	process.on('SIGTERM', () => {
		writeFileSync(output, "import { test } from '@playwright/test';\n");
		process.exit(0);
	});
// What stock codegen writes when a person signs in in its window.
const withPassword = () =>
	writeFileSync(
		output,
		[
			"import { test, expect } from '@playwright/test';",
			'',
			"test('test', async ({ page }) => {",
			"\tawait page.goto('https://sap.example.com/fiori');",
			"\tawait page.getByRole('textbox', { name: 'User' }).fill('U');",
			"\tawait page.getByRole('textbox', { name: 'Password' }).fill('typed by hand');",
			"\tawait page.getByRole('textbox', { name: 'Code' }).fill('P');",
			"\tawait page.getByRole('button', { name: 'Log On' }).click();",
			'});',
			''
		].join('\n')
	);
// Saves what was typed when asked to stop.
if (mode === 'late-password')
	process.on('SIGTERM', () => {
		withPassword();
		process.exit(0);
	});
console.log('logging in with ' + args.at(-1));
process.stderr.write('a warning without newline');
if (mode === 'save')
	writeFileSync(args[args.indexOf('-o') + 1], "import { test } from '@playwright/test';\n");
if (mode === 'password') withPassword();
// What the Playwright-SAP recorder writes for a UI5 control on a page of a WebGUI recording.
if (mode === 'locate-ui5')
	writeFileSync(
		output,
		[
			"import { test, expect } from '@playwright/test';",
			'',
			"test('test', async ({ page }) => {",
			"\tawait page.locateSID('wnd[0]/tbar[0]/okcd').fill('VA01');",
			"\tawait page.locateUI5('//ShellBar//Button').click();",
			'});',
			''
		].join('\n')
	);
if (mode === 'stuck' || mode === 'hang' || mode === 'late' || mode === 'late-password')
	setInterval(() => {}, 1000);
`;

// A stand-in for the UI5 recorder (sap-plugin/record.mjs): it notes its arguments and whether it
// was given credentials, and writes the spec to its second argument.
const FAKE_UI5_RECORDER = String.raw`
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync('argv.json', JSON.stringify(args));
console.log('password: ' + (process.env.SAP_PASSWORD || 'none'));
console.log('switches: ' + JSON.stringify([process.env.SAP_RECORD_HEADLESS, process.env.SAP_RECORD_DEBUG_PORT]));
writeFileSync(args[1], "import { test } from '../../sap-plugin';\n");
`;

type Recorder = Awaited<ReturnType<typeof recorderWith>>['recorder'];

async function installedRecorder(
	mode: 'save' | 'empty' | 'hang' | 'stuck' | 'late' | 'password' | 'late-password' | 'locate-ui5'
) {
	const made = await recorderWith(SAP);
	const pkg = join(made.packages, 'playwright-sap-recorder');
	mkdirSync(pkg, { recursive: true });
	writeFileSync(join(pkg, 'cli.js'), FAKE_RECORDER);
	mkdirSync(join(made.dir, 'recorder'), { recursive: true });
	copyFileSync(CODEGEN_WRAPPER, join(made.dir, 'recorder/codegen.cjs'));
	mkdirSync(join(made.dir, 'sap-plugin'), { recursive: true });
	writeFileSync(join(made.dir, 'sap-plugin/record.mjs'), FAKE_UI5_RECORDER);
	vi.stubEnv('FAKE_RECORDER', mode);
	return made;
}

/**
 * How long a wait for the recorder's state may take. A recording starts a stand-in recorder as a
 * process of its own, which on a busy machine took longer than vi.waitFor's default of 1 s.
 */
const WAIT_MS = 20_000;
/** The options of a group whose tests start a recording, and may wait for it more than once. */
const RECORDING = { timeout: 60_000 };

/** Resolves with the state once `done` holds for it. */
async function stateWhen(recorder: Recorder, done: (state: RecorderState) => boolean) {
	await vi.waitFor(
		() => {
			expect(done(recorder.recorderState())).toBe(true);
		},
		{ timeout: WAIT_MS }
	);
	return recorder.recorderState();
}

const ended = (state: RecorderState) => state.status !== 'recording';

describe('startRecording', RECORDING, () => {
	test('says how to install the recorder when it is missing', async () => {
		const { recorder } = await recorderWith(SAP);
		const result = await recorder.startRecording({ folder: 'webgui', name: 'x' });
		expect(JSON.stringify(result)).toContain('bun run setup');
		const fiori = await recorder.startRecording({ folder: 'fiori', name: 'x' });
		expect(JSON.stringify(fiori)).toContain('The UI5 recorder is missing');
		expect(recorder.recorderState().status).toBe('idle');
	});

	test('saves a locateUI5 step as a comment and says so in the log', async () => {
		const { dir, recorder } = await installedRecorder('locate-ui5');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.log.at(-2)).toContain('1 recorded step was left out of the test');
		expect(readFileSync(join(dir, 'tests/webgui/x.spec.ts'), 'utf8').split('\n')).toEqual([
			"import { test, expect } from '../../sap-plugin';",
			'',
			"test('test', async ({ page }) => {",
			"\tawait page.locateSID('wnd[0]/tbar[0]/okcd').fill('VA01');",
			'\t// FIXME: this step was recorded with locateUI5, a locator the SAP plugin no longer has. Write it with getByRoleUI5 or locateUI5Control, or record it again as a Fiori test.',
			"\t// await page.locateUI5('//ShellBar//Button').click();",
			'});',
			''
		]);
	});

	test('records into the surface folder and points the saved spec at the plugin', async () => {
		const { dir, recorder } = await installedRecorder('save');
		const result = await recorder.startRecording({
			folder: 'webgui',
			name: ' Create Order! '
		});
		expect(result).toEqual({ ok: true, file: 'webgui/create-order.spec.ts' });
		expect(recorder.recorderState().status).toBe('recording');

		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.log.at(-1)).toBe('Saved webgui/create-order.spec.ts');
		// The page says that this test checks nothing, and how to record a check.
		expect(state).toMatchObject({ checks: 0, recorder: 'webgui' });
		expect(readFileSync(join(dir, 'tests/webgui/create-order.spec.ts'), 'utf8')).toBe(
			"import { test } from '../../sap-plugin';\n"
		);
		expect(JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'))).toEqual([
			'codegen',
			'https://sap.example.com/fiori',
			'--target',
			'playwright-test',
			'-o',
			// Where the recorder writes; the app saves the spec from it.
			'tests/webgui/create-order.recording.ts',
			// Added by recorder/codegen.cjs inside the recorder process, not on its command line.
			'--sap-login',
			'U',
			'P'
		]);
	});

	test('a recorder that does not stop when asked is ended', async () => {
		const { recorder } = await installedRecorder('stuck');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		recorder.stopRecording(100);
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('error');
		expect(state.log).toContain('The recorder did not stop when asked and was ended.');
	});

	test('keeps the password out of the log, also in output without a final newline', async () => {
		const { recorder } = await installedRecorder('save');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		const state = await stateWhen(recorder, ended);
		expect(state.log).toContain('logging in with ***');
		expect(state.log).toContain('a warning without newline');
	});

	test('a recording that wrote no file ends as an error', async () => {
		const { recorder } = await installedRecorder('empty');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('error');
		expect(state.log.at(-1)).toBe('The recorder exited with code 0 and wrote no file.');
	});

	test('refuses a second recording and an existing file; stopping ends the recording', async () => {
		const { dir, recorder } = await installedRecorder('hang');
		mkdirSync(join(dir, 'tests/webgui'), { recursive: true });
		writeFileSync(join(dir, 'tests/webgui/taken.spec.ts'), '');
		expect(await recorder.startRecording({ folder: 'webgui', name: 'taken' })).toEqual({
			ok: false,
			error: 'webgui/taken.spec.ts already exists.'
		});

		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		expect(await recorder.startRecording({ folder: 'webgui', name: 'y' })).toEqual({
			ok: false,
			error: 'A recording is already running.'
		});
		// Stop only once the stand-in runs (and so listens for the signal).
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		recorder.stopRecording();
		expect((await stateWhen(recorder, ended)).status).toBe('error');
	});

	test('Fiori records with the UI5 recorder, which gets the password in its environment', async () => {
		const { dir, recorder } = await installedRecorder('save');
		const result = await recorder.startRecording({ folder: 'fiori', name: 'Create order' });
		expect(result).toEqual({ ok: true, file: 'fiori/create-order.spec.ts' });
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.log).toContain('password: ***');
		expect(JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'))).toEqual([
			'https://sap.example.com/fiori',
			'tests/fiori/create-order.recording.ts',
			'--name',
			'Create order',
			'--login',
			'--env',
			'SAP_URL,SAP_USERNAME,SAP_PASSWORD',
			'--url-from-env'
		]);
	});

	test('a Fiori page without login: any host, no password, saved where no sign-in is needed', async () => {
		const { dir, recorder } = await installedRecorder('save');
		vi.stubEnv('SAP_PASSWORD', 'from-the-app-environment');
		const result = await recorder.startRecording({
			folder: 'fiori',
			name: 'Cart demo',
			url: 'https://ui5.example.com/cart/index.html',
			noLogin: true
		});
		expect(result).toEqual({ ok: true, file: 'fiori/demokit/cart-demo.spec.ts' });
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.log).toContain('password: none');
		expect(JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'))).toEqual([
			'https://ui5.example.com/cart/index.html',
			'tests/fiori/demokit/cart-demo.recording.ts',
			'--name',
			'Cart demo',
			'--env',
			'SAP_URL,SAP_USERNAME,SAP_PASSWORD'
		]);
	});
});

describe('a recording on a shared app', RECORDING, () => {
	const ANNA = { id: 'u1', name: 'Anna' };

	test('is stopped only by who started it or an admin', async () => {
		const { recorder } = await installedRecorder('hang');
		// Nothing records: nothing to refuse.
		expect(recorder.mayStopRecording({ id: 'u2', role: 'member' })).toBe(true);
		await recorder.startRecording({ folder: 'webgui', name: 'x', by: ANNA });
		expect(recorder.recorderState().startedBy).toBe('Anna');
		expect(recorder.mayStopRecording({ id: 'u2', role: 'member' })).toBe(false);
		expect(recorder.mayStopRecording()).toBe(false);
		expect(recorder.mayStopRecording({ id: 'u2', role: 'admin' })).toBe(true);
		expect(recorder.mayStopRecording({ id: 'u1', role: 'member' })).toBe(true);
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		recorder.stopRecording();
		await stateWhen(recorder, ended);
		// Ended: the next recording is whoever starts it.
		expect(recorder.mayStopRecording({ id: 'u2', role: 'member' })).toBe(true);
	});

	test('is known to the module evaluated again: who may stop it, no second one, and its stop ends it', async () => {
		const { recorder } = await installedRecorder('hang');
		await recorder.startRecording({ folder: 'webgui', name: 'x', by: ANNA });
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		// What the dev server does when a file this module imports changes.
		vi.resetModules();
		const again: Recorder = await import('./recorder.js');
		expect(again.recorderState()).toMatchObject({ status: 'recording', startedBy: 'Anna' });
		expect(again.mayStopRecording({ id: 'u2', role: 'member' })).toBe(false);
		expect(await again.startRecording({ folder: 'webgui', name: 'y' })).toEqual({
			ok: false,
			error: 'A recording is already running.'
		});
		again.stopRecording();
		await stateWhen(again, ended);
	});

	test('with sign-in off has no owner', async () => {
		const { recorder } = await installedRecorder('hang');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		expect(recorder.recorderState().startedBy).toBeUndefined();
		expect(recorder.mayStopRecording()).toBe(true);
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		recorder.stopRecording();
		await stateWhen(recorder, ended);
	});

	test('is stopped at its time limit and saves what it has', async () => {
		const { dir, recorder } = await installedRecorder('late');
		// The limit counts on a fake clock, and is reached only once the stand-in listens for the
		// stop (before its first line), however slowly it started. vi.waitFor moves the fake clock
		// on by its interval at each try, far less than the limit in the time it may wait.
		const limitMs = 10 * 60_000;
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			await recorder.startRecording({ folder: 'webgui', name: 'x' }, limitMs);
			await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
			expect(ended(recorder.recorderState())).toBe(false);
			vi.advanceTimersByTime(limitMs);
		} finally {
			vi.useRealTimers();
		}
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.log).toContain('The recording reached its limit of 10 minutes and was stopped.');
		expect(existsSync(join(dir, 'tests/webgui/x.spec.ts'))).toBe(true);
	});

	test('leaves a file that appeared under its name during the recording', async () => {
		const { dir, recorder } = await installedRecorder('late');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		const taken = join(dir, 'tests/webgui/x.spec.ts');
		writeFileSync(taken, '// written by someone else\n');
		recorder.stopRecording();
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.file).toBe('webgui/x-2.spec.ts');
		expect(state.log.slice(-2)).toEqual([
			'webgui/x.spec.ts appeared during the recording and was left as it is.',
			'Saved webgui/x-2.spec.ts'
		]);
		expect(readFileSync(taken, 'utf8')).toBe('// written by someone else\n');
		expect(readFileSync(join(dir, 'tests/webgui/x-2.spec.ts'), 'utf8')).toBe(
			"import { test } from '../../sap-plugin';\n"
		);
		// Nothing of the recording is left next to the specs.
		expect(existsSync(join(dir, 'tests/webgui/x.recording.ts'))).toBe(false);
	});

	test("does not pass on the switches of the UI5 recorder's own checks", async () => {
		const { recorder } = await installedRecorder('save');
		vi.stubEnv('SAP_RECORD_HEADLESS', '1');
		vi.stubEnv('SAP_RECORD_DEBUG_PORT', '9222');
		await recorder.startRecording({ folder: 'fiori', name: 'x' });
		const state = await stateWhen(recorder, ended);
		expect(state.log).toContain('switches: ["",""]');
	});

	test('keeps a password typed in the recording window out of the saved test', async () => {
		const { dir, recorder } = await installedRecorder('password');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('saved');
		expect(state.log.at(-2)).toContain('What was typed into a password field during the recording');
		const spec = readFileSync(join(dir, 'tests/webgui/x.spec.ts'), 'utf8');
		expect(spec).not.toContain('typed by hand');
		expect(spec.split('\n')).toEqual([
			// No fillSecret import: neither field is a password field for certain, so no step calls it.
			"import { test, expect } from '../../sap-plugin';",
			'',
			"test('test', async ({ page }) => {",
			"\tawait page.goto('https://sap.example.com/fiori');",
			"\tawait page.getByRole('textbox', { name: 'User' }).fill('U');",
			'\t// FIXME: what was typed into this field was not recorded, because the field is named like a password field. If it is a password field, use the next line and set RECORDED_PASSWORD; if not, type its value with fill().',
			"\t// await fillSecret(page.getByRole('textbox', { name: 'Password' }), process.env.RECORDED_PASSWORD!);",
			// Not a field named like a password, but the password of the settings was typed into it.
			'\t// FIXME: a password of the settings was typed into this field, which is not named like a password field, and was not recorded. If it is a password field, use the next line and set RECORDED_PASSWORD; if not, type its value with fill().',
			"\t// await fillSecret(page.getByRole('textbox', { name: 'Code' }), process.env.RECORDED_PASSWORD!);",
			"\tawait page.getByRole('button', { name: 'Log On' }).click();",
			'});',
			''
		]);
	});
});

describe('a recording that could not be saved or was left behind', RECORDING, () => {
	test('stays without the typed password when the spec cannot be saved', async () => {
		const { dir, recorder } = await installedRecorder('late-password');
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		await stateWhen(recorder, (state) => state.log.includes('logging in with ***'));
		// Every name the spec could take is taken, so saving fails.
		writeFileSync(join(dir, 'tests/webgui/x.spec.ts'), '');
		for (let n = 2; n <= 50; n++) writeFileSync(join(dir, `tests/webgui/x-${n}.spec.ts`), '');
		recorder.stopRecording();
		const state = await stateWhen(recorder, ended);
		expect(state.status).toBe('error');
		expect(state.log.at(-1)).toContain('It is in webgui/x.recording.ts, without typed passwords.');
		const left = readFileSync(join(dir, 'tests/webgui/x.recording.ts'), 'utf8');
		expect(left).not.toContain('typed by hand');
		expect(left).toContain("{ name: 'User' }).fill('U')");
	});

	test('the next recording takes typed passwords out of what an earlier one left', async () => {
		const { dir, recorder } = await installedRecorder('save');
		// As a recorder leaves it whose app went away before it could save.
		mkdirSync(join(dir, 'tests/fiori/demokit'), { recursive: true });
		const left = join(dir, 'tests/fiori/demokit/old.recording.ts');
		writeFileSync(
			left,
			`import { test } from '@playwright/test';\n\tawait page.getByLabel('Order').fill('4711');\n\tawait page.locator('input[type="password"]').fill('typed by hand');\n\tawait page.getByLabel('Code').fill('P');\n`
		);
		await recorder.startRecording({ folder: 'webgui', name: 'x' });
		await stateWhen(recorder, ended);
		const cleaned = readFileSync(left, 'utf8');
		expect(cleaned).not.toContain('typed by hand');
		expect(cleaned).not.toContain("fill('P')");
		expect(cleaned).toContain("fill('4711')");
	});
});

describe('withoutTypedPasswords', () => {
	const NAMED =
		'what was typed into this field was not recorded, because the field is named like a password field';
	const KNOWN =
		'a password of the settings was typed into this field, which is not named like a password field, and was not recorded';
	const HINT =
		'If it is a password field, use the next line and set RECORDED_PASSWORD; if not, type its value with fill().';

	test('a field of type password gets a fillSecret step, whatever was typed', async () => {
		const { recorder } = await recorderWith(SAP);
		const locator = `page.locator('input[type="password"]')`;
		for (const how of ['fill', 'type', 'pressSequentially'])
			expect(
				recorder.withoutTypedPasswords(
					`import { test } from '@playwright/test';\n\tawait ${locator}.${how}('it\\'s secret');\n`
				)
			).toBe(
				`import { test, fillSecret } from '@playwright/test';\n` +
					`\t// FIXME: a password was typed here. It was not recorded: set RECORDED_PASSWORD or name the variable that holds it.\n` +
					`\tawait fillSecret(${locator}, process.env.RECORDED_PASSWORD!);\n`
			);
	});

	test('a field only named like a password field loses the value and gets a comment, not a step that cannot pass', async () => {
		const { recorder } = await recorderWith(SAP);
		for (const locator of [
			`page.getByLabel('Password')`,
			`page.getByPlaceholder('Kennwort')`,
			`page.locator('#j_password')`,
			`page.locator('iframe').contentFrame().getByRole('textbox', { name: 'New Passcode' })`,
			`page.locator('#pwd')`,
			`page.locator('#newPasswort')`,
			`page.locatorSAP('wnd[0]/usr/pwdRSYST-BCODE')`
		]) {
			expect(
				recorder.withoutTypedPasswords(
					`import { test } from '@playwright/test';\n\tawait ${locator}.fill('it\\'s secret');\n`
				)
			).toBe(
				// No import either: nothing calls fillSecret.
				`import { test } from '@playwright/test';\n` +
					`\t// FIXME: ${NAMED}. ${HINT}\n` +
					`\t// await fillSecret(${locator}, process.env.RECORDED_PASSWORD!);\n`
			);
		}
	});

	test('leaves other fields and specs without a password as they are', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec =
			`import { test } from '@playwright/test';\n` +
			`\tawait page.getByLabel('Order').fill('4711');\n` +
			`\tawait page.getByRole('button', { name: 'Reset password' }).click();\n` +
			// "pass" and "secret" inside other words name no password field.
			`\tawait page.getByLabel('Passenger name').fill('Ada Lovelace');\n` +
			`\tawait page.getByLabel('Passport number').fill('X1234567');\n` +
			`\tawait page.locatorSAP('wnd[0]/usr/txtSBOOK-PASSNAME').fill('Lovelace');\n` +
			`\tawait page.getByLabel('Secretary').fill('Grace');\n` +
			`\tawait page.getByLabel('Compass heading').fill('270');\n`;
		expect(recorder.withoutTypedPasswords(spec, ['P'])).toBe(spec);
	});

	test('a known password typed into any field leaves a comment, also with characters codegen escapes', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec = `import { test } from '@playwright/test';\n\tawait page.getByLabel('Code').fill('a\\'b\\\\c');\n`;
		expect(recorder.withoutTypedPasswords(spec, ['', "a'b\\c"])).toBe(
			`import { test } from '@playwright/test';\n` +
				`\t// FIXME: ${KNOWN}. ${HINT}\n` +
				`\t// await fillSecret(page.getByLabel('Code'), process.env.RECORDED_PASSWORD!);\n`
		);
	});

	test('a known password does not survive in a statement the formatter wrapped', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec =
			`import { test } from '../../sap-plugin';\n` +
			`\tawait page.getByRoleUI5('Button', { text: 'Go' }).click();\n` +
			`\tawait page\n` +
			`\t\t.getByRoleUI5('Input', { labelFor: { text: 'A rather long label of a text field' } })\n` +
			`\t\t.fill('S3cret!Pass');\n` +
			`\tawait page.getByRoleUI5('Button', { text: 'Save' }).click();\n`;
		const without = recorder.withoutTypedPasswords(spec, ['S3cret!Pass']);
		expect(without).not.toContain('S3cret!Pass');
		expect(without).toBe(
			`import { test } from '../../sap-plugin';\n` +
				`\tawait page.getByRoleUI5('Button', { text: 'Go' }).click();\n` +
				`\t// FIXME: ${KNOWN}. ${HINT}\n` +
				`\t// await fillSecret(page.getByRoleUI5('Input', { labelFor: { text: 'A rather long label of a text field' } }), process.env.RECORDED_PASSWORD!);\n` +
				`\tawait page.getByRoleUI5('Button', { text: 'Save' }).click();\n`
		);
	});

	test('a known password does not survive in any other statement either', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec =
			`import { test } from '@playwright/test';\n` +
			`\tawait page.goto('https://sap.example.com/login?pw=S3cret!Pass');\n` +
			`\tawait page.keyboard.insertText("S3cret!Pass");\n` +
			`\tawait page.getByLabel('Note').press('P');\n`;
		const without = recorder.withoutTypedPasswords(spec, ['S3cret!Pass', 'P']);
		expect(without).toBe(
			`import { test } from '@playwright/test';\n` +
				`\tawait page.goto('https://sap.example.com/login?pw=***');\n` +
				`\tawait page.keyboard.insertText('***');\n` +
				// A short password is only taken out as a whole text, or "P" would go from every word.
				`\tawait page.getByLabel('Note').press('***');\n`
		);
	});
});

// A login in an address, put together here so that no line of this file holds one.
const withLogin = (login: string) => `https://${login}@sap.example.com/app`;

describe('withoutTypedPasswords, beyond English and German and beyond whole texts', () => {
	const NAMED =
		'what was typed into this field was not recorded, because the field is named like a password field';

	test('a password field labelled in another language, or as a PIN or passphrase, loses the value', async () => {
		const { recorder } = await recorderWith(SAP);
		for (const locator of [
			`page.getByRole('textbox', { name: 'Mot de passe' })`,
			`page.getByLabel('Contraseña')`,
			`page.getByLabel('Senha')`,
			`page.getByLabel('Wachtwoord')`,
			`page.getByPlaceholder('Lösenord')`,
			`page.getByLabel('Пароль')`,
			`page.getByLabel('密码')`,
			`page.getByLabel('Passphrase')`,
			`page.getByLabel('PIN')`,
			`page.getByLabel('Client secret')`
		]) {
			const without = recorder.withoutTypedPasswords(
				`import { test } from '@playwright/test';\n\tawait ${locator}.fill('typed by hand');\n`
			);
			expect(without).not.toContain('typed by hand');
			expect(without).toContain(`// FIXME: ${NAMED}.`);
			expect(without).toContain(`// await fillSecret(${locator}, `);
		}
	});

	test('a short password of the settings goes from an address that holds it, not from words that contain it', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec =
			`import { test } from '@playwright/test';\n` +
			`\tawait page.goto('${withLogin('user:pw1')}');\n` +
			`\tawait page.goto('https://sap.example.com/login?user=u&pass=pw1#start');\n` +
			`\tawait page.goto('https://sap.example.com/login?pass=a%26b');\n` +
			`\tawait page.goto('https://sap.example.com/pw1/list?view=pw12');\n`;
		expect(recorder.withoutTypedPasswords(spec, ['pw1', 'a&b'])).toBe(
			`import { test } from '@playwright/test';\n` +
				`\tawait page.goto('${withLogin('user:***')}');\n` +
				`\tawait page.goto('https://sap.example.com/login?user=u&pass=***#start');\n` +
				`\tawait page.goto('https://sap.example.com/login?pass=***');\n` +
				// Part of a path or of a longer value: an ordinary text, as far as anyone can tell.
				`\tawait page.goto('https://sap.example.com/pw1/list?view=pw12');\n`
		);
	});

	test('a password that is an ordinary word stays in locators and in the inserted comment', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec =
			`import { test, expect } from '@playwright/test';\n` +
			`\tawait page.locator('input[type="password"]').fill('password');\n` +
			`\tawait page.getByLabel('Note').fill('password');\n` +
			`\tawait expect(page.getByText('Your password has expired')).toBeVisible();\n` +
			`\tawait page.getByRole('link', { name: 'Forgot password?' }).click();\n` +
			`\tawait page.goto('https://sap.example.com/?next=password');\n` +
			`\tawait expect(page).toHaveURL(/password'reset/);\n`;
		expect(recorder.withoutTypedPasswords(spec, ['password'])).toBe(
			`import { test, expect, fillSecret } from '@playwright/test';\n` +
				`\t// FIXME: a password was typed here. It was not recorded: set RECORDED_PASSWORD or name the variable that holds it.\n` +
				`\tawait fillSecret(page.locator('input[type="password"]'), process.env.RECORDED_PASSWORD!);\n` +
				`\t// FIXME: a password of the settings was typed into this field, which is not named like a password field, and was not recorded. If it is a password field, use the next line and set RECORDED_PASSWORD; if not, type its value with fill().\n` +
				`\t// await fillSecret(page.getByLabel('Note'), process.env.RECORDED_PASSWORD!);\n` +
				`\tawait expect(page.getByText('Your password has expired')).toBeVisible();\n` +
				`\tawait page.getByRole('link', { name: 'Forgot password?' }).click();\n` +
				// What a call passes still loses it.
				`\tawait page.goto('https://sap.example.com/?next=***');\n` +
				`\tawait expect(page).toHaveURL(/password'reset/);\n`
		);
	});
});

describe('withoutLocateUI5', () => {
	test('turns a step on locateUI5 into a comment under a FIXME and keeps the others', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec = [
			"test('test', async ({ page }) => {",
			"  await page.locateSID('wnd[0]/tbar[0]/okcd').fill('VA01');",
			"  await page.locateUI5('//ShellBar//Button').click();",
			'  await expect(',
			"    page.locateUI5('//ToolPage//SideNavigation')",
			'  ).toBeVisible();',
			"  await page.locateUI5('//X').click({",
			"    button: 'right'",
			'  });',
			"  await page.locateSID('wnd[0]/tbar[1]/btn[8]').click();",
			'});'
		].join('\n');
		const fixme =
			'  // FIXME: this step was recorded with locateUI5, a locator the SAP plugin no longer has. Write it with getByRoleUI5 or locateUI5Control, or record it again as a Fiori test.';
		expect(recorder.withoutLocateUI5(spec)).toBe(
			[
				"test('test', async ({ page }) => {",
				"  await page.locateSID('wnd[0]/tbar[0]/okcd').fill('VA01');",
				fixme,
				"  // await page.locateUI5('//ShellBar//Button').click();",
				fixme,
				'  // await expect(',
				"  //   page.locateUI5('//ToolPage//SideNavigation')",
				'  // ).toBeVisible();',
				fixme,
				"  // await page.locateUI5('//X').click({",
				"  //   button: 'right'",
				'  // });',
				"  await page.locateSID('wnd[0]/tbar[1]/btn[8]').click();",
				'});'
			].join('\n')
		);
	});

	test('leaves a spec without locateUI5, and one already rewritten, as it is', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec = "  await page.locateUI5Control({ id: 'a' }).click();\n";
		expect(recorder.withoutLocateUI5(spec)).toBe(spec);
		const once = recorder.withoutLocateUI5("  await page.locateUI5('//A').click();\n");
		expect(recorder.withoutLocateUI5(once)).toBe(once);
	});
});

/** A recorded step on a locateUI5 field whose typed text holds `between` and then code. */
const TYPED_STEP = "await page.locateUI5('//Input').fill('x|globalThis.RAN = 1; //');";
const typedWith = (between: string) => TYPED_STEP.replace('|', between);

describe('withoutLocateUI5 and line breaks other than a newline', () => {
	const FIXME =
		'// FIXME: this step was recorded with locateUI5, a locator the SAP plugin no longer has. Write it with getByRoleUI5 or locateUI5Control, or record it again as a Fiori test.';

	test.each([
		['U+2028', '\u2028', String.raw`\u2028`],
		['U+2029', '\u2029', String.raw`\u2029`]
	])('%s in a typed text does not end the comment', async (_name, separator, escaped) => {
		const { recorder } = await recorderWith(SAP);
		const without = recorder.withoutLocateUI5(`${typedWith(separator)}\nawait page.click('b');\n`);
		expect(without).toBe(`${FIXME}\n// ${typedWith(escaped)}\nawait page.click('b');\n`);
	});

	test('one in an earlier step does not move the comment to another step', async () => {
		const { recorder } = await recorderWith(SAP);
		const earlier = "await page.fill('a', 'x\u2028y');";
		expect(
			recorder.withoutLocateUI5(
				`${earlier}\nawait page.locateUI5('//A').click();\nawait page.click('b');\n`
			)
		).toBe(
			`${earlier}\n${FIXME}\n// await page.locateUI5('//A').click();\nawait page.click('b');\n`
		);
	});

	test('a statement around another one is one comment, and a second statement on the line stays', async () => {
		const { recorder } = await recorderWith(SAP);
		expect(
			recorder.withoutLocateUI5(
				[
					"if (await page.locateUI5('//A').isVisible()) {",
					"  await page.locateUI5('//A').click();",
					'}',
					"await page.locateUI5('//B').click(); await page.click('c');",
					''
				].join('\n')
			)
		).toBe(
			[
				FIXME,
				"// if (await page.locateUI5('//A').isVisible()) {",
				"//   await page.locateUI5('//A').click();",
				'// }',
				FIXME,
				"// await page.locateUI5('//B').click();",
				" await page.click('c');",
				''
			].join('\n')
		);
	});

	test('takes the fillSecret import with it when its only step became a comment', async () => {
		const { recorder } = await recorderWith(SAP);
		const typed = recorder.withoutTypedPasswords(
			"import { test } from '@playwright/test';\nawait page.locateUI5('//Input[@type=\"password\"]').fill('x');\n"
		);
		expect(typed).toContain('import { test, fillSecret } from');
		const without = recorder.withoutLocateUI5(typed);
		expect(without).toContain("import { test } from '@playwright/test';");
		expect(without).not.toMatch(/^await fillSecret/m);
	});
});

describe('withoutTypedPasswords and line breaks other than a newline', () => {
	test('U+2028 in the name of a field does not end the comment with its step', async () => {
		const { recorder } = await recorderWith(SAP);
		const without = recorder.withoutTypedPasswords(
			"\tawait page.getByLabel('Password\u2028globalThis.RAN = 1; //').fill('x');\n"
		);
		expect(without).not.toContain('\u2028');
		expect(without).toContain(String.raw`getByLabel('Password\u2028globalThis.RAN = 1; //')`);
	});
});

describe('locateUI5Note', () => {
	test('says how many steps were left out, and nothing when none was', async () => {
		const { recorder } = await recorderWith(SAP);
		const one = "  await page.locateUI5('//A').click();\n";
		const kept = "  await page.locateSID('wnd[0]').click();\n";
		expect(recorder.locateUI5Note(kept, recorder.withoutLocateUI5(kept))).toEqual([]);
		expect(recorder.locateUI5Note(one, recorder.withoutLocateUI5(one))).toEqual([
			expect.stringContaining('1 recorded step was left out of the test')
		]);
		expect(recorder.locateUI5Note(one + one, recorder.withoutLocateUI5(one + one))).toEqual([
			expect.stringContaining('2 recorded steps were left out of the test')
		]);
	});
});

describe('countChecks', () => {
	test('counts the checks of a recording, not the word in an import or a comment', async () => {
		const { recorder } = await recorderWith(SAP);
		const spec = [
			"import { test, expect } from '../../sap-plugin';",
			"test('order', async ({ page }) => {",
			"\tawait page.getByRole('button', { name: 'Save' }).click();",
			"\t// await expect(page.getByText('old')).toBeVisible();",
			"\tawait expect(page.getByText('Order 4711 saved')).toBeVisible();",
			"\tawait expect.soft(page.getByLabel('Status')).toHaveValue('Open');",
			'\t/* expect(1).toBe(1) */',
			// A glob in a string is no comment: the check after it counts.
			"\tawait page.waitForURL('**/*');",
			"\tawait expect(page).toHaveTitle('Orders');",
			"\tawait page.goto('https://sap.example.com/*/');",
			'});'
		].join('\n');
		expect(recorder.countChecks(spec)).toBe(3);
		expect(recorder.countChecks("import { test, expect } from '../../sap-plugin';\n")).toBe(0);
	});
});

describe('typedNote', () => {
	test('asks to check what a web recording types, and only that', async () => {
		const { recorder } = await recorderWith(SAP);
		const typing = `\tawait page.getByLabel('Jelszó').fill('x');\n`;
		expect(recorder.typedNote('web', typing)).toEqual([
			expect.stringContaining('the password may still be in the test')
		]);
		expect(recorder.typedNote('web', `\tawait page.getByRole('button').click();\n`)).toEqual([]);
		expect(recorder.typedNote('ui5', typing)).toEqual([]);
		expect(recorder.typedNote('webgui', typing)).toEqual([]);
	});
});

describe('recorderInvocation', () => {
	const env = { SAP_URL: 'https://sap.example.com/fiori', SAP_USERNAME: 'U', SAP_PASSWORD: 'P' };

	test('Fiori records with the UI5 recorder and keeps the password out of the arguments', async () => {
		const { dir, recorder, systems, system } = await recorderWith(SAP);
		const invocation = recorder.recorderInvocation(
			{ recorder: 'ui5', name: ' Create order ' },
			system('sap'),
			systems,
			'fiori/create-order.spec.ts',
			env.SAP_URL,
			env
		);
		expect(invocation.args).toEqual([
			join(dir, 'sap-plugin', 'record.mjs'),
			env.SAP_URL,
			'tests/fiori/create-order.spec.ts',
			'--name',
			'Create order',
			'--login',
			'--env',
			'SAP_URL,SAP_USERNAME,SAP_PASSWORD',
			'--url-from-env'
		]);
		expect(invocation.env).toEqual({ ...BLANK, SAP_USERNAME: 'U', SAP_PASSWORD: 'P' });
		expect(invocation.needs.path).toBe(join(dir, 'sap-plugin', 'record.mjs'));
	});

	test('a start page other than SAP_URL is written into the spec as it is', async () => {
		const { recorder, systems, system } = await recorderWith(SAP);
		const { args } = recorder.recorderInvocation(
			{ recorder: 'ui5', name: 'x' },
			system('sap'),
			systems,
			'fiori/x.spec.ts',
			'https://sap.example.com/fiori#Shell-home',
			env
		);
		expect(args).not.toContain('--url-from-env');
	});

	test('without login the recorder gets no login flag and no credentials', async () => {
		const { recorder, systems, system } = await recorderWith(SAP);
		const invocation = recorder.recorderInvocation(
			{ recorder: 'ui5', name: 'cart', noLogin: true },
			system('sap'),
			systems,
			'fiori/cart.spec.ts',
			'https://ui5.example.com/cart/index.html',
			env
		);
		expect(invocation.args).not.toContain('--login');
		expect(invocation.args).not.toContain('P');
		expect(invocation.env).toEqual(BLANK);
	});

	test('WebGUI records with the Playwright-SAP recorder, the password not on its command line', async () => {
		const { dir, packages, recorder, systems, system } = await recorderWith(SAP);
		const fork = join(packages, 'playwright-sap-recorder');
		const webgui = recorder.recorderInvocation(
			{ recorder: 'webgui', name: 'x' },
			system('sap'),
			systems,
			'webgui/x.spec.ts',
			env.SAP_URL,
			env
		);
		expect(webgui.args).toEqual([
			join(dir, 'recorder', 'codegen.cjs'),
			'codegen',
			env.SAP_URL,
			'--target',
			'playwright-test',
			'-o',
			'tests/webgui/x.spec.ts',
			'--sap-login-from-env'
		]);
		expect(webgui.env).toEqual({ ...BLANK, SAP_USERNAME: 'U', SAP_PASSWORD: 'P' });
		expect(webgui.needs.path).toBe(fork);
		const ariba = recorder.recorderInvocation(
			{ recorder: 'web', name: 'x' },
			system('ariba'),
			systems,
			'ariba/x.spec.ts',
			'https://ariba.example.com',
			{ ...env, ARIBA_USER: 'A', ARIBA_PASS: 'AP' }
		);
		// Ariba records with stock Playwright's codegen, not the fork.
		expect(ariba.args).toEqual([
			join(packages, '@playwright', 'test', 'cli.js'),
			'codegen',
			'https://ariba.example.com',
			'--target',
			'playwright-test',
			'-o',
			'tests/ariba/x.spec.ts'
		]);
		expect(ariba.needs.path).toBe(join(packages, '@playwright', 'test'));
		// A person signs in to Ariba: its recorder gets no password, not even Ariba's.
		expect(ariba.env).toEqual(BLANK);
		expect(ariba.session).toBeUndefined();
	});

	test("Ariba's recording starts from the session the last test run saved", async () => {
		const { dir, recorder, systems, system } = await recorderWith(SAP);
		const record = (start = 'https://ariba.example.com/Buyer/Main') =>
			recorder.recorderInvocation(
				{ recorder: 'web', name: 'x' },
				system('ariba'),
				systems,
				'ariba/x.spec.ts',
				start,
				{ ...env, ARIBA_URL: 'https://ariba.example.com/' }
			);
		const file = join(dir, '.auth', 'ariba-session.json');
		mkdirSync(join(dir, '.auth'));
		// A failed or skipped sign-in leaves an empty session: the recording starts signed out.
		writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
		expect(record().args).not.toContain('--load-storage');
		writeFileSync(
			file,
			JSON.stringify({
				cookies: [{ name: 'session', value: 'v', domain: 'ariba.example.com' }],
				origins: []
			})
		);
		const signedIn = record();
		expect(signedIn.args.slice(-2)).toEqual(['--load-storage', file]);
		expect(signedIn.session).toBe(file);
		// Only the session, still no password.
		expect(signedIn.env).toEqual(BLANK);
		// A start page elsewhere opens signed out: the session would be a page's of anyone's choosing.
		for (const start of ['https://attacker.example/', 'http://ariba.example.com/'])
			expect(record(start).args).not.toContain('--load-storage');
		// Another system's session is not Ariba's.
		renameSync(file, join(dir, '.auth', 'sap-session.json'));
		expect(record().args).not.toContain('--load-storage');
	});

	test('a recording started from a session keeps no path to it', async () => {
		const { recorder } = await recorderWith(SAP);
		// What Playwright 1.63's codegen writes with --load-storage.
		const recorded = [
			"import { test, expect } from '@playwright/test';",
			'',
			'test.use({',
			"  storageState: '/Users/someone/sap-test/sap-tests/.auth/ariba-session.json'",
			'});',
			'',
			"test('test', async ({ page }) => {",
			"  await page.goto('https://ariba.example.com/');",
			'});',
			''
		].join('\n');
		const saved = recorder.withoutRecordedSession(recorded);
		expect(saved).not.toContain('storageState');
		expect(saved).not.toContain('test.use');
		expect(saved).toBe(
			[
				"import { test, expect } from '@playwright/test';",
				'',
				"test('test', async ({ page }) => {",
				"  await page.goto('https://ariba.example.com/');",
				'});',
				''
			].join('\n')
		);
		// Other options stay.
		expect(
			recorder.withoutRecordedSession(
				"test.use({\n  storageState: '/x/s.json',\n  viewport: {\n    height: 720,\n    width: 1280\n  }\n});\n"
			)
		).toBe('test.use({\n  viewport: {\n    height: 720,\n    width: 1280\n  }\n});\n');
		// A spec without one is left as it is.
		expect(recorder.withoutRecordedSession(saved)).toBe(saved);
	});

	test('the SAP recorders accept a self-signed certificate on the host of SAP_SELF_SIGNED_HOST only', async () => {
		const { recorder, systems, system } = await recorderWith(SAP);
		// A trial appliance reached by its IP address: a host with a public name gets no exception.
		const trial = {
			...env,
			SAP_URL: 'https://203.0.113.10:44301/fiori',
			SAP_SELF_SIGNED_HOST: '203.0.113.10'
		};
		const args = (
			kind: 'ui5' | 'webgui' | 'web',
			id: string,
			url: string,
			settings: Record<string, string>
		) =>
			recorder.recorderInvocation(
				{ recorder: kind, name: 'x' },
				system(id),
				systems,
				'x/x.spec.ts',
				url,
				settings
			).args;
		expect(args('ui5', 'sap', trial.SAP_URL, trial)).toContain('--ignore-https-errors');
		const webgui = args('webgui', 'sap', trial.SAP_URL, trial);
		// Before the login flag, which the recorder replaces with --sap-login at the very end.
		expect(webgui.slice(-2)).toEqual(['--ignore-https-errors', '--sap-login-from-env']);
		// Not without the setting, not for another host, not for a person's sign-in (Ariba).
		expect(args('webgui', 'sap', env.SAP_URL, env)).not.toContain('--ignore-https-errors');
		expect(args('ui5', 'sap', 'https://other.example.com/fiori', trial)).not.toContain(
			'--ignore-https-errors'
		);
		expect(
			args('ui5', 'sap', env.SAP_URL, { ...env, SAP_SELF_SIGNED_HOST: 'SAP.example.com' })
		).not.toContain('--ignore-https-errors');
		expect(
			args('web', 'ariba', 'https://198.51.100.7', {
				...trial,
				SAP_SELF_SIGNED_HOST: '198.51.100.7'
			})
		).not.toContain('--ignore-https-errors');
	});

	test('another SAP system records with its own settings, and the spec reads them by name', async () => {
		const { recorder, systems, system } = await recorderWith(SAP, OTHER_SYSTEMS);
		const settings = {
			...env,
			EWM_URL: 'https://ewm.example.com/fiori',
			EWM_USER: 'E',
			EWM_PASSWORD: 'EP'
		};
		const fiori = recorder.recorderInvocation(
			{ recorder: 'ui5', name: 'x' },
			system('ewm'),
			systems,
			'ewm/fiori/x.spec.ts',
			settings.EWM_URL,
			settings
		);
		expect(fiori.args.slice(-3)).toEqual([
			'--env',
			'EWM_URL,EWM_USER,EWM_PASSWORD',
			'--url-from-env'
		]);
		expect(fiori.env).toEqual({
			SAP_USERNAME: '',
			SAP_PASSWORD: '',
			EWM_USER: 'E',
			EWM_PASSWORD: 'EP',
			SF_USER: '',
			SF_PASSWORD: '',
			SAP_API_USERNAME: '',
			SAP_API_PASSWORD: ''
		});
		// The Playwright-SAP recorder reads the login as SAP_USERNAME and SAP_PASSWORD.
		const webgui = recorder.recorderInvocation(
			{ recorder: 'webgui', name: 'x' },
			system('ewm'),
			systems,
			'ewm/webgui/x.spec.ts',
			settings.EWM_URL,
			settings
		);
		expect(webgui.env).toMatchObject({ SAP_USERNAME: 'E', SAP_PASSWORD: 'EP', EWM_PASSWORD: '' });
	});
});

/** A systems.json with a second SAP system and a cloud system that signs in through IAS. */
const OTHER_SYSTEMS = JSON.stringify({
	systems: [
		{
			id: 'sap',
			title: 'SAP test system',
			signIn: { method: 'sapLogin' },
			env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
			tests: ['fiori', 'webgui']
		},
		{
			id: 'ewm',
			title: 'Decentral EWM',
			signIn: { method: 'sapLogin' },
			env: { url: 'EWM_URL', user: 'EWM_USER', password: 'EWM_PASSWORD' },
			tests: ['ewm/fiori', 'ewm/webgui']
		},
		{
			id: 'sf',
			title: 'SuccessFactors',
			signIn: { method: 'ias' },
			env: { url: 'SF_URL', user: 'SF_USER', password: 'SF_PASSWORD' },
			tests: ['successfactors']
		}
	]
});

describe('startRecording for systems.json', RECORDING, () => {
	test('records into the folder of the system it is asked for, signed in with its login', async () => {
		const made = await recorderWith(
			`${SAP}EWM_URL=https://ewm.example.com/fiori\nEWM_USER=E\nEWM_PASSWORD=EP\nSF_URL=https://sf.example.com\n`,
			OTHER_SYSTEMS
		);
		mkdirSync(join(made.dir, 'sap-plugin'), { recursive: true });
		writeFileSync(join(made.dir, 'sap-plugin/record.mjs'), FAKE_UI5_RECORDER);
		const result = await made.recorder.startRecording({ folder: 'ewm/fiori', name: 'Putaway' });
		expect(result).toEqual({ ok: true, file: 'ewm/fiori/putaway.spec.ts' });
		await stateWhen(made.recorder, ended);
		expect(JSON.parse(readFileSync(join(made.dir, 'argv.json'), 'utf8'))).toContain(
			'EWM_URL,EWM_USER,EWM_PASSWORD'
		);
		// The login is checked against the system's own address.
		expect(
			JSON.stringify(
				await made.recorder.startRecording({
					folder: 'ewm/webgui',
					name: 'x',
					url: 'https://sap.example.com/fiori'
				})
			)
		).toContain('same host as EWM_URL');
		// A system that does not sign in with SAP's login needs only its address.
		const sf = await made.recorder.startRecording({ folder: 'successfactors', name: 'x' });
		expect(JSON.stringify(sf)).toContain('bun run setup');
	});
});

describe('withPluginImport', () => {
	test('points a recorded spec at sap-plugin, relative to its folder', async () => {
		const { dir, recorder } = await recorderWith(SAP);
		const recorded = `import { test, expect } from '@playwright/test';\n\ntest('test', async ({ page }) => {\n  await page.getByRoleUI5('Button', { text: 'Save' }).click();\n});\n`;
		const spec = join(dir, 'tests', 'fiori', 'create-order.spec.ts');
		expect(recorder.withPluginImport(recorded, spec)).toBe(
			recorded.replace(`'@playwright/test'`, `'../../sap-plugin'`)
		);
	});
});
