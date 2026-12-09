// Test files the Test Lab app tells Playwright to leave out, as nobody has read the code an AI
// assistant wrote in them (sap-plugin/unread.ts).
import { test, expect } from '../../sap-plugin';
import { unreadIgnore } from '../../sap-plugin/unread';

test('SAP_TESTS_UNREAD names the files no project loads', () => {
	expect(unreadIgnore(undefined)).toEqual([]);
	expect(unreadIgnore('[]')).toEqual([]);
	const [pattern] = unreadIgnore('["fiori/add (1).spec.ts"]');
	expect(pattern?.test('/repo/sap-tests/tests/fiori/add (1).spec.ts')).toBe(true);
	expect(pattern?.test(String.raw`C:\repo\sap-tests\tests\Fiori\ADD (1).spec.ts`)).toBe(true);
	expect(pattern?.test('/repo/sap-tests/tests/fiori/xadd (1).spec.ts')).toBe(false);
	expect(pattern?.test('/repo/sap-tests/tests/fiori/add (1).spec.ts.bak')).toBe(false);
});

test('SAP_TESTS_UNREAD that is no such list stops the run, rather than leave nothing out', () => {
	for (const wrong of ['{', '"a.spec.ts"', '[1]', '[""]', '["../a.spec.ts"]', '["/a.spec.ts"]'])
		expect(() => unreadIgnore(wrong), wrong).toThrow(/SAP_TESTS_UNREAD must be/);
});
