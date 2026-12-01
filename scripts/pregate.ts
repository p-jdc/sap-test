// `bun run pregate`: every mechanical check a pull request must pass, short of the app's
// browser tests (CI runs those on the pushed branch). The static checks run side by side and all
// of their failures are reported in one round; the tests follow one after another, and only when
// the static checks passed. `--only static` skips the tests while iterating. Every step runs from
// the project root, which holds the one install.
//
// A failed step leaves its full output in pregate-results/<step>/output.log, and a failed sap-tests
// suite also its HTML report and its traces, screenshots and videos there. Every suite gets its own
// folders: by default they share sap-tests/test-results and playwright-report, which the next
// suite empties, so a flaky failure left no evidence. The folder is emptied when pregate starts.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, relative } from 'node:path';

interface Step {
	name: string;
	command: string[];
	/** Environment variable that tells the step which port its local server takes. */
	portVariable?: string;
	/** A Playwright suite in sap-tests: its report and test output go to the step's own folder. */
	playwright?: true;
}

interface Outcome {
	step: Step;
	passed: boolean;
	seconds: number;
	output: string;
}

const root = join(import.meta.dir, '..');
const results = join(root, 'pregate-results');

/** The step's folder in pregate-results, named after the step. */
function folder(step: Step): string {
	return join(
		results,
		step.name
			.replaceAll(/[^a-z0-9]+/gi, '-')
			.replaceAll(/^-|-$/g, '')
			.toLowerCase()
	);
}

// Run once, before anything else: the type check and the linters read what it generates, and
// must not see it half-written.
const SYNC: Step = { name: 'generated types', command: ['bunx', 'svelte-kit', 'sync'] };

const STATIC: Step[] = [
	// `bun run check` without its own `svelte-kit sync`, in two halves. Keep them in step.
	{
		name: 'app: types',
		command: ['bunx', 'svelte-check', '--tsconfig', './tsconfig.json', '--tsgo']
	},
	{ name: 'sap-tests: types', command: ['bunx', 'tsc', '-p', 'sap-tests', '--noEmit'] },
	// One run for both: sap-tests/.oxlintrc.json applies to the files under sap-tests/.
	{ name: 'lint', command: ['bunx', 'oxlint', '--type-aware', '--deny-warnings'] },
	{ name: 'format', command: ['bun', 'run', 'format:check'] },
	{ name: 'unused files and dependencies', command: ['bunx', 'knip'] },
	{ name: 'eslint (Svelte templates)', command: ['bunx', 'eslint', '.'] },
	{
		name: 'scripts and Claude Code hooks: tests',
		command: [
			'bun',
			'test',
			'./.claude/hooks/guard-dotenv.test.ts',
			'./scripts/upgrade-layout.test.ts',
			'./scripts/agents.test.ts'
		]
	},
	{ name: 'Copilot and Codex agents in step', command: ['bun', 'scripts/agents.ts', '--check'] },
	{ name: 'sap-tests: specs load', command: ['bun', 'run', 'test:sap:list'] }
];

// None of these needs an SAP system. One after another: they start browsers and local servers.
const TESTS: Step[] = [
	{ name: 'app: unit and component tests', command: ['bun', 'run', 'test'] },
	{ name: 'sap-tests: plugin tests', playwright: true, command: ['bun', 'run', 'test:plugin'] },
	{
		name: 'sap-tests: Mock PLC tests',
		command: ['bun', 'run', 'test:mfs'],
		portVariable: 'MFS_MOCK_PORT',
		playwright: true
	},
	{ name: 'sap-tests: IDoc tests', playwright: true, command: ['bun', 'run', 'test:idoc'] },
	{
		name: 'sap-tests: API tests on the mock',
		command: ['bun', 'run', 'test:api:mock'],
		portVariable: 'ODATA_MOCK_PORT',
		playwright: true
	},
	// Each test starts its own mock on free ports.
	{ name: 'sap-tests: OData mock tests', playwright: true, command: ['bun', 'run', 'test:odata'] }
];

/**
 * A port nobody listens on right now. The suites' servers default to fixed ports, which a second
 * pregate in another worktree, or a server the user left running, would already hold.
 */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			probe.close(() => {
				if (typeof address === 'object' && address) resolve(address.port);
				else reject(new Error('no port'));
			});
		});
	});
}

async function run(step: Step): Promise<Outcome> {
	const started = performance.now();
	const port = step.portVariable ? { [step.portVariable]: String(await freePort()) } : {};
	const kept = folder(step);
	const playwright = step.playwright
		? {
				SAP_TESTS_OUTPUT_DIR: join(kept, 'test-results'),
				PLAYWRIGHT_HTML_OUTPUT_DIR: join(kept, 'report'),
				PLAYWRIGHT_HTML_OPEN: 'never'
			}
		: {};
	const child = Bun.spawn(step.command, {
		cwd: root,
		stdout: 'pipe',
		stderr: 'pipe',
		env: { ...process.env, FORCE_COLOR: '0', ...port, ...playwright }
	});
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited
	]);
	const outcome = {
		step,
		passed: code === 0,
		seconds: (performance.now() - started) / 1000,
		output: `${out}${err}`.trim()
	};
	if (outcome.passed) rmSync(kept, { recursive: true, force: true });
	else {
		mkdirSync(kept, { recursive: true });
		writeFileSync(join(kept, 'output.log'), `${step.command.join(' ')}\n\n${outcome.output}\n`);
	}
	console.log(`${outcome.passed ? '✓' : '✗'} ${step.name} (${outcome.seconds.toFixed(1)} s)`);
	return outcome;
}

function report(failed: Outcome[]): never {
	for (const { step, output } of failed) {
		console.log(`\n── ${step.name}: ${step.command.join(' ')} ──\n${output}`);
		const kept = relative(root, folder(step));
		console.log(`\nKept in ${kept}/: output.log`);
		if (step.playwright) {
			console.log(
				`  and the report with traces, screenshots and videos: node node_modules/@playwright/test/cli.js show-report ${kept}/report`
			);
		}
	}
	console.log(`\nPREGATE: FAIL (${failed.map((f) => f.step.name).join('; ')})`);
	process.exit(1);
}

const only = process.argv.includes('--only')
	? process.argv[process.argv.indexOf('--only') + 1]
	: undefined;
if (only !== undefined && only !== 'static') {
	console.log('Usage: bun run pregate [--only static]');
	process.exit(2);
}

rmSync(results, { recursive: true, force: true });

const synced = await run(SYNC);
if (!synced.passed) report([synced]);

const staticFailed = (await Promise.all(STATIC.map((step) => run(step)))).filter((o) => !o.passed);
if (staticFailed.length > 0) report(staticFailed);

if (only === 'static') {
	console.log('\nPREGATE: static checks pass (tests not run)');
	process.exit(0);
}

const testFailed: Outcome[] = [];
for (const step of TESTS) {
	// oxlint-disable-next-line no-await-in-loop -- one after another on purpose, see TESTS
	const outcome = await run(step);
	if (!outcome.passed) testFailed.push(outcome);
}
if (testFailed.length > 0) report(testFailed);

console.log('\nPREGATE: PASS');
