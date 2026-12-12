// KI-generiert, geprüft von: <Name>
// Permissions for the first step of the sales chain: a user with the test role "sales" opens
// VA01, a user without it gets an error in the status bar and not the screen. The users come from
// "users" of the SAP system in systems.json (README, "Test users per role"); a test whose users are
// not set up is skipped. Both start with the session the sign-in setup saved for them, so with
// that session page.SAPLogin only opens the address.
import { test, expect } from '../../sap-plugin';
import { expectStatusBar, field, runTransaction } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';

/** The order type on VA01's first screen: there only for a user allowed to create orders. */
const ORDER_TYPE = 'VBAK-AUART';

test.use({ user: { role: 'sales' } });

test('VA01: a user with the sales role opens it, a user without it is refused', async ({
	page,
	sapUser,
	userPage
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');

	await test.step(`${sapUser?.id} opens the first screen of VA01`, async () => {
		await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
		await runTransaction(page, 'VA01');
		await expect(field(page, ORDER_TYPE)).toBeVisible();
	});

	const refused = await userPage({ role: 'sales', without: true });
	await test.step(`${refused.user.id}, without the role, is refused`, async () => {
		await refused.page.SAPLogin(
			process.env.SAP_USERNAME!,
			process.env.SAP_PASSWORD!,
			process.env.SAP_URL
		);
		await runTransaction(refused.page, 'VA01');
		await expectStatusBar(refused.page, 'E');
		await expect(field(refused.page, ORDER_TYPE)).toBeHidden();
	});
});
