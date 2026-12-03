import { test } from '@playwright/test';
import { isHeld } from '../sap-plugin/sign-in-broker';

/**
 * Skips the current test unless every named variable is set (keeps the suite green without an SAP
 * system). A system's password counts as set when the test run holds it: tests start with the
 * saved session and never get the password itself (sap-plugin/sign-in-broker.ts).
 */
export function requireEnv(...names: string[]) {
	const missing = names.filter((n) => !process.env[n] && !isHeld(n));
	test.skip(missing.length > 0, `missing env: ${missing.join(', ')}`);
}
