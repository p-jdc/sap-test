// Records a UI5 (or WebGUI) flow by hand on stock Playwright:
//   node sap-plugin/record.mjs <url> [tests/<folder>/<name>.spec.ts] [options]
//     --name <title>          title of the recorded test
//     --login                 log in first with SAP_USERNAME / SAP_PASSWORD from the environment;
//                             the spec then starts with page.SAPLogin and reads them the same way
//     --url-from-env          <url> is the configured SAP_URL: the spec reads it from the environment
//     --env <URL,USER,PASSWORD>  the variables of another system's address, user and password
//                             (systems.json) instead of SAP_URL, SAP_USERNAME and SAP_PASSWORD
//     --save-storage <file>   write the session (cookies, storage) for storageState reuse
//     --ignore-https-errors   accept a self-signed certificate (a trial system reached by its IP);
//                             the test app passes it only for the host of SAP_SELF_SIGNED_HOST
// Click through the flow in the window that opens, then close it; the spec is written on close,
// and also when this process is asked to stop (SIGTERM, which is what the app's Stop button sends).
// The plugin files are TypeScript, so they are bundled for Node here, the way engines.ts bundles
// the selector engines.
import { chromium, selectors } from '@playwright/test';
import { buildSync } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// The install to use: the one the app checked before it started this (TEST_APP_PACKAGES_DIR),
// else the repository's, two levels up.
const packages = process.env.TEST_APP_PACKAGES_DIR || resolve(here, '../../node_modules');
// Inside node_modules, so that the bundles find @playwright/test and git ignores them.
const cache = resolve(packages, '.cache/sap-recorder');
const load = (file) => {
	const outfile = resolve(cache, file.replace(/\.ts$/, '.mjs'));
	buildSync({
		entryPoints: [resolve(here, file)],
		outfile,
		bundle: true,
		format: 'esm',
		platform: 'node',
		packages: 'external'
	});
	return import(`${pathToFileURL(outfile).href}?${Date.now()}`);
};

// The project's formatter. The spec is written one step per line, which is far wider than the
// format check allows, so a recording would fail the gate until someone formatted it.
const formatter = resolve(packages, 'oxfmt/bin/oxfmt');
const format = (file) => {
	if (!existsSync(formatter)) return 'oxfmt is not installed';
	const { status, error, stderr } = spawnSync(process.execPath, [formatter, file], {
		// The project root, where the formatter's configuration is.
		cwd: resolve(here, '../..'),
		encoding: 'utf8'
	});
	return status === 0 ? null : (error?.message ?? stderr.trim()) || `oxfmt exited with ${status}`;
};

const positional = [];
const options = {
	name: undefined,
	login: false,
	urlFromEnv: false,
	saveStorage: undefined,
	ignoreHttpsErrors: false,
	env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' }
};
const VARIABLE = /^[A-Z][A-Z0-9_]*$/;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
	if (args[i] === '--name') options.name = args[++i];
	else if (args[i] === '--login') options.login = true;
	else if (args[i] === '--url-from-env') options.urlFromEnv = true;
	else if (args[i] === '--save-storage') options.saveStorage = args[++i];
	else if (args[i] === '--ignore-https-errors') options.ignoreHttpsErrors = true;
	else if (args[i] === '--env') {
		const [url, user, password] = (args[++i] ?? '').split(',');
		if (![url, user, password].every((name) => VARIABLE.test(name ?? ''))) {
			console.error('--env needs three variable names: --env SAP_URL,SAP_USERNAME,SAP_PASSWORD');
			process.exit(1);
		}
		options.env = { url, user, password };
	} else positional.push(args[i]);
}
const [url, output = 'tests/_plugin/recorded.spec.ts'] = positional;
if (!url) {
	console.error(
		'Usage: node sap-plugin/record.mjs <url> [output.spec.ts] [--name <title>] [--login]'
	);
	process.exit(1);
}
const username = process.env[options.env.user];
const password = process.env[options.env.password];
if (options.login && !(username && password)) {
	// The names of the variables, not their values.
	const loginVariables = [options.env.user, options.env.password].join(' and ');
	console.error(`--login needs ${loginVariables} in the environment.`);
	process.exit(1);
}

const { installRecorder, renderSpec } = await load('recorder.ts');
const { UI5_CONTROL_ENGINE, ui5ControlEngine } = await load('ui5control.ts');

await selectors.register(UI5_CONTROL_ENGINE, ui5ControlEngine);
// For automated checks of this script, which have no person at the window: SAP_RECORD_HEADLESS=1
// hides it, and SAP_RECORD_DEBUG_PORT lets the check drive the page from outside.
const debugPort = process.env.SAP_RECORD_DEBUG_PORT;
const browser = await chromium.launch({
	headless: process.env.SAP_RECORD_HEADLESS === '1',
	// A stop signal ends the recording below, which saves first and then closes the browser.
	handleSIGTERM: false,
	handleSIGINT: false,
	handleSIGHUP: false,
	args: debugPort ? [`--remote-debugging-port=${debugPort}`] : []
});
// Tests run in English; a recording in another language would name buttons the tests never see.
const context = await browser.newContext({
	viewport: null,
	locale: 'en-US',
	ignoreHTTPSErrors: options.ignoreHttpsErrors
});
const steps = await installRecorder(context);
const page = await context.newPage();

let finishing;
const finish = () => {
	finishing ??= (async () => {
		// Whatever the login itself triggered is not part of the flow.
		const recorded = (await steps()).slice(loginSteps);
		if (options.saveStorage) {
			const file = resolve(options.saveStorage);
			mkdirSync(dirname(file), { recursive: true });
			await context
				.storageState({ path: file })
				.then(() => console.log(`Saved the session to ${options.saveStorage}`))
				.catch((error) => console.error(`Could not save the session: ${error.message}`));
		}
		await browser.close().catch(() => undefined);
		if (!recorded.length) {
			console.error('Nothing was recorded, so no test was written.');
			process.exit(1);
		}
		const file = resolve(output);
		const plugin = relative(dirname(file), here).replaceAll('\\', '/');
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(
			file,
			renderSpec(url, recorded, plugin.startsWith('.') ? plugin : `./${plugin}`, options)
		);
		const unformatted = format(file);
		if (unformatted) console.error(`Saved the test unformatted: ${unformatted}`);
		console.log(`Saved ${recorded.length} steps to ${output}`);
		process.exit(0);
	})();
};
let loginSteps = 0;
process.on('SIGTERM', finish);
process.on('SIGINT', finish);
page.once('close', finish);
browser.once('disconnected', finish);

if (options.login) {
	const { sapLogin } = await load('login.ts');
	// The system's login page may be on another host it names (systems.json, `loginHosts`), as for
	// the sign-in of a test run.
	const { loginHostsFor, parseSystems } = await load('systems-schema.ts');
	const systemsFile = resolve(here, '../systems.json');
	const loginHosts = loginHostsFor(
		parseSystems(readFileSync(systemsFile, 'utf8'), systemsFile),
		options.env
	);
	await sapLogin(page, username, password, url, { loginHosts });
	loginSteps = (await steps()).length;
} else {
	await page.goto(url);
}
console.log('Recording. Close the browser window to save.');
