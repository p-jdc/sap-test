import { describe, expect, test } from 'vitest';
import { isSignOut, kindLabel, scopeLabel } from './format.js';

describe('kindLabel', () => {
	test('names the technology, or for other tests the system they sign in to', () => {
		expect(kindLabel('fiori', 'SAP test system')).toBe('Fiori / UI5');
		expect(kindLabel('webgui')).toBe('SAP WebGUI');
		expect(kindLabel('other', 'SAP Ariba')).toBe('SAP Ariba');
		expect(kindLabel('other')).toBe('Other');
	});
});

describe('isSignOut', () => {
	test('the sign-out after the tests is told apart from the sign-in and from tests', () => {
		expect(isSignOut({ setup: true, title: 'sign out of SAP test system' })).toBe(true);
		expect(isSignOut({ setup: true, title: 'sign in to SAP test system' })).toBe(false);
		// A test of a spec file may be called anything.
		expect(isSignOut({ title: 'sign out of the launchpad' })).toBe(false);
	});
});

test('a run is named by what it holds: all tests, folders, files, single tests', () => {
	expect(scopeLabel([])).toBe('All tests');
	expect(scopeLabel(['fiori', 'fiori/create-order.spec.ts'])).toBe('Fiori tests, Create order');
	expect(scopeLabel(['fiori/create-order.spec.ts:12'])).toBe('One test in Create order');
});

test('single tests of one file are named together, where the first of them stands', () => {
	expect(
		scopeLabel([
			'fiori/order.spec.ts:2',
			'webgui/va01.spec.ts',
			'fiori/order.spec.ts:9',
			'fiori/order.spec.ts:14',
			'fiori/billing.spec.ts:4'
		])
	).toBe('3 tests in Order, Va01, One test in Billing');
});
