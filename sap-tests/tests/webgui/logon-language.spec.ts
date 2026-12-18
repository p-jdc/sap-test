// KI-generiert, geprüft von: <Name>
// The logon language: a sales user signed in in German and one signed in in English open the same
// sales order number in VA03, one of an order the test created over the API and deleted again.
// SAP refuses both with an error, which the plugin reads as type E in either language, and words
// it in each user's language: the two texts differ, and each names the number. The users come from
// "users" of the SAP system in systems.json, chosen by role and language (`sales-de`, `sales-en`;
// README, "Test users per role"); a test whose users are not set up is skipped. The order comes from
// the API, so SAP_API_* must point at the same system and client as SAP_URL. Written after VA03's
// standard screen and not yet run on SAP.
import { test, expect, type Cleanup, type Page } from '../../sap-plugin/odata';
import { expectStatusBar, readStatusBar } from '../../helpers/webgui';
import { requireEnv } from '../../helpers/env';
import {
	deleteByReferenceAfterTest,
	deleteOrder,
	findOrderTemplate,
	newReference,
	readByReference,
	salesOrderDraft
} from '../../helpers/sales-order';
import { openSalesOrder } from '../../blocks/o2c/sales-order';

test.use({ user: { role: 'sales', language: 'DE' } });

/** Opens the order number in VA03 and returns SAP's error, which must be one. */
async function refusedInVA03(page: Page, cleanup: Cleanup, order: string) {
	await page.SAPLogin(process.env.SAP_USERNAME!, process.env.SAP_PASSWORD!, process.env.SAP_URL);
	await openSalesOrder({ page, cleanup }, { salesOrder: order });
	// The type, not the text: it is the same in every language.
	await expectStatusBar(page, 'E');
	return (await readStatusBar(page)).text;
}

test('VA03: SAP refuses a missing order with an error in the language each user signed in with', async ({
	page,
	sapUser,
	userPage,
	sapApi,
	salesOrder,
	cleanup
}) => {
	requireEnv('SAP_URL', 'SAP_USERNAME', 'SAP_PASSWORD');
	const german = sapUser!;
	expect(german.language).toBe('DE');
	// Before the order: without an English sales user the test skips or fails without creating data.
	const english = await userPage({ role: 'sales', language: 'EN' });

	const order = await test.step('a sales order number that no longer exists', async () => {
		const reference = newReference();
		// Also if the deletion below fails: whatever has this reference is deleted after the test.
		deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, reference);
		const draft = salesOrderDraft(
			salesOrder,
			await findOrderTemplate(salesOrder, sapApi),
			reference
		);
		const { salesOrder: created } = await salesOrder.salesOrderApi
			.requestBuilder()
			.create(draft)
			.execute(sapApi);
		expect(created).toBeTruthy();
		await deleteOrder(salesOrder, sapApi, created);
		expect(
			await readByReference(salesOrder, sapApi, reference),
			'the order is deleted'
		).toHaveLength(0);
		return created;
	});

	const [inGerman, inEnglish] =
		await test.step(`${german.id} and ${english.user.id} open order ${order} in VA03`, async () => {
			// The language SAP reports for each session, from the launchpad's start-up service.
			expect((await page.userFormats()).language).toBe('DE');
			expect((await english.page.userFormats()).language).toBe('EN');
			return [
				await refusedInVA03(page, cleanup, order),
				await refusedInVA03(english.page, cleanup, order)
			];
		});

	await test.step('each error is in its own language and names the order', () => {
		for (const text of [inGerman, inEnglish]) expect(text).toContain(order);
		// The same message in two languages: if one session ran in the other's language, both
		// texts would be the same.
		expect(inGerman, `German: "${inGerman}", English: "${inEnglish}"`).not.toBe(inEnglish);
	});
});
