// Tests whose undo steps tests/_plugin/cleanup.spec.ts checks from outside: the steps run after a
// test ends, so only another run can see what they did. Each step writes a line to CLEANUP_LOG.
import { appendFileSync } from 'node:fs';
import { test, expect } from '../../../../sap-plugin';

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
