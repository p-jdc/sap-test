// KI-generiert, geprüft von: <Name>
// Smoke tests in WebGUI: each test user of systems.json is signed in and its session opens
// WebGUI, and each critical transaction of sap-tests/smoke.ts opens its first screen. The users
// start with the session the sign-in setup saved for them (README, "Test users per role"); a user
// that is not set up is skipped, and one whose sign-in failed fails. The transactions open as the
// system's own user (SAP_USERNAME). Nothing is entered or saved. Written after WebGUI's standard
// screens and not yet run on SAP: record the steps again if a field does not fit.
import { test, expect, signInSystems } from '../../sap-plugin';
import { field, readStatusBar, runTransaction } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import { transactions } from '../../smoke';

/** The test users of the systems whose tests are in this folder. */
const users = signInSystems()
	.filter((system) => system.tests.includes('webgui'))
	.flatMap((system) => system.users ?? []);

for (const { id } of users)
	test.describe(`test user ${id}`, () => {
		test.use({ user: { id } });

		test(`${id} is signed in: its session opens WebGUI`, async ({ page }) => {
			requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
			await page.SAPLogin(
				process.env.SAP_USERNAME!,
				process.env.SAP_PASSWORD!,
				process.env.SAP_URL
			);
			// The command field is there only once signed in, not on the login page.
			await expect(page.getByRoleSID('okCode', {})).toBeVisible();
			expect((await readStatusBar(page)).type, 'no error after signing in').not.toBe('E');
		});
	});

for (const { tcode, field: name } of transactions)
	test(`${tcode} opens its first screen`, async ({ page }) => {
		requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
		await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
		await runTransaction(page, tcode);
		// Not authorized, or no such transaction: an error, and SAP stays on the screen it was on.
		const { type, text } = await readStatusBar(page);
		expect(['E', 'A'], `${tcode}: ${text}`).not.toContain(type);
		await expect(field(page, name), `${tcode} shows ${name}`).toBeVisible();
	});
