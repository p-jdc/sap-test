import { expect, test } from 'vitest';
import { settingProblem } from './setting-value.js';

test('a URL setting must be a full URL', () => {
	expect(settingProblem('SAP_URL', 'sap.example.com')).toMatch(/full URL/);
	expect(settingProblem('SAP_URL', 'https://sap.example.com/fiori?sap-client=100')).toBeUndefined();
});

test('an address must use https, except on this computer', () => {
	for (const name of ['SAP_URL', 'ARIBA_URL', 'SAP_API_URL'])
		expect(settingProblem(name, 'http://sap.example.com')).toMatch(/must start with https:\/\//);
	expect(settingProblem('SAP_API_URL', 'http://127.0.0.1:4010')).toBeUndefined();
	expect(settingProblem('SAP_URL', 'http://localhost:4999/launchpad')).toBeUndefined();
});

test('the API address is a host without a path, because the clients add the service path', () => {
	expect(settingProblem('SAP_API_URL', 'https://sap.example.com')).toBeUndefined();
	expect(settingProblem('SAP_API_URL', 'https://sap.example.com:44300/')).toBeUndefined();
	expect(settingProblem('SAP_API_URL', 'https://sap.example.com/sap/opu/odata')).toBe(
		'SAP_API_URL must be the host only, without a path: https://sap.example.com'
	);
	expect(settingProblem('SAP_API_URL', 'https://sap.example.com/?sap-client=100')).toMatch(
		/host only/
	);
});

test('the SAP client is three digits', () => {
	expect(settingProblem('SAP_CLIENT', '002')).toBeUndefined();
	expect(settingProblem('SAP_CLIENT', '2')).toMatch(/three digits/);
	expect(settingProblem('SAP_CLIENT', 'abc')).toMatch(/three digits/);
});

test('an SAP system for IDocs is a host with https and a three-digit client, as the sender adds the path', () => {
	expect(settingProblem('IDOC_EWM_URL', 'https://ewm.example.com:44300')).toBeUndefined();
	expect(settingProblem('IDOC_S4_URL', 'https://s4.example.com/sap/bc/srt/idoc')).toMatch(
		/host only/
	);
	expect(settingProblem('IDOC_S4_URL', 'http://s4.example.com')).toMatch(/https/);
	expect(settingProblem('IDOC_EWM_CLIENT', '100')).toBeUndefined();
	expect(settingProblem('IDOC_S4_CLIENT', '1000')).toMatch(/three digits/);
});

test('Octane is the server without /ui, with https, and the space and workspace are numbers', () => {
	expect(settingProblem('OCTANE_URL', 'https://octane.example.com')).toBeUndefined();
	expect(settingProblem('OCTANE_URL', 'https://example.com/octane')).toBeUndefined();
	expect(
		settingProblem('OCTANE_URL', 'https://octane.example.com/ui/?p=1001/1002#/my-work')
	).toMatch(/without \/ui.*https:\/\/octane\.example\.com\./);
	expect(settingProblem('OCTANE_URL', 'http://octane.example.com')).toMatch(/https/);
	expect(settingProblem('OCTANE_SHARED_SPACE', '1001')).toBeUndefined();
	expect(settingProblem('OCTANE_WORKSPACE', '1001/1002')).toMatch(/must be a number/);
});

test('Signavio is the host of the workspace alone, and the workspace ID has letters and digits', () => {
	expect(settingProblem('SIGNAVIO_URL', 'https://editor.signavio.com')).toBeUndefined();
	expect(
		settingProblem('SIGNAVIO_URL', 'https://editor.signavio.com/p/explorer#/directory/a1')
	).toBe(
		"SIGNAVIO_URL must be the workspace's host only, without a path: https://editor.signavio.com"
	);
	expect(settingProblem('SIGNAVIO_URL', 'http://editor.signavio.com')).toMatch(/https/);
	expect(settingProblem('SIGNAVIO_TENANT', 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).toBeUndefined();
	expect(settingProblem('SIGNAVIO_TENANT', 'my workspace')).toMatch(/workspace ID/);
});

test('the self-signed host is a host name or IP address only', () => {
	expect(settingProblem('SAP_SELF_SIGNED_HOST', '203.0.113.10')).toBeUndefined();
	expect(settingProblem('SAP_SELF_SIGNED_HOST', 'S4H.Trial.Internal')).toBeUndefined();
	expect(settingProblem('SAP_SELF_SIGNED_HOST', 's4h-trial')).toBeUndefined();
	// A public name can have a proper certificate: no exception for it.
	expect(settingProblem('SAP_SELF_SIGNED_HOST', 'S4H.Trial.Example.com')).toMatch(/public name/);
	for (const value of [
		'https://203.0.113.10',
		'203.0.113.10:44301',
		'203.0.113.10/sap',
		'',
		'two words'
	])
		expect(settingProblem('SAP_SELF_SIGNED_HOST', value)).toMatch(/host name or IP address only/);
});

test('other settings take any value', () => {
	expect(settingProblem('SAP_API_USERNAME', 'ANY USER')).toBeUndefined();
});
