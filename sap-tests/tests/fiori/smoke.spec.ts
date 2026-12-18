// KI-generiert, geprüft von: <Name>
// Smoke tests in Fiori: the launchpad loads for each test user of systems.json, and each critical
// app of sap-tests/smoke.ts opens its first screen. The users start with the session the sign-in
// setup saved for them (README, "Test users per role"); a user that is not set up is skipped, and
// one whose sign-in failed fails. The apps open as the system's own user (SAP_USERNAME). The
// launchpad is on the host of SAP_URL, at the path the system's test data names (`launchpad` of
// 'fiori-draft-app-sales-order'), else at that of sap-tests/smoke.ts; without the entry the tests
// are not skipped. Nothing is entered or saved.
// Written after the standard launchpad and Fiori elements and not yet run on SAP: record the steps
// again with the recorder if a control does not fit.
import { test, expect, signInSystems, testDataInFile, type Page } from '../../sap-plugin';
import { visible } from '../../helpers/fiori';
import { requireEnv } from '../../helpers/env';
import { apps, defaultLaunchpad } from '../../smoke';

/** The test users of the systems whose tests are in this folder. */
const users = signInSystems()
	.filter((system) => system.tests.includes('fiori'))
	.flatMap((system) => system.users ?? []);

/**
 * The launchpad of `system` on the host of SAP_URL, at `intent`: SAP_URL itself may name WebGUI or
 * the host.
 */
function launchpadAt(system: string | undefined, intent: string) {
	const ofSystem = signInSystems().find((s) => s.id === system);
	const path =
		testDataInFile(ofSystem, 'fiori-draft-app-sales-order')?.launchpad ?? defaultLaunchpad;
	const sapUrl = new URL(process.env.SAP_URL!);
	const url = new URL(path, sapUrl.origin);
	url.search = sapUrl.search;
	url.hash = intent;
	return url.href;
}

/** The launchpad's header: ShellHeader in the classic shell, a ShellBar in newer releases. */
const shellHeader = (page: Page) =>
	visible(page.getByRoleUI5('ShellHeader').or(page.getByRoleUI5('ShellBar')));

const open = (page: Page, system: string | undefined, intent: string) =>
	page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, launchpadAt(system, intent));

for (const { id } of users)
	test.describe(`test user ${id}`, () => {
		test.use({ user: { id } });

		test(`${id} is signed in: the launchpad loads`, async ({ page, system }) => {
			requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
			await open(page, system, 'Shell-home');
			await expect(shellHeader(page)).toBeVisible();
		});
	});

for (const { name, intent, control } of apps)
	test(`${name} opens its first screen`, async ({ page, system }) => {
		requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
		await open(page, system, intent);
		await expect(shellHeader(page)).toBeVisible();
		// Not assigned to the user, or failing to start: the launchpad shows an error instead.
		await expect(visible(page.getByRoleUI5(control)), `${name} shows a ${control}`).toBeVisible();
	});
