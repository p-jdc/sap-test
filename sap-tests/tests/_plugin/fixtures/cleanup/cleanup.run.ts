// Tests whose undo steps tests/_plugin/cleanup.spec.ts checks from outside: the steps run after a
// test ends, so only another run can see what they did. Each step writes a line to CLEANUP_LOG.
import { appendFileSync } from 'node:fs';
import { test, expect, type Cleanup, type Page } from '../../../../sap-plugin';

const log = (line: string) => appendFileSync(process.env.CLEANUP_LOG!, `${line}\n`);

test('page first', async ({ page, cleanup }) => {
	await page.setContent('<p>open</p>');
	cleanup('read the page', async () => {
		log(`page first: ${await page.locator('p').textContent()}`);
	});
});

test('cleanup first', async ({ cleanup, page }) => {
	await page.setContent('<p>open</p>');
	cleanup('read the page', async () => {
		log(`cleanup first: ${await page.locator('p').textContent()}`);
	});
});

/** An undo step that only writes `line` to the log. */
const logs = (line: string) => () => {
	log(line);
	return Promise.resolve();
};

test('without a page', ({ cleanup }) => {
	cleanup('first registered', logs('without a page: first'));
	cleanup('fails', () => Promise.reject(new Error('undo failed')));
	cleanup('last registered', logs('without a page: last'));
});

test('failed test', ({ cleanup }) => {
	cleanup('after a failure', logs('failed test: ran'));
	expect(1, 'fails on purpose').toBe(2);
});

test('timed out', async ({ cleanup }) => {
	test.setTimeout(1_000);
	cleanup('after the timeout', logs('timed out: ran'));
	await new Promise(() => {});
});

test('stopped', async ({ cleanup }) => {
	cleanup('after the stop', logs('stopped: ran'));
	log('stopped: waiting');
	await new Promise(() => {});
});

/** A WebGUI screen with this message in its status bar (sap-plugin/webgui.ts reads it). */
const screen = (text: string, barType: string) =>
	`<div lsdata='{"SID":"wnd[0]","Type":"GuiMainWindow"}'><div id="wnd[0]/sbar_msg" ct="MB" role="note" lsdata='${JSON.stringify({ 0: text, 1: barType, 11: { SID: 'wnd[0]/sbar_msg', Type: 'MESSAGEBAR', messageType: '', applicationText: text } })}'><span>${text}</span></div></div>`;

/** Fails on an error message; its undo step then shows another one, as a cancellation in the UI would. */
async function failOnScreen(page: Page, cleanup: Cleanup) {
	await page.setContent(screen('Order type is not allowed', 'ERROR'));
	cleanup('cancel in the UI', () => page.setContent(screen('Cancelled', 'OK')));
	expect(1, 'fails on purpose').toBe(2);
}

test('page, then cleanup, on a WebGUI screen', async ({ page, cleanup }) => {
	await failOnScreen(page, cleanup);
});

test('cleanup, then page, on a WebGUI screen', async ({ cleanup, page }) => {
	await failOnScreen(page, cleanup);
});
