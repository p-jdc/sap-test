import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canFail, checkCopy, verdict, type CanFailRun } from './can-fail.js';
import { testFile } from './generator-rules.js';
import { playwrightCommand } from './node-cli.js';
import { APP_ROOT } from './paths.js';
import { boundaryOn, runBoundary } from './run-boundary.js';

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
