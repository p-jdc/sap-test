// What the benchmarks of the AI assistants share (scripts/bench-generator.ts,
// scripts/bench-healer.ts): one run of a test with Playwright, and the refusal to start where test
// users' passwords are in reach.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const root = resolve(import.meta.dir, '..');
const SAP_TESTS = join(root, 'sap-tests');
const RUN_LIMIT_MS = 10 * 60_000;

// oxlint-disable-next-line no-control-regex -- the colours of Playwright's error messages
export const plain = (text: string) => text.replaceAll(/\u001B\[[0-9;]*m/g, '');

const STATS = z.object({ stats: z.object({ expected: z.number(), unexpected: z.number() }) });

/** Every `error.message` of a Playwright JSON report, in its order. */
function errorMessages(node: unknown, found: string[] = []): string[] {
	if (Array.isArray(node)) for (const item of node) errorMessages(item, found);
	else if (node && typeof node === 'object')
		for (const [key, value] of Object.entries(node)) {
			const message = key === 'error' ? z.object({ message: z.string() }).safeParse(value) : null;
			if (message?.success) found.push(plain(message.data.message));
			else errorMessages(value, found);
		}
	return found;
}

/**
 * What a run of a test an assistant wrote gets from this process's environment. Nobody has read
 * the test, so it gets neither the keys of the AI provider nor anything else this process holds.
 * What sap-tests reads from its own settings file it still gets: see the READMEs on where to run
 * the benchmarks.
 */
const RUN_ENV = Object.fromEntries(
	['PATH', 'HOME', 'TMPDIR', 'LANG', 'PLAYWRIGHT_BROWSERS_PATH'].flatMap((name) => {
		const value = process.env[name];
		return value === undefined ? [] : [[name, value]];
	})
);

/**
 * Runs one test file with Playwright, as it is in the repository, without retry. `file` is
 * relative to sap-tests; `grep` keeps only the tests whose title matches. The JSON report and the
 * results go to `out`, named after `name`.
 */
export function run(file: string, out: string, name: string, grep?: string) {
	const json = join(out, `${name}.json`);
	const done = spawnSync(
		'node',
		[
			join(root, 'node_modules/@playwright/test/cli.js'),
			'test',
			file,
			...(grep === undefined ? [] : ['--grep', grep]),
			'--reporter=json',
			'--retries=0',
			`--output=${join(out, `${name}-results`)}`
		],
		{
			cwd: SAP_TESTS,
			encoding: 'utf8',
			env: { ...RUN_ENV, CI: '', PLAYWRIGHT_JSON_OUTPUT_NAME: json },
			timeout: RUN_LIMIT_MS,
			killSignal: 'SIGKILL',
			maxBuffer: 64 * 1024 * 1024
		}
	);
	let report: unknown;
	try {
		report = JSON.parse(readFileSync(json, 'utf8'));
	} catch {
		// No report: the run did not get as far as a test.
	}
	const stats = STATS.safeParse(report).data?.stats;
	const passed =
		done.status === 0 && stats !== undefined && stats.expected > 0 && stats.unexpected === 0;
	const said = done.error ? String(done.error) : plain(done.stdout + done.stderr).slice(-300);
	const failure = passed
		? undefined
		: (errorMessages(report)[0]?.split('\n').slice(0, 3).join(' ').slice(0, 300) ??
			(said || 'no test ran'));
	return { passed, failure };
}

/**
 * A benchmark runs tests a model wrote or changed without a person having read them, and their
 * browser may reach any host: with a test user's password in reach, a page that tells the model
 * what to write could have it sent anywhere. So it does not start while any password setting holds
 * a value (the credential store, the environment, the settings file of sap-tests). `readme` is
 * where the benchmark says where to run it.
 */
export async function refuseWithPasswords(readme: string) {
	const { runSettings } = await import('../src/lib/server/env-file.ts');
	const { secrets } = await runSettings();
	if (secrets.length === 0) return;
	console.error(
		`The benchmark does not start: ${secrets.length === 1 ? 'a password setting holds' : `${secrets.length} password settings hold`} a value on this computer (Settings page, the environment or the settings file of sap-tests). It runs tests nobody has read, on demo apps only: use a checkout and a user account without the passwords of test users (${readme}).`
	);
	process.exit(1);
}
