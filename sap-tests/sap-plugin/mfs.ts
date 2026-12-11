// The Mock PLC (sap-tests/mfs) for tests. Specs that need warehouse automation import `test` and
// `expect` from here instead of '../sap-plugin': the SAP locators stay available, so one test can
// run a scenario on the Mock PLC and then check in EWM what became of its HUs.
//
// The fixture reaches a running Mock PLC through its control API: MFS_EMULATOR_URL (and
// MFS_EMULATOR_TOKEN when it needs one), the same settings the app uses for a Mock PLC that runs
// elsewhere. With MFS_MOCK=1, playwright.config.ts starts a local one with the simulated EWM.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ScenarioInput } from '../mfs/scenario.mts';
import { test as base, expect } from './index';
import { isInsecureHttp } from './secure-url';

const RunSchema = z.object({
	scenario: z.string(),
	title: z.string(),
	status: z.enum(['running', 'paused', 'passed', 'failed', 'stopped']),
	steps: z.array(
		z.object({
			title: z.string(),
			status: z.enum(['pending', 'running', 'done', 'failed', 'skipped']),
			detail: z.string().optional()
		})
	),
	checks: z.array(z.object({ title: z.string(), ok: z.boolean(), detail: z.string().optional() })),
	/** Scenario HU name (A, B, …) → the HU number used in this run. */
	hus: z.record(z.string(), z.string()),
	error: z.string().optional()
});

/** A finished scenario run: its status, every step and expected result, and the HU numbers it used. */
export type ScenarioResult = z.infer<typeof RunSchema>;

export interface RunScenarioOptions {
	/** For the whole run. Default 120 s. */
	timeout?: number;
	/**
	 * Fail the test when the scenario does not pass (default). `false` returns the result
	 * instead, for tests that check how a scenario fails.
	 */
	expectPass?: boolean;
	/**
	 * HU numbers for the scenario's HUs: `{ A: '112345678000001234' }`. Against a real EWM every HU
	 * needs one, created in EWM before the scenario runs; with the simulated EWM the rest get the
	 * next free numbers.
	 */
	hus?: Record<string, string>;
}

export interface MockPlc {
	/**
	 * Runs a scenario on the Mock PLC and follows it: each scenario step becomes a step of the test
	 * report, and the run is attached to the test. `scenario` is a file name in mfs/scenarios or a
	 * scenario written in the test.
	 */
	runScenario(
		scenario: string | (ScenarioInput & { name?: string }),
		options?: RunScenarioOptions
	): Promise<ScenarioResult>;
}

type Connection = { url: string; token: string | undefined };

function connection(): Connection | undefined {
	const url = process.env.MFS_EMULATOR_URL?.replace(/\/+$/, '');
	const token = process.env.MFS_EMULATOR_TOKEN || undefined;
	// The app applies the same rule (src/lib/server/mfs.ts).
	if (url && token && process.env.MFS_EMULATOR_ALLOW_HTTP !== '1' && isInsecureHttp(url))
		throw new Error(
			'MFS_EMULATOR_URL is not https: the control token (MFS_EMULATOR_TOKEN) is not sent over plain http to another computer. Use an https address, or set MFS_EMULATOR_ALLOW_HTTP=1 when the network encrypts the connection itself.'
		);
	return url ? { url, token } : undefined;
}

/** A refusal of the Mock PLC, with its status: 423 means another scenario has it for now. */
class MockPlcError extends Error {
	status: number;
	constructor(message: string, status: number) {
		super(message);
		this.status = status;
	}
}
const TAKEN = 423;
/** The Mock PLC did not answer in time. What was asked of it may have been done all the same. */
class NoAnswerError extends Error {}
/** How long the teardown waits for a stopped run to end. */
const SETTLE_MS = 5000;

/** The longest limit that can be set: ten minutes. Far above it, a timer would fire at once or not start. */
const MAX_CALL_TIMEOUT_MS = 600_000;
/**
 * How long one call to the Mock PLC may take: MFS_EMULATOR_TIMEOUT_MS, 10 s without it. Every call is
 * answered at once (none waits for something to happen), so this only ends calls that hang. The app
 * applies the same rule (src/lib/server/mfs.ts).
 */
function callTimeoutMs(): number {
	const given = Number(process.env.MFS_EMULATOR_TIMEOUT_MS);
	return Number.isInteger(given) && given > 0 && given <= MAX_CALL_TIMEOUT_MS ? given : 10_000;
}

/** `run` is the run token of the scenario this test started: only with it may the run be stopped. */
async function call(
	to: Connection,
	method: string,
	path: string,
	body?: unknown,
	run?: string
): Promise<unknown> {
	const headers = new Headers();
	if (to.token) headers.set('authorization', `Bearer ${to.token}`);
	if (run) headers.set('x-mfs-run', run);
	if (body !== undefined) headers.set('content-type', 'application/json');
	const limit = callTimeoutMs();
	let response: Response;
	let data: unknown;
	try {
		// The limit covers the answer's body too. Without it a Mock PLC that accepts the connection and
		// then says nothing holds the test until its own timeout, which names no cause.
		response = await fetch(to.url + path, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(limit)
		});
		data = await response.json();
	} catch (error) {
		if (error instanceof Error && error.name === 'TimeoutError')
			throw new NoAnswerError(
				`Mock PLC: no answer within ${limit / 1000} s (${method} ${path} at ${to.url}). Is it still running and reachable? MFS_EMULATOR_TIMEOUT_MS sets another limit.`,
				{ cause: error }
			);
		throw error;
	}
	if (!response.ok) {
		const message = z.object({ error: z.string() }).safeParse(data);
		throw new MockPlcError(
			`Mock PLC: ${message.success ? message.data.error : `answered ${response.status}`}`,
			response.status
		);
	}
	return data;
}

const ended = (run: ScenarioResult) => ['passed', 'failed', 'stopped'].includes(run.status);

/** What went wrong, in a few lines: the failed step, the unmet expectations. */
function summary(run: ScenarioResult): string {
	const lines = [`Scenario "${run.title}": ${run.status}`];
	for (const step of run.steps)
		if (step.status === 'failed') lines.push(`  step failed: ${step.title}: ${step.detail ?? ''}`);
	for (const check of run.checks)
		if (!check.ok) lines.push(`  not met: ${check.title}: ${check.detail ?? ''}`);
	const hus = Object.entries(run.hus).map(([name, number]) => `${name} = ${number}`);
	if (hus.length) lines.push(`  HUs: ${hus.join(', ')}`);
	return lines.join('\n');
}

export const test = base.extend<{ mfs: MockPlc }>({
	// oxlint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
	mfs: async ({}, use, testInfo) => {
		const to = connection();
		testInfo.skip(
			!to,
			'MFS_EMULATOR_URL is not set: start a Mock PLC (app page or `bun run mfs:server`) or run with MFS_MOCK=1'
		);
		if (!to) return;
		let running = false;
		// The run token of the scenario this test started: only with it may the run be stopped.
		let token: string | undefined;
		// Set when the test is over: a run that was still waiting for a free Mock PLC gives up then.
		let over = false;
		// Every run this test started. A test may start one without `await` and fail before it waits
		// for it: that run then ends here, at teardown, and its error must not land in the next test.
		const runs: Promise<unknown>[] = [];
		// How many of them have ended.
		let settled = 0;
		const runScenario: MockPlc['runScenario'] = async (
			scenario,
			{ timeout = 120_000, expectPass = true, hus } = {}
		) => {
			const deadline = Date.now() + timeout;
			const left = () => Math.max(1, deadline - Date.now());
			const body = {
				...(typeof scenario === 'string'
					? { name: scenario }
					: { scenario: { ...scenario, name: undefined }, name: scenario.name }),
				...(hus ? { hus } : {})
			};
			// A shared Mock PLC runs one scenario at a time. While another test's is going on, the start
			// is refused with 423: wait for it within this run's timeout instead of failing.
			const start = async () => {
				if (over) throw new Error('Mock PLC: the test ended before the scenario could start');
				// The run token is chosen here and sent with the start, so it is known before the answer.
				const mine = randomUUID();
				try {
					const answer = await call(to, 'POST', '/scenario/start', body, mine);
					// Noted at once, not after the wait below: should that time out while this start is
					// on its way, the run is still stopped when the test ends.
					running = true;
					// An older Mock PLC makes up the token itself and says it in the answer.
					token = z.object({ token: z.string().optional() }).parse(answer).token ?? mine;
					// Started just as the test ended: the teardown no longer sees it, so it is stopped here.
					if (over) await call(to, 'POST', '/scenario/stop', {}, token).catch(() => undefined);
					return answer;
				} catch (error) {
					if (error instanceof MockPlcError && error.status === TAKEN) return error;
					if (error instanceof NoAnswerError) {
						// The Mock PLC may have started the scenario and only the answer is missing. Nobody
						// else has its token, so it is stopped here, and once more when the test ends.
						running = true;
						token = mine;
						await call(to, 'POST', '/scenario/stop', {}, mine).catch(() => undefined);
						throw new NoAnswerError(
							`${error.message} The scenario may have started all the same; a stop was sent for it.`,
							{ cause: error }
						);
					}
					throw error;
				}
			};
			let started = await start();
			if (started instanceof MockPlcError)
				await base.step('Mock PLC: wait for the running scenario to end', async () => {
					await expect
						.poll(async () => (started = await start()) instanceof MockPlcError, {
							timeout: left(),
							intervals: [500],
							message: started instanceof Error ? started.message : undefined
						})
						.toBe(false);
				});
			let run = RunSchema.parse(started);
			// This run by its token, not "the current run": on a shared Mock PLC the next caller's
			// scenario can start the moment this one ends, before it was read here.
			const refresh = async () => {
				const state = token
					? await call(to, 'GET', '/scenario/own', undefined, token)
					: await call(to, 'GET', '/scenario');
				run = RunSchema.nullable().parse(state) ?? run;
				return run;
			};

			for (const [index, { title }] of run.steps.entries()) {
				await base.step(`Mock PLC: ${title}`, async () => {
					await expect
						.poll(
							async () => {
								const step = (await refresh()).steps[index];
								return ended(run) || step?.status === 'done' || step?.status === 'failed';
							},
							{ timeout: left(), intervals: [100], message: `scenario step "${title}"` }
						)
						.toBe(true);
					const step = run.steps[index];
					if (expectPass && step?.status === 'failed')
						throw new Error(step.detail ?? 'step failed');
				});
				if (run.status === 'failed' || run.status === 'stopped') break;
			}
			await base.step('Mock PLC: expected results', async () => {
				await expect
					.poll(async () => ended(await refresh()), {
						timeout: left(),
						intervals: [100],
						message: `scenario "${run.title}" to end`
					})
					.toBe(true);
			});
			running = false;

			await testInfo.attach(`Mock PLC scenario: ${run.title}`, {
				body: `${summary(run)}\n\n${JSON.stringify(run, null, 2)}`,
				contentType: 'text/plain'
			});
			if (expectPass && run.status !== 'passed') throw new Error(summary(run));
			return run;
		};
		await use({
			runScenario(scenario, options) {
				const run = runScenario(scenario, options);
				// Its failure counts as seen: the test gets it from `await run`, and a test that never
				// comes to that line fails with its own error only.
				runs.push(
					(async () => {
						await run.catch(() => undefined);
						settled += 1;
					})()
				);
				return run;
			}
		});
		over = true;
		// Still going on although the test body is through: nobody waited for it.
		const forgotten = settled < runs.length;
		// A scenario still running when the test ends (timeout, failed check in the test) is
		// stopped, so the next test finds the Mock PLC free.
		if (running) await call(to, 'POST', '/scenario/stop', {}, token).catch(() => undefined);
		// A run nobody waited for notices the stop at its next look and ends. Wait for that, so that
		// none of its steps goes on into the next test; a run that hangs does not hold up the teardown.
		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([
			Promise.all(runs),
			new Promise((resolve) => {
				timer = setTimeout(resolve, SETTLE_MS);
			})
		]);
		clearTimeout(timer);
		// A test that failed has said why. One that got through without waiting for its scenario must not
		// pass: the scenario was stopped half-way, and nothing it was to show has been checked.
		if (forgotten && testInfo.status === 'passed')
			throw new Error(
				'Mock PLC: the test ended while a scenario it started was still running, so the scenario was stopped. A scenario started without `await` (`const run = mfs.runScenario(…)`) must be waited for with `await run` before the test ends.'
			);
	}
});

export { expect };
export type { Locator, Page } from './index';
