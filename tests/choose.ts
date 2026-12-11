import type { Locator } from '@playwright/test';

/**
 * Chooses an option of a select. The option is waited for before the select is opened: a page's
 * data arrives after the page, and a select that is opened while it has no options shows no list.
 * Its options then come into the page without becoming visible, and a click on one waits in vain.
 */
export async function choose(select: Locator, option: Locator): Promise<void> {
	await option.waitFor({ state: 'attached' });
	await select.click();
	await option.click();
}
