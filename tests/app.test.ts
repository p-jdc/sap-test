import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { choose } from './choose.js';
import type { SeededWorkflow } from './seed-workflow.js';

/** Switches on "Technical details" (kept in localStorage) before the app loads. */
async function technical(page: Page) {
	await page.addInitScript(() => {
		localStorage.setItem('sap-test-lab.technical', '1');
	});
}

test('home page speaks plain language until technical details are switched on', async ({
	page
}) => {
	await page.goto('/');
	await expect(page.getByText('Getting started')).toBeVisible();
	// Without sign-in everyone can change the settings, so the way there is offered ("Change" on a
	// machine where the SAP connection is set up).
	await expect(page.getByRole('link', { name: /^(Open Settings|Change)$/ })).toBeVisible();
	await expect(page.getByText(/Reliability: \d+ of \d+ tests/)).toBeVisible();
	await expect(page.getByText(/Playwright \d/)).toBeHidden();

	await page.locator('ui5-switch[accessible-name="Technical details"]').click();
	await expect(page.getByText(/Playwright \d+\.\d+\.\d+ with SAP plugin/)).toBeVisible();
	// The choice survives a reload.
	await page.reload();
	await expect(page.getByText(/Playwright \d+\.\d+\.\d+ with SAP plugin/)).toBeVisible();
});

test('the blocks page lists the business blocks by process, with their fields and the tests that use them', async ({
	page
}) => {
	await page.goto('/blocks');
	await expect(page.getByText('Order to cash', { exact: true })).toBeVisible();
	await expect(page.getByText('Record to report', { exact: true })).toBeVisible();
	const block = page.locator('ui5-panel[header-text="Create sales order in Fiori"]');
	await expect(block).toBeVisible();
	await block.getByRole('button', { name: 'Expand/Collapse' }).click();
	await expect(block.getByText('soldToParty').first()).toBeVisible();
	await expect(block.getByRole('link', { name: 'reference: create sales order' })).toBeVisible();
	await block.getByRole('link', { name: 'reference: create sales order' }).click();
	// The steps view names the block's step as the block declares it.
	await expect(page.getByText('Create sales order in Fiori: soldToParty')).toBeVisible();
});

test('a new test is recorded or planned by the AI, which is off until it is turned on', async ({
	page
}) => {
	await page.goto('/recorder');
	await expect(page.getByRole('heading', { name: 'Record a test' })).toBeVisible();
	await page.getByRole('option', { name: 'Let the AI plan it' }).click();
	await expect(page).toHaveURL(/\/recorder\?way=plan$/);
	await expect(page.getByRole('heading', { name: 'Plan a test' })).toBeVisible();
	await expect(page.getByText(/^The planner is off\./)).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Plan the tests' })).toHaveAttribute(
		'disabled'
	);
	// An admin turns it on in Settings; the page then no longer says it is off.
	await page.getByRole('link', { name: 'Open Settings' }).click();
	const planner = page.locator('[data-assistant="planner"] ui5-switch');
	await expect(planner).not.toHaveAttribute('checked');
	await planner.click();
	await expect(planner).toHaveAttribute('checked');
	await page.goto('/recorder?way=plan');
	await expect(page.getByRole('heading', { name: 'Plan a test' })).toBeVisible();
	// Until the server has answered, the page looks the same with the planner on or off: wait for
	// its answer, or the check that no "off" message shows passes before it could fail.
	await expect(page.locator('[data-assistant-state]')).toHaveAttribute(
		'data-assistant-state',
		'on'
	);
	await expect(page.getByText(/^The planner is off\./)).toBeHidden();
	await page.goto('/settings');
	await planner.click();
	await expect(planner).not.toHaveAttribute('checked');
	await page.goto('/recorder?way=plan');
	await expect(page.getByText(/^The planner is off\./)).toBeVisible();
	// The choice is in the address: a reload stays on the planner.
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Plan a test' })).toBeVisible();
	await page.getByRole('option', { name: 'Record it yourself' }).click();
	await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible();
});

test('tests are written from a plan by the AI, which is off until it is turned on', async ({
	page
}) => {
	await page.goto('/recorder');
	await page.getByRole('option', { name: 'Let the AI write tests' }).click();
	await expect(page).toHaveURL(/\/recorder\?way=write$/);
	await expect(page.getByRole('heading', { name: 'Write tests from a plan' })).toBeVisible();
	await expect(page.getByText(/^The generator is off\./)).toBeVisible();
	// The plans of sap-tests/specs are offered; the one in the address is chosen.
	await page.goto('/recorder?way=write&plan=shopping-cart-checkout-edge-cases.plan.md');
	await expect(page.locator('#write-plan')).toHaveJSProperty(
		'value',
		'shopping-cart-checkout-edge-cases.plan.md'
	);
	// While the generator is off nothing starts, whatever is filled in.
	const start = page.locator('ui5-button', { hasText: 'Write the tests' });
	await expect(start).toHaveAttribute('disabled');
	await page.locator('#plan-address').locator('input').fill('https://example.org/app');
	await page.getByRole('checkbox', { name: /I have read this plan/ }).click();
	await expect(start).toHaveAttribute('disabled');
	// The planner's page has no generator sessions and the other way round.
	await page.getByRole('option', { name: 'Let the AI plan it' }).click();
	await expect(page.getByRole('heading', { name: 'Plan a test' })).toBeVisible();
	await expect(page.locator('#write-plan')).toHaveCount(0);
});

test('the planner can start from a plan, which is read first', async ({ page }) => {
	// The plan in the address is chosen, and shown to be read.
	await page.goto('/recorder?way=plan&plan=shopping-cart-checkout.plan.md');
	await expect(page.locator('#plan-from')).toHaveJSProperty(
		'value',
		'The plan shopping-cart-checkout.plan.md'
	);
	// The plan is shown rendered from its markdown: its first line is a heading.
	await expect(
		page
			.locator('[data-plan-to-read="shopping-cart-checkout.plan.md"]')
			.getByRole('heading', { level: 1, name: 'Shopping Cart: checkout' })
	).toBeVisible();
	await expect(page.getByText('Notes for the planner')).toBeVisible();
	await expect(
		page.getByRole('checkbox', { name: /The planner replaces it with the plan it completes/ })
	).toBeVisible();
	// Without a plan it is the description that is asked for, and nothing is to be read.
	await page.locator('#plan-from').click();
	await page.getByRole('option', { name: 'A description of the business process' }).click();
	await expect(page.getByText('Business process', { exact: true })).toBeVisible();
	await expect(page.locator('[data-plan-to-read]')).toHaveCount(0);
	await expect(page.getByRole('checkbox', { name: /I have read this plan/ })).toHaveCount(0);
});

test('a workflow starts from a source, which is chosen first', async ({ page }) => {
	await page.goto('/workflows');
	await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible();
	await expect(page.getByText('No workflow yet')).toBeVisible();
	// It starts the planner, which is off: nothing starts, whatever is filled in.
	await expect(page.getByText(/^The planner is off\./)).toBeVisible();
	const start = page.locator('ui5-button', { hasText: 'Start the workflow' });
	await page.locator('#workflow-address').locator('input').fill('https://example.org/app');
	await expect(start).toHaveAttribute('disabled');
	// An address alone is a source: what to test may stay empty, and the page says what follows.
	await expect(page.getByText('What to test', { exact: true })).toBeVisible();
	await expect(
		page.getByText(/^Without a description the plan says what the application does/)
	).toBeVisible();
	// A plan as the source is shown to be read. Imports are sources of their own.
	const source = page.locator('#workflow-source');
	await choose(source, source.locator('ui5-option[data-value="plan"]'));
	await choose(
		page.locator('#workflow-plan'),
		page.locator('#workflow-plan ui5-option[data-value="shopping-cart-checkout.plan.md"]')
	);
	// The plan is shown rendered from its markdown: its first line is a heading.
	await expect(
		page
			.locator('[data-plan-to-read="shopping-cart-checkout.plan.md"]')
			.getByRole('heading', { level: 1, name: 'Shopping Cart: checkout' })
	).toBeVisible();
	await expect(page.getByRole('checkbox', { name: /I have read this plan/ })).toBeVisible();
	await choose(source, source.locator('ui5-option[data-value="octane"]'));
	await expect(page.locator('[data-no-plans]')).toContainText(
		'No test case imported from Octane has a plan yet.'
	);
	await expect(page.locator('[data-plan-to-read]')).toHaveCount(0);
	await page.locator('[data-no-plans]').getByRole('link', { name: 'Import from Octane' }).click();
	await expect(page).toHaveURL(/\/octane$/);
	// A workflow that is not there says so.
	await page.goto('/workflows/000000000000');
	await expect(page.getByText('There is no such workflow.')).toBeVisible();
});

test('a plan is corrected on its page, and a plan changed meanwhile is not overwritten', async ({
	page
}) => {
	const name = 'e2e-corrected.plan.md';
	const file = `sap-tests/specs/${name}`;
	writeFileSync(file, '# E2E plan\n\n1. Open the cart\n');
	try {
		await page.goto(`/recorder?way=write&plan=${name}`);
		const plan = page.locator(`[data-plan-to-read="${name}"]`);
		await expect(plan.getByRole('listitem')).toHaveText(['Open the cart']);
		await plan.locator('ui5-button', { hasText: 'Correct the plan' }).click();
		await plan
			.locator('ui5-textarea')
			.locator('textarea')
			.fill('# E2E plan\n\n1. Open the cart\n2. Pay\n');
		await plan.locator('ui5-button', { hasText: 'Save the plan' }).click();
		await expect(plan.getByRole('listitem')).toHaveText(['Open the cart', 'Pay']);
		expect(readFileSync(file, 'utf8')).toBe('# E2E plan\n\n1. Open the cart\n2. Pay\n');
		// Someone else changes it while this page corrects it: the save is refused.
		await plan.locator('ui5-button', { hasText: 'Correct the plan' }).click();
		writeFileSync(file, '# Changed elsewhere\n');
		await plan.locator('ui5-textarea').locator('textarea').fill('# Mine\n');
		await plan.locator('ui5-button', { hasText: 'Save the plan' }).click();
		await expect(plan.getByText(/changed since you opened it/)).toBeVisible();
		expect(readFileSync(file, 'utf8')).toBe('# Changed elsewhere\n');
	} finally {
		rmSync(file, { force: true });
	}
});

test('a test an AI assistant wrote runs nowhere until someone has read it, and waits on Home', async ({
	page
}) => {
	const file = 'sap-tests/tests/_demo/unread-e2e.spec.ts';
	const title = 'e2e: written by the AI, not read yet';
	// A test that would fail, were it run.
	const code = `import { test, expect } from '../../sap-plugin';\n\ntest('${title}', () => {\n\texpect(1).toBe(2);\n});\n`;
	const record = '.data-e2e/healer-unreviewed.json';
	writeFileSync(file, code);
	writeFileSync(
		record,
		JSON.stringify({
			open: [
				{
					runId: '20260101-000000-e2ee',
					testId: 'generated',
					title: 'sap-tests/specs/e2e.plan.md',
					by: 'generator',
					asked: { by: 'Ana', at: new Date().toISOString() },
					files: {
						[resolve(file)]: {
							before: null,
							healer: createHash('sha256').update(code).digest('hex')
						}
					}
				}
			]
		})
	);
	try {
		await page.goto('/');
		const waiting = page.locator('[data-open-reviews]');
		await expect(waiting).toContainText('Tests the AI wrote from the plan e2e.plan.md');
		await expect(waiting).toContainText('Ana asked for a review');
		// On its own it does not run, and the page says why.
		await page.goto('/flow?key=' + encodeURIComponent(`_demo/unread-e2e.spec.ts::${title}`));
		await page.locator('ui5-button', { hasText: 'Run this test' }).click();
		await expect(page.getByText(/have not been read yet/)).toBeVisible();
		// With the rest of the demo it is left out.
		await page.goto('/');
		// The button at the top: while there are no runs yet, the first step of "getting started" has one
		// with the same text, which comes into the page a moment later.
		await page.locator('ui5-button[icon="lab"]', { hasText: 'Try the demo' }).click();
		await expect(page).toHaveURL(/\/runs\/\d{8}-/);
		// The demo's three tests run to the end (one of them fails on purpose), and not this one.
		await expect(page.getByText('3 of 3 tests')).toBeVisible({ timeout: 60_000 });
		await expect(page.locator('.page-head ui5-tag', { hasText: 'Running' })).toHaveCount(0);
		await expect(page.getByText(title)).toHaveCount(0);
	} finally {
		rmSync(file, { force: true });
		rmSync(record, { force: true });
	}
});

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** Puts workflows into the app's database, or takes them out (seed-workflow.ts, run with Bun). */
function seedWorkflows(change: { put?: SeededWorkflow[]; remove?: string[] }) {
	execFileSync('bun', [resolve('tests/seed-workflow.ts'), JSON.stringify(change)], {
		env: { ...process.env, TEST_APP_DATA_DIR: '.data-e2e' }
	});
}

test('a workflow goes on from its approved plan to tests the generator wrote, which are read and run', async ({
	page
}) => {
	await technical(page);
	const plan = 'e2e-workflow.plan.md';
	const planText = '# E2E workflow\n\n1. Open the app\n   - expect: it opens\n';
	// In a folder the generator may write to: only such a file counts as a test of its session.
	const file = 'sap-tests/tests/fiori/demokit/workflow-e2e.spec.ts';
	const title = 'e2e: written for a workflow';
	const code = `import { test, expect } from '../../../sap-plugin';\n\ntest('${title}', () => {\n\texpect(1).toBe(1);\n});\n`;
	const session = '20260101-000000-e2ef';
	const record = '.data-e2e/healer-unreviewed.json';
	const sessionDir = `.data-e2e/planner/${session}`;
	const written = { id: 'e2e000000001', plan, hash: sha(planText), address: 'https://example.org' };
	const recorded = { ...written, id: 'e2e000000002' };
	const waiting = { ...written, id: 'e2e000000003', queued: true };
	writeFileSync(`sap-tests/specs/${plan}`, planText);
	writeFileSync(file, code);
	// The generator has finished: its session, and its test on the record of unread code.
	mkdirSync(sessionDir, { recursive: true });
	writeFileSync(
		`${sessionDir}/state.json`,
		JSON.stringify({
			id: session,
			flow: `sap-tests/specs/${plan}`,
			target: written.address,
			status: 'finished',
			startedAt: '2026-01-01T00:00:00.000Z',
			finishedAt: '2026-01-01T00:03:00.000Z',
			activity: ['Sets up the page', 'Writes the test'],
			report: 'Wrote **one** test.\n\n- `workflow-e2e.spec.ts`',
			plan: `sap-tests/specs/${plan}`,
			kind: 'write',
			tests: [file]
		})
	);
	writeFileSync(
		record,
		JSON.stringify({
			open: [
				{
					runId: session,
					testId: 'generated',
					title: `sap-tests/specs/${plan}`,
					by: 'generator',
					files: { [resolve(file)]: { before: null, healer: sha(code) } }
				}
			]
		})
	);
	seedWorkflows({ put: [{ ...written, write: session }, recorded, waiting] });
	try {
		// Both wait for a person: Home lists them with what they wait for, and leads to them.
		await page.goto('/');
		const inbox = page.locator('[data-open-workflows]');
		await expect(inbox.locator(`[data-workflow="${written.id}"]`)).toContainText(
			'The AI wrote tests. They wait to be read.'
		);
		await expect(inbox.locator(`[data-workflow="${recorded.id}"]`)).toContainText(
			'The plan is approved. Choose how its tests are written.'
		);
		// The tests are also among the code nobody has read: that entry leads to the workflow too.
		await expect(
			page.locator(`[data-open-reviews] a[href$="/workflows/${written.id}"]`)
		).toBeVisible();
		// The tests wait to be read: the workflow shows them, and the plan can no longer be lost.
		await inbox.locator(`[data-workflow="${written.id}"] a`).click();
		await expect(page).toHaveURL(new RegExp(`/workflows/${written.id}$`));
		const steps = page.locator('ol.steps');
		await expect(steps).toHaveAttribute('data-step', 'reading');
		await expect(page.locator('[data-tests="reading"]')).toContainText('Wrote one test.');
		// The generator's report is shown rendered from its markdown.
		const report = page.locator('[data-tests="reading"] .report');
		await expect(report.locator('strong')).toHaveText('one');
		await expect(report.getByRole('listitem')).toHaveText('workflow-e2e.spec.ts');
		await expect(page.locator(`[data-test="${file}"]`)).toContainText('expect(1).toBe(1)');
		// Read and run: the run is the review, and the workflow is done with its result.
		await page.locator('ui5-button', { hasText: 'I have read it: run' }).click();
		await expect(page).toHaveURL(/\/runs\/\d{8}-/);
		await expect(page.getByText('1 of 1 tests')).toBeVisible({ timeout: 60_000 });
		await page.goto(`/workflows/${written.id}`);
		await expect(steps).toHaveAttribute('data-step', 'done');
		await expect(page.getByText('The tests were read and run.')).toBeVisible();
		await expect(page.locator('[data-run]')).toHaveAttribute('data-run', 'passed');
		await expect(page.locator('ui5-button', { hasText: 'Cancel the workflow' })).toHaveCount(0);

		// The other way: the person records the tests and finishes the workflow.
		await page.goto(`/workflows/${recorded.id}`);
		await expect(steps).toHaveAttribute('data-step', 'approved');
		// The generator is off: the page says so, and recording is still open.
		await expect(page.getByText(/^The generator is off\./)).toBeVisible();
		await expect(
			page.locator('ui5-button', { hasText: 'Let the AI write the tests' })
		).toHaveAttribute('disabled');
		await page.locator('ui5-button', { hasText: 'I record them myself' }).click();
		await expect(steps).toHaveAttribute('data-step', 'recording');
		await expect(page.getByRole('link', { name: 'Open the recorder' })).toBeVisible();
		await page.locator('ui5-button', { hasText: 'The tests are recorded: finish' }).click();
		await expect(steps).toHaveAttribute('data-step', 'done');
		await expect(page.getByText('The tests were recorded.')).toBeVisible();
		// A generator that waited in the queue: its turn comes by itself, and what stood in its
		// way then (here the generator is off) is said on the workflow, which is open again.
		await page.goto(`/workflows/${waiting.id}`);
		await expect(page.locator('[data-queue-problem]')).toContainText(
			/^\s*Its turn in the queue came, but it did not start: The generator is off\./,
			{ timeout: 30_000 }
		);
		await expect(steps).toHaveAttribute('data-step', 'approved');
		// Both are listed as done, and nothing waits on Home any more.
		await page.goto('/');
		await expect(page.locator('ui5-title', { hasText: 'Home' })).toBeVisible();
		await expect(page.locator(`[data-open-workflows] [data-workflow="${written.id}"]`)).toHaveCount(
			0
		);
		await expect(
			page.locator(`[data-open-workflows] [data-workflow="${recorded.id}"]`)
		).toHaveCount(0);
		await page.goto('/workflows');
		await expect(page.locator(`[data-workflow="${written.id}"]`)).toContainText('Done');
		await expect(page.locator(`[data-workflow="${recorded.id}"]`)).toContainText('Done');
	} finally {
		seedWorkflows({ remove: [written.id, recorded.id, waiting.id] });
		rmSync(file, { force: true });
		rmSync(`sap-tests/specs/${plan}`, { force: true });
		rmSync(record, { force: true });
		rmSync(sessionDir, { recursive: true, force: true });
	}
});

test('a workflow whose tests fail in their run waits for a repair, or is finished as it is', async ({
	page
}) => {
	await technical(page);
	const plan = 'e2e-workflow-repair.plan.md';
	const planText = '# E2E workflow repair\n\n1. Open the app\n   - expect: it opens\n';
	const file = 'sap-tests/tests/fiori/demokit/workflow-repair-e2e.spec.ts';
	const title = 'e2e: written for a workflow, and failing';
	const code = `import { test, expect } from '../../../sap-plugin';\n\ntest('${title}', () => {\n\texpect(1).toBe(2);\n});\n`;
	const session = '20260101-000000-e2er';
	const record = '.data-e2e/healer-unreviewed.json';
	const sessionDir = `.data-e2e/planner/${session}`;
	const failing = {
		id: 'e2e000000004',
		plan,
		hash: sha(planText),
		address: 'https://example.org',
		write: session
	};
	writeFileSync(`sap-tests/specs/${plan}`, planText);
	writeFileSync(file, code);
	mkdirSync(sessionDir, { recursive: true });
	writeFileSync(
		`${sessionDir}/state.json`,
		JSON.stringify({
			id: session,
			flow: `sap-tests/specs/${plan}`,
			target: failing.address,
			status: 'finished',
			startedAt: '2026-01-01T00:00:00.000Z',
			finishedAt: '2026-01-01T00:03:00.000Z',
			activity: ['Writes the test'],
			report: 'Wrote one test.',
			plan: `sap-tests/specs/${plan}`,
			kind: 'write',
			tests: [file]
		})
	);
	writeFileSync(
		record,
		JSON.stringify({
			open: [
				{
					runId: session,
					testId: 'generated',
					title: `sap-tests/specs/${plan}`,
					by: 'generator',
					files: { [resolve(file)]: { before: null, healer: sha(code) } }
				}
			]
		})
	);
	seedWorkflows({ put: [failing] });
	try {
		await page.goto(`/workflows/${failing.id}`);
		const steps = page.locator('ol.steps');
		await expect(steps).toHaveAttribute('data-step', 'reading');
		await page.locator('ui5-button', { hasText: 'I have read it: run' }).click();
		await expect(page).toHaveURL(/\/runs\/\d{8}-/);
		await expect(page.getByText('1 of 1 tests')).toBeVisible({ timeout: 60_000 });
		// The run failed: the workflow is not done. It names the test and waits for its repair.
		await page.goto(`/workflows/${failing.id}`);
		await expect(steps).toHaveAttribute('data-step', 'repair');
		await expect(page.locator('[data-run]')).toHaveAttribute('data-run', 'failed');
		await expect(page.locator('[data-failed]')).toContainText(title);
		await expect(page.locator('[data-failed]')).toHaveAttribute('data-settled', 'false');
		await expect(page.locator('ui5-button', { hasText: 'Cancel the workflow' })).toHaveCount(0);
		// Home lists it among the workflows that wait for a person.
		await page.goto('/');
		await expect(
			page.locator(`[data-open-workflows] [data-workflow="${failing.id}"]`)
		).toContainText('Tests failed. Let the healer look at them, or finish the workflow as it is.');
		// The test runs again from the workflow, which stays open and follows that run: it fails
		// again, and can be run once more without a reload.
		await page.goto(`/workflows/${failing.id}`);
		const failed = page.locator('[data-failed]');
		const again = failed.locator('ui5-button', { hasText: 'Run it again' });
		await again.click();
		await expect(failed.getByRole('link', { name: 'Its latest run' })).toBeVisible();
		await expect(failed.locator('ui5-tag', { hasText: 'Failed' })).toBeVisible({ timeout: 60_000 });
		await expect(steps).toHaveAttribute('data-step', 'repair');
		await expect(again).not.toHaveAttribute('disabled');
		// The person leaves the test failing: the workflow is done, and says so.
		await page.locator('ui5-button', { hasText: 'Finish as it is' }).click();
		await expect(steps).toHaveAttribute('data-step', 'done');
		await expect(page.locator('[data-closed]')).toContainText('with tests that still fail');
		await page.goto('/');
		await expect(page.locator('ui5-title', { hasText: 'Home' })).toBeVisible();
		await expect(page.locator(`[data-open-workflows] [data-workflow="${failing.id}"]`)).toHaveCount(
			0
		);
	} finally {
		seedWorkflows({ remove: [failing.id] });
		rmSync(file, { force: true });
		rmSync(`sap-tests/specs/${plan}`, { force: true });
		rmSync(record, { force: true });
		rmSync(sessionDir, { recursive: true, force: true });
	}
});

test('a workflow follows the run of its tests, and a repair of the healer is read and run from it', async ({
	page
}) => {
	await technical(page);
	// Two runs of a test that takes eight seconds: more than the usual time on a slow machine.
	test.setTimeout(120_000);
	const plan = 'e2e-workflow-healed.plan.md';
	const planText = '# E2E workflow healed\n\n1. Open the app\n   - expect: it opens\n';
	const name = 'fiori/demokit/workflow-healed-e2e.spec.ts';
	const file = `sap-tests/tests/${name}`;
	const title = 'e2e: written for a workflow, failing until it is repaired';
	// Slow enough for the page to be opened while the run is going.
	const spec = (expectation: string) =>
		`import { test, expect } from '../../../sap-plugin';\n\ntest('${title}', async () => {\n\tawait new Promise((done) => setTimeout(done, 8000));\n\t${expectation}\n});\n`;
	const code = spec('expect(1).toBe(2);');
	const repaired = spec('expect(1).toBe(1);');
	const session = '20260101-000000-e2eh';
	const record = '.data-e2e/healer-unreviewed.json';
	const sessionDir = `.data-e2e/planner/${session}`;
	const healed = {
		id: 'e2e000000006',
		plan,
		hash: sha(planText),
		address: 'https://example.org',
		write: session
	};
	writeFileSync(`sap-tests/specs/${plan}`, planText);
	writeFileSync(file, code);
	mkdirSync(sessionDir, { recursive: true });
	writeFileSync(
		`${sessionDir}/state.json`,
		JSON.stringify({
			id: session,
			flow: `sap-tests/specs/${plan}`,
			target: healed.address,
			status: 'finished',
			startedAt: '2026-01-01T00:00:00.000Z',
			finishedAt: '2026-01-01T00:03:00.000Z',
			activity: ['Writes the test'],
			report: 'Wrote one test.',
			plan: `sap-tests/specs/${plan}`,
			kind: 'write',
			tests: [file]
		})
	);
	writeFileSync(
		record,
		JSON.stringify({
			open: [
				{
					runId: session,
					testId: 'generated',
					title: `sap-tests/specs/${plan}`,
					by: 'generator',
					files: { [resolve(file)]: { before: null, healer: sha(code) } }
				}
			]
		})
	);
	seedWorkflows({ put: [healed] });
	try {
		await page.goto(`/workflows/${healed.id}`);
		const steps = page.locator('ol.steps');
		await expect(steps).toHaveAttribute('data-step', 'reading');
		await page.locator('ui5-button', { hasText: 'I have read it: run' }).click();
		await expect(page).toHaveURL(/\/runs\/\d{8}-/);
		const run = new URL(page.url()).pathname.split('/').at(-1)!;
		// While the run is going the workflow says so and takes no decision.
		await page.goto(`/workflows/${healed.id}`);
		await expect(steps).toHaveAttribute('data-step', 'testing');
		await expect(page.getByText('The tests were read, and their run is going.')).toBeVisible();
		await expect(page.locator('[data-run]')).toHaveAttribute('data-run', 'running');
		await expect(page.locator('ui5-button', { hasText: 'Cancel the workflow' })).toHaveCount(0);
		await expect(page.locator('ui5-button', { hasText: 'Finish as it is' })).toHaveCount(0);
		// The page follows the run: when it has failed, the workflow waits for a repair, unasked.
		await expect(steps).toHaveAttribute('data-step', 'repair', { timeout: 60_000 });
		const failed = page.locator('[data-failed]');
		await expect(failed).toContainText(title);
		const testId = (await failed.getAttribute('data-failed'))!;

		// The healer cannot work here, so its repair is written as it would leave it: the test
		// file changed, its session ended with the change, and the change on the record of code
		// nobody has read.
		writeFileSync(file, repaired);
		const healerDir = `.data-e2e/runs/${run}/healer`;
		mkdirSync(healerDir, { recursive: true });
		writeFileSync(
			`${healerDir}/${testId}.json`,
			JSON.stringify({
				runId: run,
				testId,
				title,
				location: `${name}:3`,
				status: 'finished',
				startedAt: '2026-01-01T00:10:00.000Z',
				finishedAt: '2026-01-01T00:12:00.000Z',
				activity: ['Runs the test', 'Changes the assertion'],
				lines: [],
				report: 'The assertion compared the **wrong** number.',
				changes: [{ file, diff: '-\texpect(1).toBe(2);\n+\texpect(1).toBe(1);' }]
			})
		);
		writeFileSync(
			`${healerDir}/${testId}.originals.json`,
			JSON.stringify({ [resolve(file)]: { before: code, after: repaired } })
		);
		writeFileSync(
			record,
			JSON.stringify({
				open: [
					{
						runId: run,
						testId,
						title,
						by: 'healer',
						files: { [resolve(file)]: { before: sha(code), healer: sha(repaired) } }
					}
				]
			})
		);
		// The workflow shows the repair where the test failed: what the healer says and changed.
		await page.reload();
		await expect(steps).toHaveAttribute('data-step', 'repair');
		await expect(failed.locator('.report strong')).toHaveText('wrong');
		await expect(failed.locator('pre.diff .add')).toHaveText('+\texpect(1).toBe(1);');
		// Unread, it runs nowhere else: running the test again as it is is refused.
		await failed.locator('ui5-button', { hasText: 'Run it again' }).click();
		await expect(page.locator('ui5-message-strip[design="Negative"]')).toContainText(
			/^The healer's repair of .* has not been read yet\..* does not run\./
		);
		await expect(failed.getByRole('link', { name: 'Its latest run' })).toHaveCount(0);
		// Read and run from the workflow: the run is the review, and the workflow follows it.
		await failed.locator('ui5-button', { hasText: 'Run the repaired test' }).click();
		await expect(failed.getByRole('link', { name: 'Its latest run' })).toBeVisible();
		await expect(failed).toContainText('The test is running.');
		// It passed: nothing fails any more, and the workflow is done without a decision.
		await expect(steps).toHaveAttribute('data-step', 'done', { timeout: 60_000 });
		await expect(page.locator('[data-repaired]')).toContainText(
			'The tests that failed in it passed when they ran again.'
		);
		await expect(page.locator('[data-run]')).toHaveAttribute('data-run', 'failed');
		await page.goto('/');
		await expect(page.locator('ui5-title', { hasText: 'Home' })).toBeVisible();
		await expect(page.locator(`[data-open-workflows] [data-workflow="${healed.id}"]`)).toHaveCount(
			0
		);
	} finally {
		seedWorkflows({ remove: [healed.id] });
		rmSync(file, { force: true });
		rmSync(`sap-tests/specs/${plan}`, { force: true });
		rmSync(record, { force: true });
		rmSync(sessionDir, { recursive: true, force: true });
	}
});

test('a workflow with an approved plan says which test data the plan needs and what is missing', async ({
	page
}) => {
	const plan = 'e2e-workflow-data.plan.md';
	const planText = [
		'# E2E workflow data',
		'',
		'**Test data**',
		'',
		'- `customer-blocked`: a blocked customer',
		'- `e2e-made-up-key` (new): data the catalog does not have',
		'',
		'1. Open the app',
		'   - expect: it opens',
		''
	].join('\n');
	const needing = {
		id: 'e2e000000005',
		plan,
		hash: sha(planText),
		address: 'https://example.org'
	};
	writeFileSync(`sap-tests/specs/${plan}`, planText);
	seedWorkflows({ put: [needing] });
	try {
		await page.goto(`/workflows/${needing.id}`);
		await expect(page.locator('ol.steps')).toHaveAttribute('data-step', 'approved');
		// A key the plan proposes is not in the catalog: tests are not written before it is.
		const data = page.locator('.test-data');
		await expect(data).toHaveAttribute('data-ready', 'false');
		await expect(data.locator('li', { hasText: 'e2e-made-up-key' })).toContainText(
			'Not in the catalog'
		);
		await expect(data.locator('li', { hasText: 'e2e-made-up-key' })).toContainText(
			'data the catalog does not have'
		);
		// A key of the catalog comes with the catalog's words on what the data must be in SAP.
		await expect(data.locator('li', { hasText: 'customer-blocked' })).toContainText(
			'A customer with an order block'
		);
		await expect(data.locator('ui5-button', { hasText: 'Check again' })).toBeVisible();
		await expect(
			page.locator('ui5-button', { hasText: 'Let the AI write the tests' })
		).toHaveAttribute('disabled');
	} finally {
		seedWorkflows({ remove: [needing.id] });
		rmSync(`sap-tests/specs/${plan}`, { force: true });
	}
});

test('tests page lists the demo spec and opens its flow', async ({ page }) => {
	// With this many files the list starts closed; the search opens what it finds.
	await page.goto('/tests?q=create+sales');
	await page.getByRole('link', { name: 'demo: create sales order' }).click();
	await expect(page).toHaveURL(/\/flow\?key=/);
	// start node + 5 steps (beforeEach setContent, 2 fills, click, assert) + end node
	await expect(page.locator('.svelte-flow__node')).toHaveCount(7);
	// Steps read as sentences, not code.
	await expect(page.getByText('Enter “1000” in “Sold-To Party”')).toBeVisible();
	await expect(page.getByText("getByLabel('Sold-To Party')")).toBeHidden();
});

/**
 * Clicks a button that starts a run and gives back what it asked the server to run. Every command
 * sent meanwhile is stopped, so no run starts.
 */
async function askedToRun(page: Page, button: Locator): Promise<string> {
	let asked = '';
	const remote = '**/_app/remote/**';
	await page.route(remote, async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		// SvelteKit sends a command's argument as base64url of its JSON form.
		const payload = /"payload":"([\w-]*)"/.exec(route.request().postData() ?? '')?.[1] ?? '';
		asked = Buffer.from(payload, 'base64url').toString();
		await route.abort();
	});
	// A run of another test in this file keeps the buttons disabled for a moment.
	await expect(button).not.toHaveAttribute('disabled', /.*/, { timeout: 30_000 });
	await button.click();
	await expect.poll(() => asked).toContain('headed');
	await page.unroute(remote);
	return asked;
}

test('the navigation is short in plain view, and the tools come with technical details', async ({
	page
}) => {
	await page.goto('/');
	const top = page.locator('ui5-side-navigation > ui5-side-navigation-item:not([slot])');
	await expect(top).toHaveCount(9);
	const group = (id: string) => page.locator(`ui5-side-navigation-item[data-group="${id}"]`);
	await expect(group('import')).toHaveAttribute('text', 'Bring tests in');
	// One line until it is opened: its pages are listed only then.
	const pages = page.locator('ui5-side-navigation-sub-item[data-href="/uft"]');
	await expect(pages).toBeHidden();
	await group('import').click();
	await expect(pages).toBeVisible();
	await pages.click();
	await expect(page).toHaveURL(/\/uft$/);
	await page.goto('/');
	await expect(group('tools')).toHaveCount(0);

	// A page of a hidden group still opens by its address, and its group shows while it is open.
	await page.goto('/mfs');
	await expect(page.getByRole('heading', { name: 'Mock PLC', exact: true })).toBeVisible();
	await expect(group('tools')).toHaveAttribute('expanded');

	await page.goto('/');
	await expect(group('tools')).toHaveCount(0);
	await page.locator('ui5-switch[accessible-name="Technical details"]').click();
	await expect(group('tools').locator('ui5-side-navigation-sub-item')).toHaveCount(3);
});

test("the tests of the app's own tools are listed, counted and run with technical details only", async ({
	page
}) => {
	await page.goto('/tests');
	await expect(page.locator('ui5-panel.file-panel', { hasText: 'Order form' })).toBeVisible();
	await expect(page.locator('ui5-panel.file-panel', { hasText: 'Sap plugin' })).toHaveCount(0);
	// Said in one line at the end of the list, so nobody wonders where they went.
	await expect(page.locator('.hidden-note')).toContainText(
		/\d+ files with tests of the app's own tools\s+are not listed/
	);
	const plain = await page.locator('ui5-panel.file-panel').count();

	// Home counts the same tests, and its main button leaves the internal ones and the demo out.
	await page.goto('/');
	await expect(page.locator('ui5-tag', { hasText: /Demo: 3/ })).toBeVisible();
	await expect(page.locator('ui5-tag', { hasText: /Other: \d/ })).toHaveCount(0);
	await expect(page.locator('ui5-button', { hasText: 'Run everything' })).toHaveCount(0);
	const asked = await askedToRun(page, page.locator('ui5-button', { hasText: 'Run all tests' }));
	expect(asked).toContain('fiori');
	expect(asked).not.toContain('_demo');
	expect(asked).not.toContain('_plugin');

	await page.locator('ui5-switch[accessible-name="Technical details"]').click();
	await expect(page.locator('ui5-tag', { hasText: /Other: \d/ })).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Run everything' })).toBeVisible();
	await page.goto('/tests');
	await expect(
		page.locator('ui5-panel.file-panel', { hasText: '_plugin/sap-plugin.spec.ts' })
	).toBeVisible();
	expect(await page.locator('ui5-panel.file-panel').count()).toBeGreaterThan(plain);
	await expect(page.locator('.hidden-note')).toHaveCount(0);
});

test('the tests page finds tests by name and keeps the search in the address', async ({ page }) => {
	await page.goto('/tests');
	await page.locator('ui5-input.search input').fill('intentional');
	await expect(page).toHaveURL(/[?&]q=intentional/);
	await expect(page.locator('ui5-panel.file-panel')).toHaveCount(1);
	await expect(
		page.getByRole('link', { name: 'demo: intentional failure (shows trace)' })
	).toBeVisible();
	await expect(page.getByRole('link', { name: 'demo: create sales order' })).toHaveCount(0);
	// The file's button runs the one test that is shown, not the whole file.
	const asked = await askedToRun(page, page.locator('ui5-button', { hasText: 'Run this test' }));
	expect(asked).toMatch(/_demo\/order-form\.spec\.ts:\d+/);

	// The address alone opens the same view, also together with a group.
	await page.goto('/tests?show=surface%3Ademo&q=hint');
	await expect(page.locator('ui5-table-row')).toHaveCount(1);
	await expect(
		page.getByRole('link', { name: 'demo: save without material shows hint' })
	).toBeVisible();

	await page.goto('/tests?q=no-such-test-anywhere');
	await expect(page.getByText('No test matches “no-such-test-anywhere”')).toBeVisible();
	await page.getByRole('link', { name: 'Show all tests' }).click();
	await expect(page.locator('ui5-panel.file-panel', { hasText: 'Order form' })).toBeVisible();
});

test('the rule check flags the example spec', async ({ page }) => {
	await page.goto(
		'/flow?key=' + encodeURIComponent('fiori/rule-findings.example.spec.ts::example: rule findings')
	);
	await expect(page.locator('.svelte-flow__node .issue.error')).toHaveCount(3);
	// The findings are counted by level, with what the most serious one asks of the person.
	await expect(
		page.getByText(/Quality check: 3 problems.*Pass it on to whoever maintains/)
	).toBeVisible();
});

test('the quality check is explained where it is shown', async ({ page }) => {
	await page.goto('/tests?q=rule+findings');
	const help = page.locator('ui5-button[accessible-name="What the quality check means"]');
	await help.first().click();
	const popover = page.locator('ui5-popover[open]');
	await expect(popover.getByText('It says nothing about SAP')).toBeVisible();
	await expect(popover.getByText('A suggestion that would make the test sturdier')).toBeVisible();
	await expect(popover.getByText('You can run it; mention it to whoever maintains')).toBeVisible();
	// Each tag says the same for its own level to whoever points at it.
	await expect(page.locator('ui5-table-row ui5-tag[design="Negative"]').first()).toHaveAttribute(
		'title',
		/Pass it on to whoever maintains the test/
	);
});

test('the recorder says before a recording that a test needs a check', async ({ page }) => {
	await page.goto('/recorder');
	await expect(page.getByText('Record at least one check.')).toBeVisible();
	await expect(
		page.getByText(/A test without a check only shows that the clicks went through/)
	).toBeVisible();
});

test('the recorder and the AI assistants speak German once it is chosen', async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('sap-test-lab.language', 'de');
	});
	await page.goto('/recorder');
	await expect(page.getByRole('heading', { name: 'Test aufzeichnen' })).toBeVisible();
	await expect(page.getByText('Zeichne mindestens eine Prüfung auf.')).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Aufzeichnung starten' })).toBeVisible();
	await page.goto('/recorder?way=plan');
	await expect(page.getByRole('heading', { name: 'Einen Test planen' })).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Tests planen' })).toBeVisible();
	// The server words why the planner is off in the language the browser sends.
	await expect(page.getByText(/^Der Planner ist aus\./)).toBeVisible();
	await page.goto('/recorder?way=write');
	await expect(page.getByRole('heading', { name: 'Tests aus einem Plan schreiben' })).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Tests schreiben' })).toBeVisible();
});

test('what the server says changes language with the page, without a reload', async ({ page }) => {
	await page.goto('/recorder?way=plan');
	await expect(page.getByText(/^The planner is off\./)).toBeVisible();
	await page.locator('ui5-select[data-language]').click();
	await page.locator('ui5-option[data-lang="de"]').click();
	await expect(page.getByText(/^Der Planner ist aus\./)).toBeVisible();
	await expect(page.getByText(/^The planner is off\./)).toBeHidden();
});

// Not /octane: with Octane set up on this computer its page searches the real server.
test('Move from UFT speaks German once it is chosen', async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('sap-test-lab.language', 'de');
	});

	// A UFT test from a folder on this computer: read, listed, and nothing imported yet.
	const folder = mkdtempSync(join(tmpdir(), 'uft-'));
	try {
		mkdirSync(join(folder, 'Auftrag', 'Action1'), { recursive: true });
		writeFileSync(
			join(folder, 'Auftrag', 'Action1', 'Script.mts'),
			'SAPGuiSession("Session").SAPGuiWindow("SAP Easy Access").SAPGuiOKCode("OKCode").Set "/nVA01"\n'
		);
		await page.goto('/uft');
		await expect(page.getByRole('heading', { name: 'Von UFT umziehen' })).toBeVisible();
		await expect(page.locator('ui5-button', { hasText: 'Ordner wählen…' })).toBeVisible();
		await page.locator('input[type="file"]').setInputFiles(folder);
		const table = page.locator('ui5-table[accessible-name="UFT-Tests"]');
		await expect(table).toBeVisible();
		await expect(table.locator('ui5-tag', { hasText: 'Nicht importiert' })).toBeVisible();
		await expect(table.getByText('SAP GUI → WebGUI')).toBeVisible();
		await expect(page.locator('ui5-button', { hasText: '0 Tests importieren' })).toBeVisible();
		await expect(page.getByText('Wähle oben zuerst Tests aus.')).toBeVisible();
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

// Processes reads only what the app has stored; the Signavio page would search a real workspace.
test('Processes speaks German once it is chosen', async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('sap-test-lab.language', 'de');
	});
	await page.goto('/processes');
	await expect(page.getByRole('heading', { name: 'Prozesse', exact: true })).toBeVisible();
	await expect(
		page.locator('ui5-message-strip').getByRole('link', { name: 'Signavio' })
	).toBeVisible();
	await expect(page.locator('ui5-illustrated-message')).toHaveAttribute(
		'title-text',
		'Noch kein Prozess importiert'
	);
	await expect(
		page.locator('ui5-button', { hasText: 'Prozesse aus Signavio öffnen' })
	).toBeVisible();
});

test('running a demo test streams to a finished, passed run', async ({ page }) => {
	await page.goto(
		'/flow?key=' + encodeURIComponent('_demo/order-form.spec.ts::demo: create sales order')
	);
	await page.locator('ui5-button', { hasText: 'Run this test' }).click();
	await expect(page).toHaveURL(/run=\d{8}-\d{6}-/);
	await expect(page.getByText('Test passed')).toBeVisible({ timeout: 30_000 });
	await expect(page.locator('.svelte-flow__node .node.passed')).toHaveCount(5);
});

test('"Run failed again" runs only the tests that failed, and the two runs link to each other', async ({
	page
}) => {
	await page.goto('/');
	await page.locator('ui5-button[icon="lab"]', { hasText: 'Try the demo' }).click();
	await expect(page).toHaveURL(/\/runs\/\d{8}-/);
	// Three tests, one of which fails on purpose.
	await expect(page.getByText('3 of 3 tests')).toBeVisible({ timeout: 60_000 });
	const first = new URL(page.url()).pathname;
	await page.locator('ui5-button', { hasText: 'Run the failed test again' }).click();
	await expect(page).not.toHaveURL(new RegExp(`${first}$`));
	await expect(page).toHaveURL(/\/runs\/\d{8}-/);
	await expect(page.getByText('1 of 1 tests')).toBeVisible({ timeout: 60_000 });
	// Finished, not only counted: a run still ending would queue the next test's start.
	await expect(page.locator('ui5-button[icon="refresh"]', { hasText: 'Run again' })).toBeVisible({
		timeout: 60_000
	});
	await expect(page.getByText('demo: intentional failure (shows trace)').first()).toBeVisible();
	const again = new URL(page.url()).pathname;
	// The new run says which run it repeats, and that run links to it.
	const repeats = page.locator('.page-head .muted', {
		hasText: 'Runs again the tests that failed in'
	});
	await repeats.getByRole('link').click();
	await expect(page).toHaveURL(new RegExp(`${first}$`));
	const repeatedIn = page.locator('.page-head .muted', {
		hasText: 'Its failed tests ran again in'
	});
	await expect(repeatedIn.locator(`a[href="${again}"]`)).toBeVisible();
	// Results offers it for every finished run with a failure.
	await page.goto('/runs');
	await expect(
		page
			.locator('ui5-table-row', { has: page.locator(`a[href="${first}"]`) })
			.locator('ui5-button', {
				hasText: 'Run failed again'
			})
	).toBeVisible();
});

test('a test set made from picked tests runs them, lists its runs, is changed and deleted', async ({
	page
}) => {
	// The app writes the checkout's sap-tests/test-sets.json; the test puts it back in any case.
	const file = 'sap-tests/test-sets.json';
	const before = readFileSync(file, 'utf8');
	// A name of its own: the runs of an earlier attempt stay in the e2e data directory.
	const stamp = String(Date.now());
	const name = `E2E smoke ${stamp}`;
	const id = `e2e-smoke-${stamp}`;
	try {
		// The example set of the repository.
		await page.goto('/sets');
		await expect(
			page.locator('ui5-table-row', { has: page.getByRole('link', { name: 'Demo' }) })
		).toContainText('3 tests');

		// Picked on the Tests page, saved as a set.
		// A search opens the files it finds; with more than a few files they start closed.
		await page.goto(`/tests?q=${encodeURIComponent('demo: create sales order')}`);
		const row = page.locator('ui5-table-row', { hasText: 'demo: create sales order' });
		await row.locator('ui5-checkbox').click();
		await expect(page.getByText('1 test picked')).toBeVisible();
		await page.locator('ui5-button', { hasText: 'Save as test set' }).click();
		await expect(page).toHaveURL(/\/sets\/new$/);
		await expect(page.getByText('Picks 1 test now.')).toBeVisible();
		await page.locator('#set-name input').fill(name);
		await page.locator('ui5-button', { hasText: /^\s*Save\s*$/ }).click();
		await expect(page).toHaveURL(new RegExp(`/sets/${id}$`));
		await expect(page.getByText('Picks this test now')).toBeVisible();
		await expect(page.getByRole('link', { name: 'demo: create sales order' })).toBeVisible();
		const saved = readFileSync(file, 'utf8');
		expect(saved).toContain('"id": "demo"');
		expect(saved).toContain(`"id": "${id}"`);

		// Run: the run is of the set, and the set lists it.
		await page.locator('ui5-button', { hasText: /^\s*Run\s*$/ }).click();
		await expect(page).toHaveURL(/\/runs\/\d{8}-/);
		await expect(page.getByText('1 of 1 tests')).toBeVisible({ timeout: 60_000 });
		await expect(page.locator('ui5-button[icon="refresh"]', { hasText: 'Run again' })).toBeVisible({
			timeout: 60_000
		});
		// Run again: the set again, so this run is of it too.
		const first = new URL(page.url()).pathname;
		await page.locator('ui5-button[icon="refresh"]', { hasText: 'Run again' }).click();
		await expect(page).not.toHaveURL(new RegExp(`${first}$`));
		await expect(page.locator('ui5-button[icon="refresh"]', { hasText: 'Run again' })).toBeVisible({
			timeout: 60_000
		});
		await page.getByRole('link', { name: `Test set "${name}"` }).click();
		await expect(page).toHaveURL(new RegExp(`/sets/${id}$`));
		await page.getByRole('link', { name: 'Its 2 runs in Results' }).click();
		await expect(page).toHaveURL(new RegExp(`/runs\\?set=${id}$`));
		await expect(page.locator('ui5-table-row', { hasText: `Test set "${name}"` })).toHaveCount(2);

		// Changed: the rules are the person's; the id and with it the runs stay.
		await page.goto(`/sets/${id}`);
		await page.locator('ui5-button', { hasText: 'Change' }).click();
		await expect(page).toHaveURL(new RegExp(`/sets/${id}/edit$`));
		await page.locator('#set-name input').fill('E2E nightly');
		await page.locator('ui5-button', { hasText: /^\s*Save\s*$/ }).click();
		await expect(page).toHaveURL(new RegExp(`/sets/${id}$`));
		await expect(page.getByRole('heading', { name: 'E2E nightly' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Its 2 runs in Results' })).toBeVisible();

		// Deleted: the file is as it was.
		await page.locator('ui5-button', { hasText: 'Delete' }).first().click();
		await page.locator('ui5-dialog ui5-button', { hasText: 'Delete' }).click();
		await expect(page).toHaveURL(/\/sets$/);
		await expect(page.getByRole('link', { name: 'E2E nightly' })).toHaveCount(0);
		expect(readFileSync(file, 'utf8')).toBe(before);
	} finally {
		writeFileSync(file, before);
	}
});

test('a failed test says what was expected and what the screen showed instead', async ({
	page
}) => {
	const expected =
		'Expected the status to say “Sales order 4711 created”, but it said “Fill all fields”.';
	await page.goto(
		'/flow?key=' +
			encodeURIComponent('_demo/order-form.spec.ts::demo: intentional failure (shows trace)')
	);
	await page.locator('ui5-button', { hasText: 'Run this test' }).click();
	// The new run, not an earlier one of this test, which the page shows until the run has started.
	await expect(page).toHaveURL(/run=\d{8}-\d{6}-/);
	await expect(page.getByText('Test failed')).toBeVisible({ timeout: 30_000 });
	// On the red step and next to the steps, without opening the error message.
	await expect(page.locator('.svelte-flow__node .node.failed')).toContainText(expected);
	await expect(page.locator('aside')).toContainText(expected);
	await expect(page.getByText('Show the error message')).toBeVisible();

	// The result page names the step too.
	await page.getByRole('link', { name: 'Open the whole run' }).click();
	const strip = page.locator('ui5-message-strip', { hasText: expected });
	await expect(strip).toBeVisible();
	await expect(strip).toContainText(
		'It stopped at this step: Check that the status says “Sales order 4711 created”'
	);

	// Handing the result over. The links speak plainly, and a step under a second shows no time.
	await expect(page.getByRole('link', { name: 'Replay the test' })).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Full report' })).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Playwright report' })).toHaveCount(0);
	await expect(page.getByRole('link', { name: /Playwright|trace viewer/ })).toHaveCount(0);

	// "Report a problem" gives a text a developer can act on.
	await page.locator('ui5-button', { hasText: 'Report a problem' }).click();
	const report = page.locator('pre.report');
	await expect(report).toContainText(
		'Problem in the test "demo: intentional failure (shows trace)"'
	);
	await expect(report).toContainText(`What happened: ${expected}`);
	await expect(report).toContainText('System: Demo');
	// The address the app was opened at, whichever port the e2e servers got.
	await expect(report).toContainText(
		new RegExp(String.raw`Result page: ${new URL(page.url()).origin}/runs/\d{8}-\d{6}-\w{4}`)
	);
	await expect(report).toContainText('Test: _demo/order-form.spec.ts:');
	await expect(report).toContainText('Expected: "Sales order 4711 created"');

	// A name and a note, which Results and the run picker of the steps view show.
	await page.locator('ui5-button', { hasText: 'Name this run' }).click();
	await page.locator('#run-name input').fill('Sign-off for the December transport');
	await page.locator('#run-note textarea').fill('The order message is wrong.');
	await page.locator('ui5-button', { hasText: 'Save' }).click();
	await expect(
		page.getByRole('heading', { name: 'Sign-off for the December transport' })
	).toBeVisible();
	await expect(page.getByText('The order message is wrong.')).toBeVisible();
	const runUrl = page.url();
	await page.goto('/runs');
	// The newest of them: the data of these tests is kept, so an earlier run has the same name.
	await expect(
		page.getByRole('link', { name: 'Sign-off for the December transport' }).first()
	).toBeVisible();
	await page.goto(
		'/flow?key=' +
			encodeURIComponent('_demo/order-form.spec.ts::demo: intentional failure (shows trace)')
	);
	await expect(page.locator('#run-picker ui5-option[selected]')).toContainText(
		'Sign-off for the December transport'
	);

	// The summary to print: the name, the note, the test with its sentence and the screen, and
	// nothing a person outside the project cannot read.
	await page.goto(`${runUrl}/summary`);
	const summary = page.locator('article.summary');
	await expect(
		summary.getByRole('heading', { name: 'Sign-off for the December transport' })
	).toBeVisible();
	await expect(summary).toContainText('The order message is wrong.');
	await expect(summary).toContainText('Tested on');
	await expect(summary).toContainText(expected);
	await expect(summary.locator('img')).toBeVisible();
	const text = await summary.innerText();
	expect(text).not.toMatch(/\.spec\.ts|getBy|expect\(|locator|Playwright|\d ms/);
	// On paper the app's own frame is gone.
	await page.emulateMedia({ media: 'print' });
	await expect(page.locator('ui5-side-navigation')).toBeHidden();
	await expect(page.locator('ui5-button', { hasText: 'Print or save as PDF' })).toBeHidden();
	await expect(summary).toBeVisible();
});

test('the app speaks German once chosen, keeps it, and says in German why a test failed', async ({
	page
}) => {
	await page.goto('/');
	await expect(page.getByText('Getting started')).toBeVisible();
	await page.locator('ui5-select[data-language]').click();
	await page.locator('ui5-option[data-lang="de"]').click();
	await expect(page.getByText('Erste Schritte')).toBeVisible();
	await expect(page.locator('ui5-button', { hasText: 'Alle Tests ausführen' })).toBeVisible();
	await expect(page.locator('ui5-side-navigation-item[text="Ergebnisse"]')).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('lang', 'de');
	// The choice survives a reload.
	await page.reload();
	await expect(page.getByText('Erste Schritte')).toBeVisible();

	await page.goto(
		'/flow?key=' +
			encodeURIComponent('_demo/order-form.spec.ts::demo: intentional failure (shows trace)')
	);
	await page.locator('ui5-button', { hasText: 'Diesen Test ausführen' }).click();
	// The new run: the previous test's run of the same demo test shows "Fehlgeschlagen" already.
	await expect(page).toHaveURL(/run=\d{8}-\d{6}-/);
	await expect(page.getByText('Test: Fehlgeschlagen')).toBeVisible({ timeout: 30_000 });
	const expected =
		'Die Statusanzeige sollte „Sales order 4711 created“ anzeigen, aber angezeigt wurde „Fill all fields“.';
	await expect(page.locator('.svelte-flow__node .node.failed')).toContainText(expected);
	await expect(
		page.locator('.svelte-flow__node', { hasText: 'Klicke auf die Schaltfläche „Save“' })
	).toHaveCount(1);
	await page.getByRole('link', { name: 'Ganzen Lauf öffnen' }).click();
	await expect(page.locator('ui5-message-strip', { hasText: expected })).toContainText(
		'Der Test hielt bei diesem Schritt an: Prüfe, dass die Statusanzeige „Sales order 4711 created“ anzeigt'
	);
	// A decimal comma in the duration.
	await expect(page.getByText(/^\d+,\d s$/).first()).toBeVisible();
});

test('settings page lists the settings without showing values', async ({ page }) => {
	await page.goto('/settings');
	await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
	// The browser path is for whoever installs the app; it shows with technical details only.
	await expect(page.locator('[data-setting]')).toHaveCount(41);
	// The SAP system's test users (systems.json, "users"): a user name and a masked password each.
	await expect(page.locator('[data-setting^="SAP_SALES_"]')).toHaveCount(8);
	await expect(page.locator('[data-setting^="SAP_NO_ROLE_"]')).toHaveCount(2);
	await expect(page.locator('[data-setting="SAP_SALES_2_PASSWORD"] ui5-input')).toHaveAttribute(
		'type',
		'Password'
	);
	// Where the Mock IDoc receiver sends IDocs: four settings each for S/4HANA and EWM.
	await expect(page.locator('[data-setting^="IDOC_S4_"]')).toHaveCount(4);
	await expect(page.locator('[data-setting^="IDOC_EWM_"]')).toHaveCount(4);
	// The Octane importer: address, shared space, workspace and API key.
	await expect(page.locator('[data-setting^="OCTANE_"]')).toHaveCount(5);
	await expect(page.locator('[data-setting="OCTANE_CLIENT_SECRET"] ui5-input')).toHaveAttribute(
		'type',
		'Password'
	);
	// The repository UFT tests are read from (Move from UFT); the token is masked like a password.
	await expect(page.locator('[data-setting^="UFT_GIT_"]')).toHaveCount(4);
	await expect(page.locator('[data-setting="UFT_GIT_TOKEN"] ui5-input')).toHaveAttribute(
		'type',
		'Password'
	);
	// The Signavio workspace process models are read from, with its technical user.
	await expect(page.locator('[data-setting^="SIGNAVIO_"]')).toHaveCount(4);
	await expect(page.locator('[data-setting="SIGNAVIO_PASSWORD"] ui5-input')).toHaveAttribute(
		'type',
		'Password'
	);
	await expect(page.locator('[data-setting="IDOC_EWM_PASSWORD"] ui5-input')).toHaveAttribute(
		'type',
		'Password'
	);
	await expect(page.getByText('SAP_PASSWORD')).toBeHidden();
	await expect(page.locator('[data-setting="SAP_PASSWORD"] ui5-input')).toHaveAttribute(
		'type',
		'Password'
	);
});

// Only texts that are the same whatever is set on this computer: the e2e server reads its settings.
test('Settings speaks German once it is chosen', async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('sap-test-lab.language', 'de');
	});
	await page.goto('/settings');
	await expect(page.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible();
	await expect(page.getByText('Sag der App, wo dein SAP-Testsystem ist')).toBeVisible();
	await expect(page.locator('ui5-card-header[title-text="SAP-Services (API)"]')).toBeVisible();
	await expect(page.locator('ui5-card-header[title-text="KI-Anbieter"]')).toBeVisible();
	await expect(page.locator('ui5-card-header[title-text="KI-Assistenten"]')).toBeVisible();
	await expect(page.locator('[data-setting="SAP_API_URL"] ui5-label')).toHaveText('Webadresse');
	await expect(page.locator('ui5-switch[accessible-name="Healer"]')).toBeVisible();
});

test('settings page shows the setting names and the browser settings with technical details', async ({
	page
}) => {
	await technical(page);
	await page.goto('/settings');
	// The two browser settings: the Chromium path and the self-signed host.
	await expect(page.locator('[data-setting]')).toHaveCount(43);
	await expect(page.locator('[data-setting="SAP_SELF_SIGNED_HOST"]')).toBeVisible();
	await expect(page.getByText('SAP_PASSWORD')).toBeVisible();
});

test('Mock PLC: the demo stores an HU, sends one with a contour error to clearing, and stops', async ({
	page
}) => {
	await page.goto('/mfs');
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
	await choose(page.locator('#mode'), page.locator('ui5-option[data-value="demo"]'));
	await choose(page.locator('#speed'), page.locator('ui5-option[data-value="10"]'));
	await page.locator('ui5-button[icon="play"]').click();

	await expect(page.getByText('Demo running')).toBeVisible({ timeout: 20_000 });
	// A UI5 tag's text includes its shadow content, so match plain text, not an anchored pattern.
	const connected = page.locator('ui5-tag', { hasText: 'Connected', hasNotText: 'Not connected' });
	await expect(connected).toHaveCount(4);
	// The warehouse is drawn: 3 aisles of 10 × 5 bins.
	await expect(page.locator('svg rect.bin')).toHaveCount(150);

	await page.locator('#hu').locator('input').fill('900001');
	await page.locator('ui5-button[icon="add"]').click();
	const stored = page.locator('.line', { hasText: '900001' });
	await expect(stored.getByText('Stored')).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('svg rect.bin.occupied')).toHaveCount(1);

	await choose(page.locator('#idpoint'), page.locator('ui5-option[data-value="CONT"]'));
	await page.locator('#hu').locator('input').fill('900002');
	await page.locator('ui5-button[icon="add"]').click();
	await expect(page.locator('.line', { hasText: '900002' }).getByText('In clearing')).toBeVisible({
		timeout: 20_000
	});
	await expect(page.getByText('IP reads HU 900002: CONT')).toBeVisible();

	await page.locator('ui5-button[icon="stop"]').click();
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
});

test('Mock PLC: a telegram fault added on the page acts on the next telegram and is gone; another is removed', async ({
	page
}) => {
	await page.goto('/mfs');
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
	await choose(page.locator('#mode'), page.locator('ui5-option[data-value="demo"]'));
	await choose(page.locator('#speed'), page.locator('ui5-option[data-value="10"]'));
	await page.locator('ui5-button[icon="play"]').click();
	await expect(page.getByText('Demo running')).toBeVisible({ timeout: 20_000 });

	const faults = page.locator('ui5-card.faults');
	await expect(faults.getByText('No telegram faults waiting')).toBeVisible();
	const set = (select: string, value: string) =>
		choose(faults.locator(select), faults.locator(`${select} ui5-option[data-value="${value}"]`));

	// The identification point reads the HU fine, but the PLC reports a contour error.
	await set('#rule-type', 'SCAN');
	await set('#rule-action', 'change');
	// Nothing to send instead yet: the fault cannot be added.
	await expect(faults.locator('#rule-add')).toHaveAttribute('disabled');
	await set('#rule-set', 'result');
	await expect(
		faults.getByText('Codes of the telegram layout for result: OK, ERR, NORD, CONT, WGHT')
	).toBeVisible();
	await faults.locator('#rule-set-value input').fill('CONT');
	await faults.locator('#rule-add').click();
	const waiting = faults.locator('.rule', {
		hasText: 'The next SCAN telegram is sent with result = CONT'
	});
	await expect(waiting).toContainText('CONS');

	await page.locator('#hu').locator('input').fill('900003');
	await page.locator('ui5-button[icon="add"]').click();
	await expect(page.locator('.line', { hasText: '900003' }).getByText('In clearing')).toBeVisible({
		timeout: 20_000
	});
	await expect(page.getByText('result changed (fault rule)')).toBeVisible();
	await expect(waiting).toHaveCount(0);
	await expect(faults.getByText('No telegram faults waiting')).toBeVisible();

	// A fault on another PLC, limited to one HU and taken back before it acts.
	await set('#rule-plc', 'SRM1');
	await set('#rule-type', 'WTCO');
	await set('#rule-action', 'drop');
	await set('#rule-only', 'hu');
	await faults.locator('#rule-only-value input').fill('900009');
	await faults.locator('#rule-times input').fill('2');
	await faults.locator('#rule-add').click();
	const dropped = faults.locator('.rule', {
		hasText: 'The next 2 WTCO telegrams with hu = 900009 are not sent'
	});
	await expect(dropped).toContainText('SRM1');
	await dropped.locator('ui5-button').click();
	await expect(dropped).toHaveCount(0);

	await page.locator('ui5-button[icon="stop"]').click();
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
});

test('Mock PLC: a scenario chosen at the start runs and passes, step by step', async ({ page }) => {
	await page.goto('/mfs');
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
	await choose(page.locator('#mode'), page.locator('ui5-option[data-value="demo"]'));
	await choose(page.locator('#speed'), page.locator('ui5-option[data-value="10"]'));
	await choose(
		page.locator('#scenario'),
		page.locator('ui5-option[data-value="rejected-at-id-point"]')
	);
	await expect(page.getByText('One HU sticks out (contour error)')).toBeVisible();
	await page.locator('ui5-button[icon="play"]').click();

	await expect(page.getByText('Scenario: Rejected at the identification point')).toBeVisible({
		timeout: 20_000
	});
	await expect(page.locator('ui5-tag', { hasText: 'Passed' })).toBeVisible({ timeout: 30_000 });
	await expect(page.getByText('HU A arrives at goods receipt, with a contour error')).toBeVisible();
	await expect(page.getByText('Expected results')).toBeVisible();
	await expect(page.locator('.check.failed')).toHaveCount(0);

	// Another scenario on the same Mock PLC.
	await choose(
		page.locator('#next-scenario'),
		page.locator('ui5-option', { hasText: 'Putaway into the high rack' })
	);
	await page.locator('ui5-button', { hasText: 'Run' }).click();
	await expect(page.getByText('Scenario: Putaway into the high rack')).toBeVisible();
	await expect(page.locator('ui5-tag', { hasText: 'Passed' })).toBeVisible({ timeout: 30_000 });

	await page.locator('ui5-button[icon="stop"]').click();
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
});

test('Mock PLC: against a real EWM a scenario asks for the HU numbers and runs with them', async ({
	page
}) => {
	await page.goto('/mfs');
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
	// The mode is "real EWM" by default. No EWM connects in this test: the PLCs wait.
	await expect(page.getByText('Scenarios for a real EWM are run after the start')).toBeVisible();
	await expect(page.locator('#scenario')).toHaveCount(0);
	await page.locator('ui5-button[icon="play"]').click();

	const runButton = page.locator('ui5-button', { hasText: 'Run scenario' });
	await expect(runButton).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText('An HU that EWM already knows arrives')).toBeVisible();
	// Without a number EWM would not know the HU: the scenario cannot start.
	await expect(runButton).toHaveAttribute('disabled');
	await page.locator('#hu-number-A input').fill('112345678000004711');
	await expect(runButton).not.toHaveAttribute('disabled');
	await runButton.click();

	await expect(page.getByText('Scenario: Putaway into the high rack (real EWM)')).toBeVisible();
	await expect(page.getByText('HU A is 112345678000004711')).toBeVisible();

	await page.locator('ui5-button', { hasText: 'Stop scenario' }).click();
	await expect(page.locator('ui5-tag', { hasText: 'Stopped' })).toBeVisible();
	await page.locator('ui5-button[icon="stop"]').last().click();
	await expect(page.getByText('Start the Mock PLC')).toBeVisible();
});

test('Mock IDoc: a sample IDoc is received and shown, refused once set so, the list cleared, and one sent into EWM', async ({
	page
}) => {
	// The receiver card's send button; the card that sends into SAP has one with the same icon.
	const sendSample = page.locator('ui5-button[icon="paper-plane"]', { hasText: /^\s*Send\s*$/ });
	await page.goto('/idoc');
	await expect(page.getByText('Start the IDoc receiver')).toBeVisible();
	await page.locator('ui5-button[icon="play"]').click();
	await expect(page.locator('ui5-tag', { hasText: 'Receiving' })).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText('/idoc/<partner>')).toBeVisible();
	await expect(page.getByText('No IDocs yet.')).toBeVisible();

	// The sample stands in for SAP.
	await choose(
		page.locator('#sample'),
		page.locator('#sample ui5-option[data-value="orders05.xml"]')
	);
	await sendSample.click();
	await expect(page.getByText('The receiver accepted the IDoc.')).toBeVisible();
	const first = page.locator('button.idoc', { hasText: 'ORDERS05 · ORDRSP' });
	await expect(first).toHaveCount(1);
	// A UI5 tag's text includes its shadow content: match contained text.
	await expect(first.locator('ui5-tag')).toContainText('Accepted');

	// Opened, it shows its control record and segments.
	await first.click();
	await expect(page.getByText('ORDERS05 · ORDRSP for PWMOCK')).toBeVisible();
	await expect(page.getByText('E1EDP19').first()).toBeVisible();
	await expect(page.getByText('Müller & Söhne GmbH')).toBeVisible();

	// Refuse PWMOCK's IDocs (the form starts at "Refuse" with HTTP 500).
	await page.locator('ui5-button', { hasText: /^\s*Set\s*$/ }).click();
	await expect(page.getByText('Rejected with HTTP 500: Rejected by the IDoc mock')).toBeVisible();
	await sendSample.click();
	await expect(
		page.getByText('The receiver refused the IDoc (HTTP 500): Rejected by the IDoc mock')
	).toBeVisible();
	await expect(page.locator('button.idoc ui5-tag', { hasText: 'Rejected' })).toHaveCount(1);
	await page.locator('ui5-button', { hasText: 'Back to accept' }).click();
	await expect(page.getByText("Every partner's IDocs are accepted.")).toBeVisible();

	await page.locator('ui5-button[icon="delete"]').click();
	await expect(page.getByText('No IDocs yet.')).toBeVisible();

	// The e2e app sends to stand-ins only (TEST_APP_IDOC_STAND_INS): send the inbound sample into EWM's.
	const ewm = page.locator('#sap-to ui5-option[data-value="ewm"]');
	await expect(ewm).toContainText('EWM (stand-in)');
	await choose(page.locator('#sap-to'), ewm);
	await expect(page.locator('ui5-tag', { hasText: 'Stand-in, not SAP' })).toBeVisible();
	await page.locator('ui5-button', { hasText: 'Send to EWM' }).click();
	await expect(
		page.getByText('The stand-in for EWM took the IDoc: IDoc number 0000000000000001.')
	).toBeVisible();
	await expect(page.locator('ui5-tag', { hasText: 'Taken by the stand-in' })).toHaveCount(1);
	await page.locator('ui5-button', { hasText: 'Clear the list' }).click();
	await expect(page.getByText('Nothing sent yet.')).toBeVisible();
	await page.locator('ui5-button[icon="stop"]').click();
	await expect(page.getByText('Start the IDoc receiver')).toBeVisible();
});

test('IDoc editor: a new sample of an imported type is built, checked as typed, saved and deleted', async ({
	page
}) => {
	// The editor writes into the checkout's sap-tests/idoc/samples; the test removes its sample in any case.
	const written = 'sap-tests/idoc/samples/e2e-editor.xml';
	try {
		await page.goto('/idoc/samples');
		await expect(page.locator('[data-type="ORDERS05"]')).toContainText('57 segments');
		await expect(page.locator('[data-type="ZPWMOCK01"]')).toBeVisible();

		await page.getByRole('combobox', { name: 'IDoc type of the new sample' }).click();
		await page.getByRole('option', { name: 'ZPWMOCK01' }).click();
		await page.locator('ui5-button', { hasText: 'New sample of ZPWMOCK01' }).click();
		// The editor's heading, not the button: it has the same text and is visible already.
		await expect(page.getByRole('heading', { name: 'New sample of ZPWMOCK01' })).toBeVisible();

		await page.locator('#sample-name input').fill('e2e-editor.xml');
		await page.locator('#sample-description input').fill('Built by the end-to-end test.');
		await page.locator('#c-MESTYP input').fill('ZPWMOCK');
		// The required header is there from the start; a field takes no more than its length.
		const header = page.locator('ui5-panel[data-segment="Z1PWHDR"]');
		await header
			.locator('ui5-input[data-field="MOCKID"] input')
			.fill('E2E-0001-AND-MORE-THAN-TWENTY');
		await expect(header.locator('ui5-input[data-field="MOCKID"]')).toHaveAttribute(
			'maxlength',
			'20'
		);
		await page.locator('ui5-button', { hasText: 'Add Z1PWITM under Z1PWHDR' }).click();
		const item = page.locator('ui5-panel[data-segment="Z1PWITM"]');
		await item.locator('ui5-input[data-field="ITEMNO"] input').fill('000010');

		await page.locator('ui5-button', { hasText: /^\s*Save\s*$/ }).click();
		await expect(page.getByText('Saved e2e-editor.xml.')).toBeVisible();
		await expect(page.locator('[data-sample="e2e-editor.xml"]')).toContainText('Into SAP');
		const xml = readFileSync(written, 'utf8');
		expect(xml).toContain('<!-- Built by the end-to-end test. -->');
		expect(xml).toContain('<MOCKID>E2E-0001-AND-MORE-TH</MOCKID>');
		expect(xml).toContain('<ITEMNO>000010</ITEMNO>');

		page.once('dialog', (dialog) => void dialog.accept());
		await page.getByRole('button', { name: 'Delete e2e-editor.xml' }).click();
		await expect(page.getByText('Deleted e2e-editor.xml.')).toBeVisible();
		await expect(page.locator('[data-sample="e2e-editor.xml"]')).toHaveCount(0);
		expect(existsSync(written)).toBe(false);
	} finally {
		rmSync(written, { force: true });
	}
});

test('IDoc editor: a sample that does not fit is shown as it is, repaired, saved, and opens again as saved', async ({
	page
}) => {
	const file = 'sap-tests/idoc/samples/e2e-repair.xml';
	// The inbound order with a field ORDERS05 doesn't have, and two header segments swapped.
	const xml = readFileSync('sap-tests/idoc/samples/orders05-inbound.xml', 'utf8')
		.replace('<CURCY>EUR</CURCY>', '<CURCY>EUR</CURCY>\n\t\t\t<NOFIELD>x</NOFIELD>')
		.replace(
			/(\t\t<E1EDKA1 SEGMENT="1">[^]*?<\/E1EDKA1>\n)(\t\t<E1EDK02 SEGMENT="1">[^]*?<\/E1EDK02>\n)/,
			'$2$1'
		);
	expect(xml).toContain('NOFIELD');
	writeFileSync(file, xml);
	try {
		// As the "Edit it" link of the Mock IDoc page opens it.
		await page.goto('/idoc/samples?sample=e2e-repair.xml');
		await expect(page.getByRole('heading', { name: 'Edit e2e-repair.xml' })).toBeVisible();
		await expect(page.getByText('E1EDK01 has no field NOFIELD')).toBeVisible();
		await expect(page.getByText('E1EDKA1 comes before E1EDK02, not after it')).toBeVisible();

		await page.getByRole('button', { name: /^E1EDK01 · / }).click();
		await expect(page.getByText('Not a field of E1EDK01')).toBeVisible();
		await page
			.locator('ui5-panel[data-segment="E1EDK01"] ui5-button', { hasText: /^\s*Remove\s*$/ })
			.click();
		await page.locator('#sample-description input').fill('Repaired by the end-to-end test.');
		await page.locator('ui5-button', { hasText: /^\s*Save\s*$/ }).click();
		await expect(page.getByText('Saved e2e-repair.xml.')).toBeVisible();
		const saved = readFileSync(file, 'utf8');
		expect(saved).not.toContain('NOFIELD');
		// Saved in the type's order.
		expect(saved.indexOf('<E1EDKA1')).toBeLessThan(saved.indexOf('<E1EDK02'));

		// Opened again on the same page: as saved, not as the page first read it.
		await page.locator('ui5-button', { hasText: /^\s*Close\s*$/ }).click();
		await page.getByRole('button', { name: 'Edit e2e-repair.xml' }).click();
		await expect(page.getByRole('heading', { name: 'Edit e2e-repair.xml' })).toBeVisible();
		await expect(page.getByText('E1EDK01 has no field NOFIELD')).toHaveCount(0);
		await expect(page.locator('#sample-description')).toHaveAttribute(
			'value',
			'Repaired by the end-to-end test.'
		);
	} finally {
		rmSync(file, { force: true });
	}
});

test('Mock OData: shows the data, logs a request, fails a service as set, and stops', async ({
	page
}) => {
	await page.goto('/odata');
	await expect(page.getByText('Start the OData mock')).toBeVisible();
	await page.locator('ui5-button[icon="play"]').click();
	await expect(page.locator('ui5-tag', { hasText: 'Serving' })).toBeVisible({ timeout: 20_000 });

	// The service and where it is served; the test calls it there, as an API test would.
	const served = page.locator('.line', { hasText: 'GWSAMPLE_BASIC' }).locator('.mono').first();
	await expect(served).toHaveText(
		/^http:\/\/127\.0\.0\.1:\d+\/sap\/opu\/odata\/IWBEP\/GWSAMPLE_BASIC$/
	);
	const service = (await served.textContent()) ?? '';

	// The data, as the files have it.
	await page.getByRole('button', { name: /^ProductSet\s+3$/ }).click();
	const table = page.getByRole('table', { name: 'Entries of ProductSet' });
	await expect(table.getByRole('cell', { name: 'MK-1000' })).toBeVisible();

	expect((await page.request.get(`${service}/ProductSet('MK-1000')?$format=json`)).status()).toBe(
		200
	);
	const read = page.locator('button.request', { hasText: "/ProductSet('MK-1000')" });
	await expect(read.locator('ui5-tag', { hasText: '200' })).toBeVisible();
	await read.click();
	await expect(page.locator('pre.raw', { hasText: 'Mock Notebook 15' })).toBeVisible();

	// A write shows after a refresh; a reset brings back the files.
	const created = await page.request.post(`${service}/ProductSet`, {
		data: {
			ProductID: 'MKE2E',
			TypeCode: 'PR',
			Category: 'Notebooks',
			Name: 'Written by the e2e test',
			SupplierID: '0100000000',
			TaxTarifCode: 1,
			MeasureUnit: 'EA',
			CurrencyCode: 'EUR',
			Price: '1.00'
		}
	});
	expect(created.status()).toBe(201);
	await page.getByRole('button', { name: 'Refresh' }).click();
	await expect(page.getByRole('button', { name: /^ProductSet\s+4$/ })).toBeVisible();
	await expect(table.getByRole('cell', { name: 'MKE2E' })).toBeVisible();
	await page.getByRole('button', { name: 'Reset to the files' }).click();
	await expect(page.getByRole('button', { name: /^ProductSet\s+3$/ })).toBeVisible();
	await expect(table.getByRole('cell', { name: 'MKE2E' })).toBeHidden();

	// A share the mock can't use is refused on the page, saying which field, and nothing is set.
	await page.locator('#fail-rate').locator('input').fill('0');
	await page.getByText('Set', { exact: true }).click();
	await expect(
		page.getByText('The share of requests must be a whole number from 1 to 100.')
	).toBeVisible();
	await expect(page.getByText('Every service answers normally.')).toBeVisible();
	await page.locator('#fail-rate').locator('input').fill('100');

	// Fail the service: the next request gets the error, marked in the log.
	await page.locator('#fail-status').locator('input').fill('503');
	await page.getByText('Set', { exact: true }).click();
	await expect(page.getByText('Fails with HTTP 503')).toBeVisible();
	expect((await page.request.get(`${service}/ProductSet/$count`)).status()).toBe(503);
	const failed = page.locator('button.request', { hasText: '/ProductSet/$count' });
	await expect(failed.locator('ui5-tag', { hasText: 'Failed as set' })).toBeVisible();
	await page.getByText('Back to normal').click();
	await expect(page.getByText('Every service answers normally.')).toBeVisible();

	// Tests started here call the system in the settings until switched.
	await expect(
		page.getByText('Tests started here call the SAP system in the settings.')
	).toBeVisible();
	await page.locator('ui5-switch#for-tests').click();
	await expect(page.getByText(/Tests started here call the mock instead/)).toBeVisible();

	// Stopped while the tests call it: no run starts until someone says they may call the SAP system.
	await page.locator('ui5-button[icon="stop"]').click();
	await expect(page.getByText('Start the OData mock')).toBeVisible();
	const blocked = page.getByText(/was stopped while the API tests were set to call it/);
	await expect(blocked).toBeVisible();
	await page.getByText('Let the API tests call the SAP system').click();
	await expect(blocked).toBeHidden();
});
