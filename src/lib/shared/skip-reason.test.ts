import { describe, expect, test } from 'vitest';
import { needsSettings, skipContext, skipText, skipWhy, type SkipContext } from './skip-reason.js';
import { notReadyReason } from '../../../sap-tests/sap-plugin/preflight-problems.ts';

const SAP = {
	id: 'sap',
	title: 'S/4HANA',
	env: { url: 'SAP_URL', user: 'SAP_USER', password: 'SAP_PASSWORD' }
} as const;
const EWM = {
	id: 'ewm',
	title: 'EWM',
	env: { url: 'EWM_URL', user: 'EWM_USER', password: 'EWM_PASSWORD' }
} as const;
const ctx = (extra: Partial<SkipContext> = {}): SkipContext => ({
	systems: [SAP, EWM],
	tests: [],
	...extra
});
const signIn = (title: string, status: 'failed' | 'timedOut' | 'passed' | 'skipped') => ({
	setup: true,
	status,
	title: `sign in to ${title}`
});

describe('skipWhy', () => {
	test('names the system whose settings the test found missing', () => {
		const why = skipWhy(
			{ skip: { kind: 'skip', reason: 'missing env: EWM_URL, EWM_PASSWORD' } },
			ctx({ system: { id: 'sap', title: 'S/4HANA' } })
		);
		expect(why).toEqual({ why: 'system', system: 'EWM', settings: ['EWM_URL', 'EWM_PASSWORD'] });
		expect(skipText(why)).toBe(
			'This test did not run because the connection to EWM is not set up.'
		);
		expect(needsSettings(why)).toBe(true);
	});

	test('settings of no system, or of two, are listed by name', () => {
		expect(skipWhy({ skip: { kind: 'skip', reason: 'missing env: IDOC_HUB_URL' } }, ctx())).toEqual(
			{
				why: 'settings',
				settings: ['IDOC_HUB_URL']
			}
		);
		// The connection of the API tests is named as Settings names it.
		expect(
			skipWhy(
				{ skip: { kind: 'skip', reason: 'missing env: SAP_API_URL, SAP_API_PASSWORD' } },
				ctx()
			)
		).toMatchObject({ why: 'system', system: 'SAP services (API)' });
		const two = skipWhy({ skip: { kind: 'skip', reason: 'missing env: SAP_URL, EWM_URL' } }, ctx());
		expect(skipText(two)).toContain('SAP_URL, EWM_URL');
	});

	test('a test marked as not ready says so, whatever else went on in the run', () => {
		const why = skipWhy(
			{ skip: { kind: 'fixme' } },
			ctx({ system: { id: 'sap', title: 'S/4HANA' }, tests: [signIn('S/4HANA', 'failed')] })
		);
		expect(why).toEqual({ why: 'notReady' });
		expect(skipText(why)).toContain('marked as not ready');
		expect(needsSettings(why)).toBe(false);
	});

	test('data that no longer holds in the system is said in the page language', () => {
		const reason = notReadyReason('customer-blocked', 'customerNotBlocked');
		const why = skipWhy({ skip: { kind: 'skip', reason } }, ctx());
		expect(why).toEqual({
			why: 'environment',
			entry: 'customer-blocked',
			problem: 'customerNotBlocked'
		});
		expect(skipText(why)).toBe(
			'This test did not run because its test data no longer holds in the system: “customer-blocked”, the customer no longer has an order block in its sales area. Pass this on to whoever maintains the test data.'
		);
		expect(skipText(why, 'de')).toContain('keine Auftragssperre mehr');
		expect(needsSettings(why)).toBe(false);
		// A code this version does not know stays the test's own words.
		const unknown = skipWhy(
			{ skip: { kind: 'skip', reason: 'system not ready: test data "x" (somethingNew): …' } },
			ctx()
		);
		expect(unknown.why).toBe('other');
	});

	test('missing test data, a missing Mock PLC and any other reason', () => {
		expect(
			skipWhy({ skip: { kind: 'skip', reason: 'no test data "customer" in data/q.json' } }, ctx())
		).toEqual({ why: 'testData', entry: 'customer' });
		expect(
			skipWhy(
				{ skip: { kind: 'skip', reason: 'test data "plant" needed: set SAP_TEST_DATA to …' } },
				ctx()
			)
		).toEqual({ why: 'testData', entry: 'plant' });
		expect(
			skipWhy(
				{ skip: { kind: 'skip', reason: 'MFS_EMULATOR_URL is not set: start a Mock PLC' } },
				ctx()
			)
		).toEqual({ why: 'mockPlc' });
		const other = skipWhy({ skip: { kind: 'skip', reason: 'Windows has no file modes.' } }, ctx());
		expect(skipText(other)).toBe(
			'This test was skipped. The reason the test gives: Windows has no file modes.'
		);
	});

	test('without a reason of its own, the failed sign-in of its system is the reason', () => {
		const tests = [signIn('S/4HANA', 'timedOut'), signIn('EWM', 'passed')];
		expect(skipWhy({}, ctx({ tests, system: { id: 'sap', title: 'S/4HANA' } }))).toEqual({
			why: 'signIn',
			system: 'S/4HANA'
		});
		// The system is not the one whose sign-in failed by today's lists, which may have changed
		// since the run: the failed sign-in is still the reason, without a name.
		expect(skipWhy({}, ctx({ tests, system: { id: 'ewm', title: 'EWM' } }))).toEqual({
			why: 'signIn'
		});
		// A test whose file is gone or renamed since has no system at all.
		expect(skipWhy({}, ctx({ tests }))).toEqual({ why: 'signIn' });
		// What the test said itself still comes first.
		expect(skipWhy({ skip: { kind: 'fixme' } }, ctx({ tests }))).toEqual({ why: 'notReady' });
		// A sign-out that failed says nothing about the tests.
		const out = [{ setup: true, status: 'failed' as const, title: 'sign out of S/4HANA' }];
		expect(skipWhy({}, ctx({ tests: out, system: { id: 'sap', title: 'S/4HANA' } }))).toEqual({
			why: 'unknown'
		});
	});

	test('a failed sign-in of a system that is no longer listed still counts', () => {
		expect(skipWhy({}, ctx({ tests: [signIn('Old system', 'failed')] }))).toEqual({
			why: 'signIn'
		});
	});

	test('an older run without reasons: a guess from the settings of today, worded as one', () => {
		const system = { id: 'ewm', title: 'EWM' };
		const why = skipWhy({}, ctx({ system, isSet: (name) => name !== 'EWM_PASSWORD' }));
		expect(why).toEqual({ why: 'likelySystem', system: 'EWM' });
		expect(skipText(why)).toContain('likely reason');
		expect(skipWhy({}, ctx({ system, isSet: () => true }))).toEqual({ why: 'unknown' });
		expect(skipWhy({}, ctx({ system }))).toEqual({ why: 'unknown' });
	});
});

describe('skipContext', () => {
	test('finds the system of the file and reads the settings', () => {
		const made = skipContext('fiori/order.spec.ts', {
			specs: [{ file: 'fiori/order.spec.ts', system: 'sap', systemTitle: 'S/4HANA' }],
			env: { systems: [], vars: [{ name: 'SAP_URL', set: true }] }
		});
		expect(made.system).toEqual({ id: 'sap', title: 'S/4HANA' });
		expect(made.isSet?.('SAP_URL')).toBe(true);
		expect(made.isSet?.('SAP_USER')).toBe(false);
		expect(skipContext('demo/a.spec.ts', {})).toEqual({ systems: [], tests: [] });
	});
});

test('says why a test was skipped in German', () => {
	expect(skipText({ why: 'system', system: 'S/4HANA', settings: [] }, 'de')).toBe(
		'Dieser Test lief nicht, weil die Verbindung zu S/4HANA nicht eingerichtet ist.'
	);
	expect(skipText({ why: 'system', system: 'SAP services (API)', settings: [] }, 'de')).toContain(
		'SAP-Services (API)'
	);
	expect(skipText({ why: 'unknown' }, 'de')).toBe(
		'Dieser Test wurde übersprungen, und der Lauf hat nicht festgehalten, warum.'
	);
});
