import { describe, expect, test } from 'vitest';
import { checkSystems, lastPreflight, readReport } from './preflight.js';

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
		expect(readReport(JSON.stringify(report))).toEqual({ report });
	});

	test('counts as no answer when it is not JSON, has an unknown code or more fields', () => {
		expect(readReport('Error: something')).toMatchObject({ failed: 'unavailable' });
		const unknown = structuredClone(report);
		unknown.groups[0]!.checks[1]!.problem = 'somethingNew';
		expect(readReport(JSON.stringify(unknown))).toMatchObject({ failed: 'unavailable' });
		// A field the app does not read could carry a value of the system: refused, not passed on.
		const more = {
			...report,
			groups: [{ id: 'api', checks: [{ kind: 'service', name: 'X', customer: '1000' }] }]
		};
		expect(readReport(JSON.stringify(more))).toMatchObject({ failed: 'unavailable' });
	});
});

const noSettings = () => Promise.resolve({});

describe('checking the systems', () => {
	test('runs the program with the run’s settings and target, and keeps the answer', async () => {
		const seen: NodeJS.ProcessEnv[] = [];
		const result = await checkSystems('qas', {
			settings: () => Promise.resolve({ SAP_URL: 'https://s4.example.com' }),
			program: (env) => {
				seen.push(env);
				return Promise.resolve({ stdout: JSON.stringify(report) });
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
		answer.resolve({ stdout: JSON.stringify(report) });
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
			return Promise.resolve({ stdout: JSON.stringify(refused) });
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
			return Promise.resolve({ stdout: JSON.stringify(answer) });
		};
		const at = (minutes: number) => ({
			program,
			settings: noSettings,
			clock: () => minutes * 60_000
		});
		await checkSystems('retry', at(0));
		// Handed back, so not tried: it keeps the time of its try.
		await checkSystems('retry', at(20));
		// Half an hour after the try: tried again, and refused again from now.
		await checkSystems('retry', at(31));
		await checkSystems('retry', at(40));
		expect(handed).toEqual(['', mark, '', mark]);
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
