import { describe, expect, test } from 'vitest';
import { isSignOut, kindLabel } from './format.js';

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
