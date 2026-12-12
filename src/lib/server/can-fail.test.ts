import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { canFail, checkCopy, checked, verdict, type CanFailRun } from './can-fail.js';
import { BROKEN } from './generator-bench.js';
import { MAX_RUNS, testFile } from './generator-rules.js';
import { playwrightCommand } from './node-cli.js';
import { APP_ROOT } from './paths.js';
import { boundaryOn, runBoundary } from './run-boundary.js';
import { sessionLineText } from '#lib/shared/session-line.js';

const COPY = 'sap-tests/tests/fiori/order.can-fail.spec.ts';
const CHANGED = { line: 12, first: 10, last: 13 };

/** A JSON report of Playwright with one test, and where its error was raised. */
const report = (
	stats: { expected: number; unexpected: number; flaky?: number },
	line?: number
) => ({
	stats: { flaky: 0, ...stats },
	suites: [
		{
			specs: [
				{
					// Where the test stands, which is no error.
					line: 11,
					tests: [
						{
							results: [
								line === undefined
									? { errors: [] }
									: {
											errorLocation: { file: resolve(APP_ROOT, COPY), line, column: 3 },
											errors: [{ message: 'x', location: { file: resolve(APP_ROOT, COPY), line } }]
										}
							]
						}
					]
				}
			]
		}
	]
});

const PAGE =
	"<label>Material <input id='m'></label><button onclick=\\\"document.getElementById('msg').textContent = document.getElementById('m').value ? 'Order 4711 created' : 'Fill all fields'\\\">Save</button><p id='msg' role='status'></p>";
const STEPS = `import { test, expect } from '../../sap-plugin';

test('order', async ({ page }) => {
	await page.setContent("${PAGE}");
	await page.getByLabel('Material').fill('TG11');
	await page.getByRole('button', { name: 'Save' }).click();
`;
/** Checks what the page answered. */
const STRICT = `${STEPS}	await expect(page.getByRole('status')).toHaveText('Order 4711 created', { timeout: 3000 });
});
`;
/** Its last assertion holds whatever the page answered. */
const WEAK = `${STEPS}	await expect(page.getByRole('status')).toHaveText('Order 4711 created');
	expect((await page.getByRole('status').textContent()) ?? 'nothing').toBeTruthy();
});
`;

describe('checkCopy', () => {
	it('names a file beside the test that no generator can write', () => {
		expect(checkCopy('sap-tests/tests/fiori/order.spec.ts')).toBe(COPY);
		expect(testFile(APP_ROOT, 'sap-tests/tests/fiori/order.spec.ts')).not.toBeNull();
		expect(testFile(APP_ROOT, COPY)).toBeNull();
	});
});

describe('verdict', () => {
	it('is "fails" when the copy failed at the changed assertion', () => {
		expect(verdict(report({ expected: 0, unexpected: 1 }, 11), 1, CHANGED, COPY)).toEqual({
			outcome: 'fails',
			line: 12
		});
	});

	it('is "passes" when the copy passed', () => {
		expect(verdict(report({ expected: 1, unexpected: 0 }), 0, CHANGED, COPY)).toEqual({
			outcome: 'passes',
			line: 12
		});
	});

	it('is unknown when the copy failed somewhere else', () => {
		const found = verdict(report({ expected: 0, unexpected: 1 }, 4), 1, CHANGED, COPY);
		expect(found.outcome).toBe('unknown');
		expect(JSON.stringify(found)).toContain('at line 4');
		// An error of another file in the same line is none of the assertion's.
		const other = report({ expected: 0, unexpected: 1 }, 11);
		expect(
			verdict(other, 1, CHANGED, 'sap-tests/tests/fiori/other.can-fail.spec.ts')
		).toMatchObject({ outcome: 'unknown' });
	});

	it('is unknown when nothing ran, the run ended badly or a test was flaky', () => {
		expect(verdict(undefined, null, CHANGED, COPY).outcome).toBe('unknown');
		expect(verdict(report({ expected: 0, unexpected: 0 }), 0, CHANGED, COPY).outcome).toBe(
			'unknown'
		);
		expect(verdict(report({ expected: 1, unexpected: 0 }), 1, CHANGED, COPY).outcome).toBe(
			'unknown'
		);
		expect(
			verdict(report({ expected: 1, unexpected: 0, flaky: 1 }), 0, CHANGED, COPY).outcome
		).toBe('unknown');
	});
});

/** Runs that do not get as far as a result. */
const broken: CanFailRun['start'] = () => Promise.reject(new Error('no such program'));
const never: CanFailRun['start'] = () => Promise.reject(new Error('started'));

describe('canFail, with the run replaced', () => {
	const test = 'sap-tests/tests/fiori/order.spec.ts';
	let root: string;
	let calls: string[];
	/** A run that answers with `stats`, and says what it found on disk. */
	const answers =
		(stats: { expected: number; unexpected: number }, line?: number): CanFailRun['start'] =>
		(command, options) => {
			const copy = resolve(root, checkCopy(test));
			calls.push(`run ${readFileSync(copy, 'utf8').includes(BROKEN)} ${command.cmd}`);
			writeFileSync(
				options.env.PLAYWRIGHT_JSON_OUTPUT_NAME ?? '',
				JSON.stringify(report(stats, line))
			);
			return Promise.resolve(stats.unexpected > 0 ? 1 : 0);
		};
	const run = (start: CanFailRun['start'], signal = new AbortController().signal): CanFailRun => ({
		root,
		test,
		boundary: { wrap: (cmd, args) => ({ cmd: 'inside', args: [cmd, ...args] }), env: {} },
		env: {},
		project: 'chromium',
		output: join(root, 'out'),
		signal,
		record: {
			before: (abs) => {
				calls.push(`before ${existsSync(abs)}`);
			},
			after: (abs) => {
				calls.push(`after ${existsSync(abs)}`);
			}
		},
		start
	});

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), 'can-fail-unit-'));
		calls = [];
		mkdirSync(join(root, 'sap-tests/tests/fiori'), { recursive: true });
		writeFileSync(join(root, test), STRICT);
	});
	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it('runs the changed copy inside the boundary, on the record, and removes it', async () => {
		// Line 7 holds the assertion of STRICT.
		const found = await canFail(run(answers({ expected: 0, unexpected: 1 }, 7)));
		expect(found).toEqual({ outcome: 'fails', line: 7 });
		expect(calls).toEqual(['before false', 'run true inside', 'after false']);
		expect(readFileSync(join(root, test), 'utf8')).toBe(STRICT);
		expect(await canFail(run(answers({ expected: 1, unexpected: 0 })))).toEqual({
			outcome: 'passes',
			line: 7
		});
	});

	it('removes the copy when the run throws, and says nothing when the session was stopped', async () => {
		await expect(canFail(run(broken))).rejects.toThrow('no such program');
		expect(calls).toEqual(['before false', 'after false']);
		const stopped = new AbortController();
		stopped.abort();
		const found = await canFail(run(answers({ expected: 0, unexpected: 1 }, 7), stopped.signal));
		expect(found).toEqual({ outcome: 'unknown', why: 'the session was stopped' });
		expect(existsSync(resolve(root, checkCopy(test)))).toBe(false);
	});

	it("starts no run for a test with nothing to change, or beside a file of the copy's name", async () => {
		writeFileSync(join(root, test), `${STEPS}});\n`);
		expect((await canFail(run(never))).outcome).toBe('unknown');
		writeFileSync(join(root, test), STRICT);
		writeFileSync(resolve(root, checkCopy(test)), '// of a person');
		expect((await canFail(run(never))).outcome).toBe('unknown');
		expect(readFileSync(resolve(root, checkCopy(test)), 'utf8')).toBe('// of a person');
		expect(calls).toEqual([]);
	});
});

describe('checked', () => {
	const file = 'sap-tests/tests/fiori/order.spec.ts';

	it('keeps the result with the runs and tells the generator', () => {
		const fails = checked(file, { runs: 1, last: 'passed' }, { outcome: 'fails', line: 7 });
		expect(fails.ran).toEqual({ runs: 1, last: 'passed', canFail: true, canFailLine: 7 });
		expect(fails.tell).toContain('failed at that assertion');
	});

	it('asks for a correction while a run is left, and for a word in the report after the last', () => {
		const weak = checked(file, { runs: 2, last: 'passed' }, { outcome: 'passes', line: 9 });
		expect(weak.ran).toEqual({ runs: 2, last: 'passed', canFail: false, canFailLine: 9 });
		expect(sessionLineText(weak.line)).toBe(
			`  ${file}: still passes when the expected value in line 9 is changed`
		);
		expect(weak.tell).toContain(`run it again (${MAX_RUNS - 2} of ${MAX_RUNS} runs left)`);
		const last = checked(file, { runs: MAX_RUNS, last: 'passed' }, { outcome: 'passes', line: 9 });
		expect(last.tell).toContain('It has no run left');
		expect(last.tell).not.toContain('run it again');
	});

	it('claims nothing when nothing is known', () => {
		const unknown = checked(
			file,
			{ runs: 1, last: 'passed' },
			{ outcome: 'unknown', why: 'the changed copy did not run' }
		);
		expect(unknown.ran).toBeUndefined();
		expect(unknown.tell).toContain('could not be found out (the changed copy did not run)');
	});
});

/** A record that keeps nothing. */
const nothing = { before: () => {}, after: () => {} };

describe.skipIf(!boundaryOn())('canFail inside the boundary', () => {
	const name = `sap-tests/tests/_demo/can-fail-probe-${process.pid}`;
	const tests = { strict: `${name}-strict.spec.ts`, weak: `${name}-weak.spec.ts` };
	let output: string;
	let proxy: Server;
	let run: (test: string) => Omit<CanFailRun, 'record'>;

	beforeAll(async () => {
		output = mkdtempSync(join(tmpdir(), 'can-fail-'));
		proxy = createServer();
		await new Promise<void>((done) => {
			proxy.listen(0, '127.0.0.1', done);
		});
		const address = proxy.address();
		const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
		const boundary = runBoundary({
			output,
			shared: [],
			proxy: url,
			node: playwrightCommand([]).cmd
		});
		if (!boundary) throw new Error('no boundary');
		writeFileSync(resolve(APP_ROOT, tests.strict), STRICT);
		writeFileSync(resolve(APP_ROOT, tests.weak), WEAK);
		run = (test) => ({
			root: APP_ROOT,
			test,
			boundary,
			env: { PATH: process.env.PATH ?? '', HOME: homedir() },
			project: 'chromium',
			output,
			signal: new AbortController().signal
		});
	});

	afterAll(() => {
		proxy.close();
		for (const test of Object.values(tests)) {
			rmSync(resolve(APP_ROOT, test), { force: true });
			rmSync(resolve(APP_ROOT, checkCopy(test)), { force: true });
		}
		rmSync(output, { recursive: true, force: true });
	});

	it('finds that a test which checks the result fails, and one which does not passes', async () => {
		const record: string[] = [];
		const copy = resolve(APP_ROOT, checkCopy(tests.strict));
		const strict = await canFail({
			...run(tests.strict),
			record: {
				before: (abs) => {
					record.push(`before ${abs} ${existsSync(abs)}`);
				},
				after: (abs) => {
					record.push(`after ${abs} ${existsSync(abs)}`);
				}
			}
		});
		expect(strict).toEqual({ outcome: 'fails', line: 7 });
		// On the record before it exists, and gone when it leaves the record.
		expect(record).toEqual([`before ${copy} false`, `after ${copy} false`]);

		expect(await canFail({ ...run(tests.weak), record: nothing })).toEqual({
			outcome: 'passes',
			line: 8
		});
	}, 240_000);

	it('leaves a file that has the name of the copy alone', async () => {
		const copy = resolve(APP_ROOT, checkCopy(tests.strict));
		writeFileSync(copy, '// of a person');
		try {
			const found = await canFail({ ...run(tests.strict), record: nothing });
			expect(found.outcome).toBe('unknown');
			expect(readFileSync(copy, 'utf8')).toBe('// of a person');
		} finally {
			rmSync(copy, { force: true });
		}
	});

	it('removes the copy and closes its entry when the session is stopped or the time is up', async () => {
		const copy = resolve(APP_ROOT, checkCopy(tests.strict));
		const stopped = new AbortController();
		stopped.abort();
		const record: string[] = [];
		const kept = {
			before: () => {
				record.push('before');
			},
			after: (abs: string) => {
				record.push(`after ${existsSync(abs)}`);
			}
		};
		const found = await canFail({ ...run(tests.strict), signal: stopped.signal, record: kept });
		expect(found).toEqual({ outcome: 'unknown', why: 'the session was stopped' });
		expect(await canFail({ ...run(tests.strict), limit: 1, record: kept })).toEqual({
			outcome: 'unknown',
			why: 'the changed copy did not run'
		});
		expect(record).toEqual(['before', 'after false', 'before', 'after false']);
		expect(existsSync(copy)).toBe(false);
	});

	it('says nothing about a test it would not run, and leaves no copy', async () => {
		writeFileSync(resolve(APP_ROOT, tests.weak), `import fs from 'node:fs';\n${WEAK}`);
		const found = await canFail({ ...run(tests.weak), record: nothing });
		expect(found.outcome).toBe('unknown');
		expect(JSON.stringify(found)).toContain('node:fs');
		expect(existsSync(resolve(APP_ROOT, checkCopy(tests.weak)))).toBe(false);
	});
});
