import { describe, expect, test } from 'vitest';
import { REPORT_MARKER } from '../../../sap-tests/sap-plugin/preflight-problems.ts';
import { checkRefusal, checkSystems, lastPreflight, readReport } from './preflight.js';

/** What the program writes: its answer on a line after the marker. */
const out = (answer: unknown) => `\n${REPORT_MARKER}${JSON.stringify(answer)}\n`;

const report = {
	checkedAt: '2026-12-18T10:00:00.000Z',
	groups: [
		{
			id: 'api',
			checks: [
				{ kind: 'service', name: 'API_SALES_ORDER_SRV' },
				{ kind: 'testData', name: 'customer-blocked', problem: 'customerNotBlocked' }
			]
		}
	]
};

describe('the preflight program’s answer', () => {
	test('is read when it has the expected form', () => {
		expect(readReport(out(report))).toEqual({ report });
	});

	test('is found after what the SAP Cloud SDK logged to the same output', () => {
		const log = '[2026-12-18] WARN (http-proxy-util): The no_proxy env contains a wildcard\n';
		expect(readReport(`${log}${out(report)}`)).toEqual({ report });
		// The answer without its marker, as an older program wrote it, is not read.
		expect(readReport(JSON.stringify(report))).toMatchObject({ failed: 'unavailable' });
	});

	test('counts as no answer when it is not JSON, has an unknown code or more fields', () => {
		expect(readReport('Error: something')).toMatchObject({ failed: 'unavailable' });
		const unknown = structuredClone(report);
		unknown.groups[0]!.checks[1]!.problem = 'somethingNew';
		expect(readReport(out(unknown))).toMatchObject({ failed: 'unavailable' });
		// A field the app does not read could carry a value of the system: refused, not passed on.
		const more = {
			...report,
			groups: [{ id: 'api', checks: [{ kind: 'service', name: 'X', customer: '1000' }] }]
		};
		expect(readReport(out(more))).toMatchObject({ failed: 'unavailable' });
	});
});

const noSettings = () => Promise.resolve({});

/** The next of `list`, which a test gives as many as it asks for. */
function next<T>(list: T[]): T {
	const item = list.shift();
	if (item === undefined) throw new Error('asked once more than the test expects');
	return item;
}

describe('checking the systems', () => {
	test('runs the program with the run’s settings and target, and keeps the answer', async () => {
		const seen: NodeJS.ProcessEnv[] = [];
		const result = await checkSystems('qas', {
			settings: () => Promise.resolve({ SAP_URL: 'https://s4.example.com' }),
			program: (env) => {
				seen.push(env);
				return Promise.resolve({ stdout: out(report) });
			}
		});
		expect(result).toEqual({ report });
		expect(seen[0]).toMatchObject({ SAP_URL: 'https://s4.example.com', SAP_TEST_TARGET: 'qas' });
		expect(lastPreflight('qas')).toEqual({ report });
		expect(lastPreflight()).toBeUndefined();
	});

	test('a second request while one goes gets the same answer', async () => {
		let calls = 0;
		const answer = Promise.withResolvers<{ stdout: string }>();
		const program = () => {
			calls += 1;
			return answer.promise;
		};
		const first = checkSystems(undefined, { program, settings: noSettings });
		const second = checkSystems(undefined, { program, settings: noSettings });
		answer.resolve({ stdout: out(report) });
		expect(await first).toEqual(await second);
		expect(calls).toBe(1);
	});

	test('the marks of refused sign-ins go back to the next check, never to the page', async () => {
		const mark = 'a'.repeat(32);
		const refused = {
			checkedAt: report.checkedAt,
			groups: [
				{
					id: 'sap',
					checks: [{ kind: 'user', name: 'sales-2', problem: 'refused', fingerprint: mark }]
				}
			]
		};
		const seen: NodeJS.ProcessEnv[] = [];
		const program = (env: NodeJS.ProcessEnv) => {
			seen.push(env);
			return Promise.resolve({ stdout: out(refused) });
		};
		const first = await checkSystems('marks', { program, settings: noSettings });
		expect(JSON.stringify(first)).not.toContain(mark);
		expect(JSON.stringify(lastPreflight('marks'))).not.toContain(mark);
		expect(seen[0]?.SAP_PREFLIGHT_REFUSED).toBe('');
		expect(seen[0]?.SAP_PREFLIGHT_KEY).toMatch(/^[0-9a-f]{64}$/);
		await checkSystems('marks', { program, settings: noSettings });
		expect(seen[1]?.SAP_PREFLIGHT_REFUSED).toBe(mark);
		// The same key for as long as the app runs, so the marks stay comparable.
		expect(seen[1]?.SAP_PREFLIGHT_KEY).toBe(seen[0]?.SAP_PREFLIGHT_KEY);
	});

	test('a refused sign-in is tried again half an hour after its last try', async () => {
		const mark = 'b'.repeat(32);
		const answer = {
			checkedAt: report.checkedAt,
			groups: [
				{
					id: 'api',
					checks: [{ kind: 'service', name: '', problem: 'refused', fingerprint: mark }]
				}
			]
		};
		const handed: (string | undefined)[] = [];
		const program = (env: NodeJS.ProcessEnv) => {
			handed.push(env.SAP_PREFLIGHT_REFUSED);
			return Promise.resolve({ stdout: out(answer) });
		};
		// Later than the marks of the tests before: those are past their half hour.
		const start = Date.now() + 24 * 3_600_000;
		const at = (minutes: number) => ({
			program,
			settings: noSettings,
			clock: () => start + minutes * 60_000
		});
		await checkSystems('retry', at(0));
		// Handed back, so not tried: it keeps the time of its try.
		await checkSystems('retry', at(20));
		// Half an hour after the try: tried again, and refused again from now.
		await checkSystems('retry', at(31));
		await checkSystems('retry', at(40));
		expect(handed).toEqual(['', mark, '', mark]);
	});

	test('a sign-in refused on one landscape is not tried on another, nor after no answer', async () => {
		const mark = 'c'.repeat(32);
		const answer = {
			checkedAt: report.checkedAt,
			groups: [
				{ id: 'ewm', checks: [{ kind: 'user', name: '', problem: 'refused', fingerprint: mark }] }
			]
		};
		const handed: (string | undefined)[] = [];
		// Two answers, then a program that gave none, then an answer again.
		const replies: ({ stdout: string } | { failed: 'unavailable' })[] = [
			{ stdout: out(answer) },
			{ stdout: out(answer) },
			{ failed: 'unavailable' },
			{ stdout: out(answer) }
		];
		const start = Date.now() + 48 * 3_600_000;
		const options = {
			settings: noSettings,
			clock: () => start,
			program: (env: NodeJS.ProcessEnv) => {
				handed.push(env.SAP_PREFLIGHT_REFUSED);
				return Promise.resolve(next(replies));
			}
		};
		await checkSystems('dev', options);
		await checkSystems('qa', options);
		await checkSystems('qa', options);
		await checkSystems('dev', options);
		expect(handed).toEqual(['', mark, mark, mark]);
	});

	test('a program that failed is kept as such', async () => {
		const result = await checkSystems('dev', {
			settings: noSettings,
			program: () => Promise.resolve({ failed: 'broken' })
		});
		expect(result).toMatchObject({ failed: 'broken' });
		expect(lastPreflight('dev')).toMatchObject({ failed: 'broken' });
	});
});

describe('who may check the systems, and when', () => {
	const landscapes = [
		{ id: 'dev', protected: false },
		{ id: 'preprod', protected: true }
	];
	const member = { landscapes, signInOn: true, admin: false, blocked: undefined };

	test('anyone signed in on a landscape that is not protected, and on each system’s first target', () => {
		expect(checkRefusal('dev', member)).toBeUndefined();
		expect(checkRefusal(undefined, member)).toBeUndefined();
	});

	test('a protected landscape only an admin, unless sign-in is off', () => {
		expect(checkRefusal('preprod', member)).toEqual({ kind: 'admin' });
		expect(checkRefusal('preprod', { ...member, admin: true })).toBeUndefined();
		expect(checkRefusal('preprod', { ...member, signInOn: false })).toBeUndefined();
	});

	test('no landscape systems.json does not have, and nothing while the mock holds runs back', () => {
		expect(checkRefusal('qas', { ...member, admin: true })).toEqual({ kind: 'unknown' });
		const blocked = { ...member, admin: true, blocked: 'The OData mock stopped.' };
		expect(checkRefusal('dev', blocked)).toEqual({
			kind: 'blocked',
			text: 'The OData mock stopped.'
		});
		expect(checkRefusal(undefined, blocked)).toMatchObject({ kind: 'blocked' });
	});
});
