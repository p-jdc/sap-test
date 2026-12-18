import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { sessionLineText } from '#lib/shared/session-line.js';
import type { HealerState, RunState, StepChange } from '#lib/shared/types.js';
import type { ToolInput } from './healer-rules.js';

// paths.ts reads TEST_APP_DATA_DIR and SAP_TESTS_DIR when it is first imported, so each test gets
// fresh folders and a fresh copy of the module.
type Healer = typeof import('./healer.js');
let healer: Healer;
let tests = '';
let runDir = '';
const RUN = '20260101-000001-abcd';
const TEST = 'abc123-def456';

beforeEach(async () => {
	const data = mkdtempSync(join(tmpdir(), 'healer-data-'));
	tests = mkdtempSync(join(tmpdir(), 'healer-tests-'));
	mkdirSync(join(tests, 'tests'), { recursive: true });
	vi.stubEnv('TEST_APP_DATA_DIR', data);
	vi.stubEnv('SAP_TESTS_DIR', tests);
	vi.resetModules();
	healer = await import('./healer.js');
	runDir = join(data, 'runs', RUN);
	mkdirSync(join(runDir, 'healer'), { recursive: true });
	writeFileSync(join(runDir, 'output.log'), '');
});

const file = (name: string) => join(tests, 'tests', name);

type Original = { before: string | null; after?: string | null };

/** A saved state; `raw` is written as it is, for changed steps this version would not write. */
function saved(
	state: Partial<HealerState>,
	originals?: Record<string, Original>,
	raw: { changedSteps?: object[] } = {}
) {
	const full: HealerState = {
		runId: RUN,
		testId: TEST,
		title: 'a test',
		location: 'a.spec.ts:1',
		status: 'finished',
		startedAt: '2026-01-01T00:00:00.000Z',
		activity: [],
		changes: [{ file: 'x', diff: 'd' }],
		...state
	};
	writeFileSync(join(runDir, 'healer', `${TEST}.json`), JSON.stringify({ ...full, ...raw }));
	if (originals)
		writeFileSync(join(runDir, 'healer', `${TEST}.originals.json`), JSON.stringify(originals));
}

describe('discardRepair', () => {
	test('puts back what the healer changed, deletes what it created and keeps later edits', () => {
		writeFileSync(file('changed.ts'), 'after');
		writeFileSync(file('created.ts'), 'new');
		writeFileSync(file('edited-since.ts'), 'a person changed it');
		saved(
			{},
			{
				[file('changed.ts')]: { before: 'before', after: 'after' },
				[file('created.ts')]: { before: null, after: 'new' },
				[file('edited-since.ts')]: { before: 'before', after: 'after' }
			}
		);
		const result = healer.discardRepair(RUN, TEST);
		expect(result).toEqual({ ok: true, kept: [expect.stringMatching(/edited-since\.ts$/)] });
		expect(readFileSync(file('changed.ts'), 'utf8')).toBe('before');
		expect(existsSync(file('created.ts'))).toBe(false);
		expect(readFileSync(file('edited-since.ts'), 'utf8')).toBe('a person changed it');
		// After a reload the page still says which files were left as they are.
		expect(healer.healingState(RUN, TEST)).toMatchObject({
			discarded: true,
			discardKept: [expect.stringMatching(/edited-since\.ts$/)]
		});
		expect(healer.discardRepair(RUN, TEST)).toEqual(result);
	});

	test('does not touch a file outside the test project, whatever the record says', () => {
		const outside = join(mkdtempSync(join(tmpdir(), 'healer-outside-')), 'x.ts');
		writeFileSync(outside, 'after');
		saved({}, { [outside]: { before: 'before', after: 'after' } });
		expect(healer.discardRepair(RUN, TEST)).toEqual({ ok: true, kept: [] });
		expect(readFileSync(outside, 'utf8')).toBe('after');
	});

	test('refuses when the record of the files before is missing, and changes nothing', () => {
		writeFileSync(file('changed.ts'), 'after');
		saved({});
		expect(healer.discardRepair(RUN, TEST)).toEqual({
			ok: false,
			error: 'The record of the files before the repair is missing; nothing was put back.'
		});
		expect(readFileSync(file('changed.ts'), 'utf8')).toBe('after');
		expect(healer.healingState(RUN, TEST)?.discarded).toBeUndefined();
	});
});

describe('continuedRepair', () => {
	test('goes on from the files before the first session, unless a person changed them since', () => {
		writeFileSync(file('untouched.ts'), 'H1');
		writeFileSync(file('edited.ts'), 'H1 and a person');
		saved(
			{},
			{
				[file('untouched.ts')]: { before: 'B0', after: 'H1' },
				[file('edited.ts')]: { before: 'B0', after: 'H1' }
			}
		);
		expect(Object.fromEntries(healer.continuedRepair(RUN, TEST))).toEqual({
			[file('untouched.ts')]: { before: 'B0' },
			[file('edited.ts')]: { before: 'H1 and a person' }
		});
	});

	test("a file the healer was changing when the app stopped is still the healer's", () => {
		writeFileSync(file('mid-change.ts'), 'H2');
		saved({}, { [file('mid-change.ts')]: { before: 'B0' } });
		expect(Object.fromEntries(healer.continuedRepair(RUN, TEST))).toEqual({
			[file('mid-change.ts')]: { before: 'B0' }
		});
	});

	test('starts afresh after a discard', () => {
		saved({ discarded: true }, { [file('a.ts')]: { before: 'B0', after: 'H1' } });
		expect(healer.continuedRepair(RUN, TEST).size).toBe(0);
	});
});

describe('what a repair changed in the steps', () => {
	const save: StepChange = {
		change: 'added',
		n: 2,
		now: {
			kind: 'action',
			action: 'click',
			locator: { kind: 'role', display: "getByRole('button', { name: 'Save' })" }
		}
	};

	test('is read back as data and in English, and an entry that cannot be read is left out', () => {
		const unknown = { change: 'added', n: 3, now: { kind: 'teleport', action: 'beam' } };
		// A block keeps the name it declares.
		const block: StepChange = {
			change: 'added',
			n: 4,
			now: {
				kind: 'helper',
				action: 'createSalesOrderInFiori',
				block: 'Create sales order in Fiori'
			}
		};
		saved({ stepChanges: ['New step 2: Click the “Save” button', 'New step 3: Beam'] }, undefined, {
			changedSteps: [save, unknown, block]
		});
		const state = healer.healingState(RUN, TEST);
		expect(state?.changedSteps).toEqual([save, block]);
		expect(state?.stepChanges).toEqual(['New step 2: Click the “Save” button', 'New step 3: Beam']);
		// The rest of the repair is there to discard or run.
		expect(state?.changes).toEqual([{ file: 'x', diff: 'd' }]);
	});

	test('of a repair saved before the steps were kept as data, shows its English sentences', () => {
		saved({ stepChanges: ['Step removed: Wait for the list'] });
		const state = healer.healingState(RUN, TEST);
		expect(state?.stepChanges).toEqual(['Step removed: Wait for the list']);
		expect(state?.changedSteps).toBeUndefined();
	});
});

describe('a session the app stopped', () => {
	test('shows the change in progress and can be discarded', () => {
		writeFileSync(file('a.ts'), 'H2');
		saved({ status: 'running', changes: [] }, { [file('a.ts')]: { before: 'B0' } });
		expect(JSON.stringify(healer.healingState(RUN, TEST))).toContain('+H2');
		expect(healer.discardRepair(RUN, TEST)).toEqual({ ok: true, kept: [] });
		expect(readFileSync(file('a.ts'), 'utf8')).toBe('B0');
	});
});

/** The healer changed a.ts in this test's session (as its gate and hook record it). */
async function unreadRepair() {
	const review = await import('./healer-review.js');
	writeFileSync(file('a.ts'), 'B0');
	review.beforeChange({ runId: RUN, testId: TEST, title: 'a test' }, file('a.ts'));
	writeFileSync(file('a.ts'), 'H1');
	review.afterChange({ runId: RUN, testId: TEST });
	saved({}, { [file('a.ts')]: { before: 'B0', after: 'H1' } });
	return review;
}

describe('a repair nobody has read', () => {
	test('keeps every run from starting until a person runs it', async () => {
		const review = await unreadRepair();
		expect(healer.healingState(RUN, TEST)?.unreviewed).toEqual([expect.stringMatching(/a\.ts$/)]);
		expect(healer.runGate().block).toMatch(/has not been read yet/);
		expect(healer.repairToRun(RUN, TEST)).toEqual({
			ok: true,
			file: 'a.spec.ts',
			title: 'a test',
			files: [expect.stringMatching(/a\.ts$/)]
		});
		// Its own run may start; until it has, the repair stays unread for everything else.
		expect(healer.runGate({ runId: RUN, testId: TEST }).block).toBeUndefined();
		expect(healer.runGate({ runId: RUN, testId: 'another' }).block).toMatch(/has not been read/);
		expect(healer.runGate().block).toMatch(/has not been read yet/);
		review.settleRepair(RUN, TEST);
		expect(healer.runGate().block).toBeUndefined();
		expect(review.openReviews()).toEqual([]);
		expect(healer.healingState(RUN, TEST)?.unreviewed).toBeUndefined();
	});

	test('or discards it', async () => {
		await unreadRepair();
		expect(healer.discardRepair(RUN, TEST)).toEqual({ ok: true, kept: [] });
		expect(healer.runGate().block).toBeUndefined();
		// The saved state does not keep the list of unread files.
		expect(readFileSync(join(runDir, 'healer', `${TEST}.json`), 'utf8')).not.toContain(
			'unreviewed'
		);
	});

	test("can still be discarded after the reader's name went into its comment", async () => {
		const { APP_ROOT } = await import('./paths.js');
		const repaired = '// KI-generiert, geprüft von: <Name>\nH1';
		writeFileSync(file('a.spec.ts'), repaired);
		saved({}, { [file('a.spec.ts')]: { before: 'B0', after: repaired } });
		healer.repairReviewed(RUN, TEST, [relative(APP_ROOT, file('a.spec.ts'))], 'Ana');
		expect(readFileSync(file('a.spec.ts'), 'utf8')).toBe('// KI-generiert, geprüft von: Ana\nH1');
		expect(healer.healingState(RUN, TEST)?.reviewedBy).toBe('Ana');
		expect(healer.discardRepair(RUN, TEST)).toEqual({ ok: true, kept: [] });
		expect(readFileSync(file('a.spec.ts'), 'utf8')).toBe('B0');
	});

	test('a discarded repair cannot be run', async () => {
		await unreadRepair();
		healer.discardRepair(RUN, TEST);
		expect(healer.repairToRun(RUN, TEST)).toEqual({
			ok: false,
			error: 'The repair was discarded.'
		});
	});
});

describe('the planner at work', () => {
	test('keeps a run from starting', async () => {
		const lock = await import('./healing-run.js');
		expect(healer.runGate().block).toBeUndefined();
		lock.setPlanning('check out');
		expect(healer.runGate().block).toMatch(/^The planner is exploring/);
		// Also the run of a repair a person has just read.
		expect(healer.runGate({ runId: RUN, testId: TEST }).block).toMatch(/^The planner is exploring/);
		lock.setPlanning(null);
		expect(healer.runGate().block).toBeUndefined();
	});
});

describe('healerOptions', () => {
	test('keeps the passwords from the model and from command lines, and the task as it is', () => {
		const secret = 'Pw-of-the-test-user';
		vi.stubEnv('SAP_PASSWORD', secret);
		const options = healer.healerOptions(
			{ tools: ['Read', 'mcp__playwright-test__test_run'], prompt: 'You are the healer.' },
			{
				budget: 1,
				abort: new AbortController(),
				hooks: {},
				serverEnv: { SAP_PASSWORD: secret },
				secrets: [secret]
			}
		);
		expect(options).toMatchObject({
			// An `@path` in a test's error is not a file to attach.
			verbatimPrompts: true,
			mcpServersDelivery: 'initialize',
			strictMcpConfig: true,
			settingSources: [],
			tools: ['Read']
		});
		const server = options.mcpServers?.['playwright-test'];
		// Every answer of the server passes the mask.
		const { command, args } = z
			.object({ command: z.string(), args: z.array(z.string()) })
			.parse(server);
		expect(command).toBe(process.execPath);
		expect(args[0]).toMatch(/healer-mask\.ts$/);
		expect(args.join(' ')).not.toContain(secret);
		expect(JSON.stringify(options.env)).not.toContain(secret);
	});

	test('starts the server in the test project with what a run gets, without the model key', () => {
		vi.stubEnv('SAP_URL', 'https://sap.example');
		vi.stubEnv('ANTHROPIC_API_KEY', 'model-key');
		vi.stubEnv('BETTER_AUTH_SECRET', 'the-apps-secret');
		vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '/secrets/vertex.json');
		const options = healer.healerOptions(
			{ tools: ['mcp__playwright-test__test_run'], prompt: 'p' },
			{
				budget: 1,
				abort: new AbortController(),
				hooks: {},
				serverEnv: { SAP_PASSWORD: 'from-the-store' },
				secrets: ['from-the-store']
			}
		);
		const { env } = z
			.object({ env: z.record(z.string(), z.string()) })
			.parse(options.mcpServers?.['playwright-test']);
		// healer-mask.ts starts the server there, where the config loads sap-tests/.env.
		expect(env.HEALER_CWD).toBe(tests);
		expect(env).toMatchObject({ SAP_URL: 'https://sap.example', SAP_PASSWORD: 'from-the-store' });
		// Not the rest of the app's environment, which code the healer writes would run with.
		expect(env.ANTHROPIC_API_KEY).toBeUndefined();
		expect(env.BETTER_AUTH_SECRET).toBeUndefined();
		expect(env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
		expect(env.PATH).toBeDefined();
	});

	test('the server gets the variables TEST_APP_CHILD_ENV names, as a run does', () => {
		vi.stubEnv('MY_FLAG', '1');
		vi.stubEnv('NOT_NAMED', '2');
		vi.stubEnv('TEST_APP_CHILD_ENV', 'MY_FLAG');
		const options = healer.healerOptions(
			{ tools: ['mcp__playwright-test__test_run'], prompt: 'p' },
			{ budget: 1, abort: new AbortController(), hooks: {}, serverEnv: {}, secrets: [] }
		);
		const { env } = z
			.object({ env: z.record(z.string(), z.string()) })
			.parse(options.mcpServers?.['playwright-test']);
		expect(env.MY_FLAG).toBe('1');
		expect(env.NOT_NAMED).toBeUndefined();
		expect(env.HEALER_ENV_KEYS).toContain('"MY_FLAG"');
	});

	test('inside the run boundary the server starts wrapped, without passwords, and the mask writes', () => {
		vi.stubEnv('SAP_URL', 'https://sap.example');
		vi.stubEnv('SAP_PASSWORD', 'from-the-environment');
		const options = healer.healerOptions(
			{ tools: ['mcp__playwright-test__generator_write_test'], prompt: 'p' },
			{
				budget: 1,
				abort: new AbortController(),
				hooks: {},
				serverEnv: { SAP_PASSWORD: 'from-the-store', IDOC_HUB_TOKEN: 'kept' },
				secrets: ['from-the-store', 'from-the-environment'],
				boundary: {
					wrap: (cmd, args) => ({ cmd: '/sandbox', args: ['-p', 'profile', cmd, ...args] }),
					env: { TMPDIR: '/session/tmp' }
				}
			}
		);
		const { args, env } = z
			.object({ args: z.array(z.string()), env: z.record(z.string(), z.string()) })
			.parse(options.mcpServers?.['playwright-test']);
		// The mask stays outside and starts the boundary's command.
		expect(args[0]).toMatch(/healer-mask\.ts$/);
		expect(args.slice(1, 4)).toEqual(['/sandbox', '-p', 'profile']);
		expect(args).toContain('run-test-mcp-server');
		expect(env).toMatchObject({
			SAP_URL: 'https://sap.example',
			TMPDIR: '/session/tmp',
			HEALER_WRITE_ROOT: process.cwd()
		});
		expect(env.HEALER_WRITE_DIR).toMatch(/tests$/);
		expect(env.SAP_PASSWORD).toBeUndefined();
		// Nor a token of the app's own mocks, which is on no password list.
		expect(env.IDOC_HUB_TOKEN).toBeUndefined();
		// The mask still knows them, to mask what a page shows.
		expect(env.HEALER_MASK).toContain('from-the-store');
		// What the mask hands the server: none of its own settings.
		expect(env.HEALER_ENV_KEYS).not.toContain('HEALER_WRITE');
		expect(env.HEALER_ENV_KEYS).not.toContain('SAP_PASSWORD');
	});
});

describe('modelAccess', () => {
	test("goes through Foundry with Claude Code's switch, the key and the deployment", () => {
		expect(
			healer.modelAccess({
				TEST_APP_AI: 'foundry',
				TEST_APP_AI_MODEL: 'claude-healer',
				ANTHROPIC_FOUNDRY_RESOURCE: 'lab-ai',
				ANTHROPIC_FOUNDRY_API_KEY: 'k'
			})
		).toEqual({
			model: 'claude-healer',
			env: {
				CLAUDE_CODE_USE_FOUNDRY: '1',
				ANTHROPIC_FOUNDRY_RESOURCE: 'lab-ai',
				ANTHROPIC_FOUNDRY_API_KEY: 'k'
			}
		});
	});

	test('goes through Vertex AI with its project and location', () => {
		expect(
			healer.modelAccess({
				TEST_APP_AI: 'vertex',
				GOOGLE_VERTEX_PROJECT: 'p',
				GOOGLE_VERTEX_LOCATION: 'europe-west1'
			})
		).toMatchObject({
			env: {
				CLAUDE_CODE_USE_VERTEX: '1',
				ANTHROPIC_VERTEX_PROJECT_ID: 'p',
				CLOUD_ML_REGION: 'europe-west1'
			}
		});
	});

	test('with the AI off, uses the Claude login only on a local app', () => {
		expect(healer.modelAccess({})).toEqual({ env: {} });
		expect(healer.modelAccess({ TEST_APP_AUTH: 'passkey' })).toHaveProperty(
			'problem',
			expect.stringMatching(/TEST_APP_AI/)
		);
	});

	test('the direct Anthropic API only on a local app', () => {
		expect(
			healer.modelAccess({ TEST_APP_AI: 'anthropic', ANTHROPIC_API_KEY: 'k', HOST: '0.0.0.0' })
		).toHaveProperty('problem');
	});
});

describe('startHealing', () => {
	test('is off unless TEST_APP_HEALER is on', async () => {
		vi.stubEnv('TEST_APP_HEALER', '');
		const result = await healer.startHealing(RUN, TEST);
		expect(result).toHaveProperty('ok', false);
		expect(result).toHaveProperty('error', expect.stringMatching(/^The healer is off/));
	});
});

describe('selectsTest', () => {
	const source = [
		"import { test } from '../../sap-plugin';",
		"test('first', async () => {});",
		'',
		"test('second', async () => {});"
	].join('\n');
	const second = { file: 'fiori/a.spec.ts', key: 'fiori/a.spec.ts::second', line: 3 };

	test('finds the line the test starts at now, and that the file holds another', () => {
		// It was on line 3 in the run; a person has added a line since.
		expect(healer.selectsTest(second, source)).toEqual({ line: 4, alone: false });
	});

	test('knows no line for a test the file no longer holds', () => {
		expect(healer.selectsTest({ ...second, key: 'fiori/a.spec.ts::renamed' }, source)).toEqual({
			line: undefined,
			alone: false
		});
	});

	test('says when the test is the only one of its file', () => {
		expect(
			healer.selectsTest(
				{ ...second, key: 'fiori/a.spec.ts::only' },
				"import { test } from '../../sap-plugin';\ntest('only', async () => {});"
			)
		).toEqual({ line: 2, alone: true });
	});
});

const nothing = () => {};

/** A session of Claude Code that says nothing and ends when it is told to. */
async function* silentSession(ended: Promise<void>): AsyncGenerator<never> {
	await ended;
	yield* [];
}

/** What the healer hands Claude Code, as far as these tests look at it. */
/** A hook of the session, called as Claude Code calls it. */
type Hook = (
	input: {
		hook_event_name: string;
		tool_name: string;
		tool_input: ToolInput;
		tool_response?: unknown;
		error?: string;
	},
	id: undefined,
	o: { signal: AbortSignal }
) => unknown;
const hook = z.custom<Hook>((value) => typeof value === 'function');
const sessionInput = z.object({
	prompt: z.string(),
	options: z.object({
		mcpServers: z.object({
			'playwright-test': z.object({
				args: z.array(z.string()),
				env: z.record(z.string(), z.string())
			})
		}),
		allowedTools: z.array(z.string()),
		hooks: z.object({
			PreToolUse: z.array(z.object({ hooks: z.array(hook) })),
			PostToolUse: z.array(z.object({ hooks: z.array(hook) })),
			PostToolUseFailure: z.array(z.object({ hooks: z.array(hook) }))
		})
	})
});

describe('startHealing on a failed test', () => {
	const AGENT =
		'---\nname: healer\ndescription: Fixes tests\ntools: Read, Edit, mcp__playwright-test__test_run\nmodel: sonnet\n---\n\nYou are the healer.\n';
	const PROXY = 'http://127.0.0.1:9';
	let root = '';
	let run: RunState;
	/** What each proxy of a session was started with. */
	let proxies: string[][] = [];
	let closed = 0;
	/** What the proxy found out about its hosts at the start. */
	let found: { unresolved: string[]; internal: string[] } = { unresolved: [], internal: [] };
	let runGoing: string | null = null;
	/** The sessions handed to Claude Code. */
	let queries: {
		prompt: string;
		hosts: string | undefined;
		proxy: string | undefined;
		allowedTools: string[];
		maskArgs: string[];
	}[] = [];
	/** The check of each tool call of the latest session, before the call. */
	let gate: Hook | undefined;
	let afterTool: Hook | undefined;
	let afterFailure: Hook | undefined;
	/** Ends the sessions: until then the healer is at work. */
	let end: () => void = nothing;

	const spec = (name: string, ...lines: string[]) => {
		writeFileSync(
			join(root, 'sap-tests/tests', name),
			["import { test } from '../../sap-plugin';", ...lines].join('\n')
		);
		run = {
			...run,
			tests: [
				{
					testId: TEST,
					key: `${name}::a test`,
					file: name,
					title: 'a test',
					line: 2,
					status: 'failed',
					error: { message: 'boom' },
					steps: [],
					attachments: []
				}
			]
		};
	};

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), 'healer-root-'));
		const data = mkdtempSync(join(tmpdir(), 'healer-data-'));
		for (const folder of [
			'sap-tests/tests/fiori',
			'sap-tests/tests/api',
			'.claude/agents',
			'src/lib/server',
			'node_modules/@playwright/test',
			'data'
		])
			mkdirSync(join(root, folder), { recursive: true });
		writeFileSync(join(root, '.claude/agents/playwright-test-healer.md'), AGENT);
		writeFileSync(join(root, 'src/lib/server/healer-mask.ts'), '');
		writeFileSync(
			join(root, 'sap-tests/systems.json'),
			JSON.stringify({
				systems: [
					{
						id: 'sap',
						title: 'SAP test system',
						description: 'For Fiori tests',
						signIn: { method: 'sapLogin' },
						env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
						tests: ['fiori']
					}
				]
			})
		);
		mkdirSync(join(data, 'runs', RUN), { recursive: true });
		writeFileSync(join(data, 'runs', RUN, 'output.log'), '');
		run = {
			id: RUN,
			status: 'failed',
			startedAt: '2026-01-01T00:00:00.000Z',
			files: [],
			stats: { total: 1, passed: 0, failed: 1, skipped: 0 },
			tests: [],
			log: [],
			hasReport: false
		};
		proxies = [];
		closed = 0;
		found = { unresolved: [], internal: [] };
		runGoing = null;
		queries = [];
		const ended = new Promise<void>((resolve) => {
			end = resolve;
		});

		vi.spyOn(process, 'cwd').mockReturnValue(root);
		vi.stubEnv('TEST_APP_DATA_DIR', data);
		for (const name of ['SAP_TESTS_DIR', 'TEST_APP_PACKAGES_DIR', 'TEST_APP_AUTH', 'HOST'])
			vi.stubEnv(name, '');
		vi.stubEnv('TEST_APP_AI', '');
		vi.stubEnv('TEST_APP_PLANNER_HOSTS', '');
		vi.stubEnv('TEST_APP_HEALER', 'on');
		vi.stubEnv('SAP_URL', 'https://sap.example:44300/sap/bc/ui2/flp');
		vi.resetModules();
		vi.doMock('./agent-proxy.js', async (original) => ({
			...(await original<typeof import('./agent-proxy.js')>()),
			startHostProxy: (endpoints: ReadonlySet<string>) => {
				proxies.push([...endpoints].toSorted());
				return Promise.resolve({
					url: PROXY,
					close: () => {
						closed += 1;
					},
					...found
				});
			}
		}));
		vi.doMock('./runs-store.js', async (original) => ({
			...(await original<typeof import('./runs-store.js')>()),
			readRunState: () => run
		}));
		vi.doMock('./runner.js', async (original) => ({
			...(await original<typeof import('./runner.js')>()),
			runsGoing: () => runGoing !== null
		}));
		vi.doMock('@anthropic-ai/claude-agent-sdk', async (original) => ({
			...(await original<typeof import('@anthropic-ai/claude-agent-sdk')>()),
			query: (input: unknown) => {
				const { prompt, options } = sessionInput.parse(input);
				const { env, args } = options.mcpServers['playwright-test'];
				queries.push({
					prompt,
					hosts: env.SAP_AGENT_HOSTS,
					proxy: env.SAP_AGENT_PROXY,
					allowedTools: options.allowedTools,
					maskArgs: args
				});
				gate = options.hooks.PreToolUse[0]?.hooks[0];
				afterTool = options.hooks.PostToolUse[0]?.hooks[0];
				afterFailure = options.hooks.PostToolUseFailure[0]?.hooks[0];
				return silentSession(ended);
			}
		}));
		healer = await import('./healer.js');
	});

	afterEach(() => {
		end();
		for (const module of [
			'./agent-proxy.js',
			'./runs-store.js',
			'./runner.js',
			'@anthropic-ai/claude-agent-sdk'
		])
			vi.doUnmock(module);
		vi.restoreAllMocks();
	});

	test("keeps the test's browser on its system and on the addresses its code names", async () => {
		spec(
			'fiori/a.spec.ts',
			"test('a test', async ({ page }) => {",
			'	// see https://tracker.example/issues/12',
			"	await page.goto('https://ui5.example/cart');",
			'});'
		);
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		expect(proxies).toEqual([['sap.example:44300', 'ui5.example:443']]);
		// Without these two the tests of the session would reach any host.
		expect(queries).toHaveLength(1);
		expect(queries[0]).toMatchObject({ hosts: 'sap.example:44300,ui5.example', proxy: PROXY });
		expect(queries[0]?.prompt).toMatch(/reaches only sap\.example:44300, ui5\.example:/);
		expect(queries[0]?.prompt).toContain(`${join(root, 'sap-tests/tests/fiori/a.spec.ts')}:2`);
		// What the gate lets it read, from the gate's own lists, so the two cannot drift apart.
		expect(queries[0]?.prompt).toMatch(
			/you may read and search only in `sap-tests\/tests`, .*`\.playwright-mcp` \(not in `sap-tests\/idoc\/certs` or `sap-tests\/odata\/clients`\), the files `sap-tests\/CLAUDE\.md`/
		);
		// The test tools print the paths of its results from sap-tests: the task says where they are.
		expect(queries[0]?.prompt).toContain(
			`The results of your test runs are in ${join(String(process.env.TEST_APP_DATA_DIR), 'runs', RUN, 'healer', `${TEST}-results`)}.`
		);
		const state = healer.healingState(RUN, TEST);
		expect(state?.activity[0]).toBe(
			"The test's browser reaches only: sap.example:44300, ui5.example"
		);
		// The same line as data, which a German reader gets in German.
		expect(state?.lines?.map((line) => sessionLineText(line, 'de'))[0]).toBe(
			'Der Browser des Tests erreicht nur: sap.example:44300, ui5.example'
		);
		expect(closed).toBe(0);
		end();
		await vi.waitFor(() => {
			expect(closed).toBe(1);
		});
	});

	test('starts on a test that opens no address, with a browser that reaches nothing', async () => {
		spec(
			'api/b.spec.ts',
			"test('a test', async ({ sapApi }) => {",
			'	await sapApi.read();',
			'});'
		);
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		expect(proxies).toEqual([[]]);
		expect(queries).toHaveLength(1);
		expect(queries[0]).toMatchObject({ hosts: 'no-host.invalid', proxy: PROXY });
		expect(queries[0]?.prompt).toMatch(/reaches no host/);
		expect(healer.healingState(RUN, TEST)?.activity[0]).toMatch(/reaches no host/);
	});

	test('adds the hosts an operator named', async () => {
		vi.stubEnv('TEST_APP_PLANNER_HOSTS', 'cdn.example, http://mock.internal:8080');
		spec('api/b.spec.ts', "test('a test', async () => {});");
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		expect(proxies).toEqual([['cdn.example:443', 'mock.internal:8080']]);
		expect(queries[0]?.hosts).toBe('cdn.example,mock.internal:8080');
	});

	test('refuses a test of a system that has no address, before any proxy starts', async () => {
		vi.stubEnv('SAP_URL', '');
		spec('fiori/a.spec.ts', "test('a test', async () => {});");
		expect(await healer.startHealing(RUN, TEST)).toHaveProperty(
			'error',
			expect.stringMatching(/^SAP test system has no address yet \(SAP_URL/)
		);
		expect(proxies).toEqual([]);
		expect(queries).toEqual([]);
	});

	test.each([
		['lies in the network a session does not reach', 'internal', /own server or in its network/],
		[
			'has no address on this computer',
			'unresolved',
			/^This computer finds no address for sap\.example\./
		]
	] as const)(
		'refuses when the host of the system %s, and closes the proxy',
		async (_why, how, error) => {
			found = { unresolved: [], internal: [], [how]: ['sap.example'] };
			spec('fiori/a.spec.ts', "test('a test', async () => {});");
			expect(await healer.startHealing(RUN, TEST)).toHaveProperty(
				'error',
				expect.stringMatching(error)
			);
			expect(closed).toBe(1);
			expect(queries).toEqual([]);
			expect(healer.activeHealing()).toBeNull();
		}
	);

	test('starts all the same when another host of the test has no address, and says so', async () => {
		found = { unresolved: ['ui5.example'], internal: [] };
		spec(
			'fiori/a.spec.ts',
			"test('a test', async ({ page }) => {",
			"	await page.goto('https://ui5.example/');",
			'});'
		);
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		expect(healer.healingState(RUN, TEST)?.activity).toContain(
			'Not reachable in this session, as this computer finds no address: ui5.example'
		);
	});

	test('refuses an edit that changes what an assertion expects, and allows a repaired locator', async () => {
		spec(
			'fiori/a.spec.ts',
			"test('a test', async ({ page }) => {",
			"	await page.getByRoleUI5('Button', { key: 'save' }).click();",
			"	await expect(page.getByRoleUI5('Text', { text: 'Saved' })).toBeVisible();",
			'});'
		);
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		const testFile = join(root, 'sap-tests/tests/fiori/a.spec.ts');
		const edit = async (from: string, to: string) =>
			z
				.object({
					hookSpecificOutput: z.object({
						permissionDecision: z.string(),
						permissionDecisionReason: z.string().optional()
					})
				})
				.parse(
					await gate?.(
						{
							hook_event_name: 'PreToolUse',
							tool_name: 'Edit',
							tool_input: { file_path: testFile, old_string: from, new_string: to }
						},
						undefined,
						{ signal: new AbortController().signal }
					)
				).hookSpecificOutput;

		const value = await edit("{ text: 'Saved' }", "{ text: 'Done' }");
		expect(value.permissionDecision).toBe('deny');
		expect(value.permissionDecisionReason).toContain("{ text: 'Saved' }");
		expect(healer.healingState(RUN, TEST)?.activity.at(-1)).toMatch(
			/^Not allowed: .* \(it loses an assertion\)$/
		);
		expect(await edit("{ key: 'save' }", "{ key: 'saveButton' }")).toEqual({
			permissionDecision: 'allow'
		});
		end();
	});

	test('offers the locator check, allows it and notes what it found', async () => {
		const PASSWORD = 'Pw-of-the-test-user';
		vi.stubEnv('SAP_PASSWORD', PASSWORD);
		spec('fiori/a.spec.ts', "test('a test', async ({ page }) => {", '});');
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		const CHECK = 'mcp__playwright-test__sap_locator_check';
		// The agent file does not name it: the app adds it, and the mask answers it.
		expect(queries[0]?.allowedTools).toContain(CHECK);
		expect(queries[0]?.maskArgs[1]).toBe('--locator-check');
		expect(queries[0]?.prompt).toContain('`sap_locator_check`');
		const options = { signal: new AbortController().signal };
		const tool_input = { controlType: 'Button', properties: { text: 'Save' } };
		expect(
			await gate?.(
				{ hook_event_name: 'PreToolUse', tool_name: CHECK, tool_input },
				undefined,
				options
			)
		).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } });
		await afterTool?.(
			{
				hook_event_name: 'PostToolUse',
				tool_name: CHECK,
				tool_input,
				tool_response: [
					{ type: 'text', text: '### Result\n{"locator":"x","matches":1,"visible":1}' }
				]
			},
			undefined,
			options
		);
		// Under the line of the call (from the model's message): the locator and what it matched.
		expect(healer.healingState(RUN, TEST)?.activity.at(-1)).toBe(
			'  page.getByRoleUI5("Button", {"text":"Save"}): 1 match, 1 visible'
		);
		// A check that failed says why, with the passwords masked as in every line of the activity.
		await afterFailure?.(
			{
				hook_event_name: 'PostToolUseFailure',
				tool_name: CHECK,
				tool_input,
				error: `page closed\n  while signed in with ${PASSWORD}`
			},
			undefined,
			options
		);
		const failed = healer.healingState(RUN, TEST)?.activity.at(-1);
		expect(failed).toMatch(/^ {2}The check failed: page closed while signed in with /);
		expect(failed).not.toContain(PASSWORD);
		end();
	});

	test('closes the proxy on every refusal after it started', async () => {
		spec('fiori/a.spec.ts', "test('a test', async () => {});");
		const lock = await import('./healing-run.js');
		const review = await import('./healer-review.js');

		runGoing = RUN;
		expect(await healer.startHealing(RUN, TEST)).toHaveProperty(
			'error',
			expect.stringMatching(/^A run is going/)
		);
		expect(closed).toBe(1);
		runGoing = null;

		lock.setPlanning('check out');
		expect(await healer.startHealing(RUN, TEST)).toHaveProperty(
			'error',
			expect.stringMatching(/^The planner is exploring/)
		);
		expect(closed).toBe(2);
		lock.setPlanning(null);

		// The healer at work on this test: a second start changes nothing of the first.
		expect(await healer.startHealing(RUN, TEST)).toEqual({ ok: true });
		expect(await healer.startHealing(RUN, TEST)).toHaveProperty(
			'error',
			'The healer is working on "a test".'
		);
		expect(closed).toBe(3);
		expect(queries).toHaveLength(1);
		end();
		await vi.waitFor(() => {
			expect(healer.activeHealing()).toBeNull();
		});
		expect(closed).toBe(4);

		// Code an assistant wrote that nobody has read.
		const changed = join(root, 'sap-tests/tests/fiori/x.ts');
		writeFileSync(changed, 'before');
		review.beforeChange({ runId: RUN, testId: 'another', title: 'another test' }, changed);
		writeFileSync(changed, 'after');
		review.afterChange({ runId: RUN, testId: 'another' });
		expect(await healer.startHealing(RUN, TEST)).toHaveProperty(
			'error',
			expect.stringMatching(/has not been read yet/)
		);
		expect(closed).toBe(5);
		expect(proxies).toHaveLength(5);
		expect(queries).toHaveLength(1);
	});
});

describe('why a session ended, in the words of the app', () => {
	const limits = { budget: 5, setting: 'TEST_APP_HEALER_BUDGET_USD', maxTurns: 80 };
	test.each([
		[{ subtype: 'success', is_error: false, result: 'The report' }, undefined],
		[{ subtype: 'success', is_error: true, result: '' }, { kind: 'providerError' }],
		// The provider's own text is the error.
		[{ subtype: 'success', is_error: true, result: 'Quota exceeded' }, undefined],
		[
			{ subtype: 'error_max_budget_usd', errors: [] },
			{ kind: 'budget', usd: 5, setting: 'TEST_APP_HEALER_BUDGET_USD' }
		],
		[
			{ subtype: 'error_max_turns', errors: [] },
			{ kind: 'turns', max: 80 }
		],
		[{ subtype: 'error_during_execution', errors: [] }, { kind: 'stoppedWithError' }],
		[{ subtype: 'error_during_execution', errors: ['The SDK failed'] }, undefined]
	] as const)('%o ends with %o', (message, problem) => {
		expect(healer.endProblem(message, limits)).toEqual(problem);
	});
});
