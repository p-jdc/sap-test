import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { SpecFile } from '#lib/shared/types.js';
import type * as RemoteCall from '../../test/remote-call.js';

// The remote functions as SvelteKit would run them, for a member, an admin or with sign-in off
// (src/test/remote-call.ts). requireAdmin() stops a call it lets through, so none does its work.
vi.mock('$app/server', async () => (await import('../../test/remote-call.js')).appServer);
vi.mock('#lib/server/auth/access.js', async (real) =>
	(await import('../../test/remote-call.js')).stopAtGuard(
		await real<typeof import('#lib/server/auth/access.js')>()
	)
);
// The specs on disk, unless a test gives others.
vi.mock('#lib/server/specs.js', async (real) => {
	const specs = await real<typeof import('#lib/server/specs.js')>();
	return { ...specs, listSpecs: vi.fn<typeof specs.listSpecs>(specs.listSpecs) };
});

// startTestRun asks about a protected target in a systems table with one (sap-tests has none).
vi.mock('#lib/server/systems.js', async (real) => {
	const systems = await real<typeof import('#lib/server/systems.js')>();
	return {
		...systems,
		protectedRefusal: (target: string | undefined, asker: { confirmed: boolean; admin: boolean }) =>
			systems.protectedRefusal(target, asker, protectedSystems())
	};
});

const target = (host: string) => ({ hosts: [host], client: '100', role: 'test' });

/** A systems table whose system `sap` has a protected target `pre`; written once. */
let protectedFile: string | undefined;
function protectedSystems() {
	if (protectedFile) return protectedFile;
	protectedFile = join(mkdtempSync(join(tmpdir(), 'remote-guards-systems-')), 'systems.json');
	writeFileSync(
		protectedFile,
		JSON.stringify({
			systems: [
				{
					id: 'sap',
					title: 'SAP',
					signIn: { method: 'sapLogin' },
					env: { url: 'SAP_URL', user: 'SAP_USERNAME', password: 'SAP_PASSWORD' },
					tests: ['fiori'],
					targets: [
						{ id: 'dev', title: 'Development', target: target('s4-dev.example.test') },
						{
							id: 'pre',
							title: 'Pre-production',
							target: target('s4-pre.example.test'),
							protected: true
						}
					]
				}
			]
		})
	);
	return protectedFile;
}

const loaders = import.meta.glob('./*.remote.ts');
let remote: typeof RemoteCall;

// Every module on a data directory of its own: paths.ts reads it when it is first imported.
beforeAll(async () => {
	vi.stubEnv('TEST_APP_DATA_DIR', mkdtempSync(join(tmpdir(), 'remote-guards-')));
	remote = await import('../../test/remote-call.js');
	await Promise.all(Object.values(loaders).map((load) => load()));
}, 60_000);

afterAll(() => {
	vi.unstubAllEnvs();
});

const RUN = '20261218-101500-abcd';
const HASH = 'a'.repeat(64);
const WORKFLOW = '0123456789ab';
const MODEL = 'a0000000000000000000000000000001';
const FAILED_TEST = { id: RUN, testId: 'abc-123' };

/** A SAP Best Practices test script as the browser reads it, with one procedure. */
const BEST_PRACTICES = {
	fileName: 'BD9_Test_Script.docx',
	scopeItem: 'BD9',
	title: 'Sell from Stock',
	purpose: 'Sales order to invoice.',
	roles: [{ name: 'Internal Sales Representative' }],
	data: [],
	procedures: [
		{
			number: 1,
			name: 'Create Sales Order',
			intro: '',
			steps: [{ name: 'Log on', instruction: 'Open the app.', expected: 'The app opens.' }]
		}
	]
};

/**
 * Every remote function that calls requireAdmin(), with an input its schema takes. A function
 * that calls it only for some inputs (replacing plans) is given one of those.
 */
const GUARDED: { label: string; input?: unknown }[] = [
	{ label: 'ai.checkAiConnection' },
	{ label: 'ai.switchAi', input: { name: 'planner', on: true } },
	{
		label: 'best-practices.importBestPracticesScript',
		input: { script: BEST_PRACTICES, numbers: [1], folder: 'fiori', replacePlans: true }
	},
	{ label: 'healer.startHealer', input: FAILED_TEST },
	{ label: 'healer.stopHealer', input: FAILED_TEST },
	{ label: 'healer.runRepairedTest', input: FAILED_TEST },
	{ label: 'healer.discardHealerRepair', input: FAILED_TEST },
	{
		label: 'octane.importOctaneTests',
		input: { ids: ['1001'], folder: 'fiori', replacePlans: true }
	},
	{ label: 'odata.setOdataForTests', input: true },
	{ label: 'odata.allowOdataTestsOnSystem' },
	{ label: 'people.getPeople' },
	{ label: 'people.getActivity' },
	{ label: 'people.getInvites' },
	{ label: 'people.createInvite', input: { name: 'New Person', role: 'member' } },
	{ label: 'people.revokeInvite', input: { id: HASH } },
	{ label: 'people.setPersonRole', input: { id: 'member-1', role: 'admin' } },
	{ label: 'people.blockPerson', input: { id: 'member-1', blocked: true } },
	{ label: 'people.removePerson', input: { id: 'member-1' } },
	{ label: 'planner.savePlan', input: { name: 'order.plan.md', text: '# Plan', hash: HASH } },
	{ label: 'planner.startPlanner', input: { flow: 'Create a sales order' } },
	{ label: 'planner.stopPlanner', input: RUN },
	{ label: 'planner.startGenerator', input: { plan: 'order.plan.md', read: true, hash: HASH } },
	{ label: 'planner.runGeneratedTests', input: { id: RUN, read: {} } },
	{ label: 'planner.keepGeneratedTests', input: { id: RUN, read: {} } },
	{ label: 'planner.discardGeneratedTests', input: RUN },
	{ label: 'review.askForReview', input: { runId: RUN, testId: 'abc-123' } },
	{ label: 'settings.saveSetting', input: { name: 'SAP_CLIENT', value: '100' } },
	{ label: 'settings.removeSetting', input: 'SAP_CLIENT' },
	{ label: 'signavio.writePlanOfProcess', input: { model: MODEL, replace: true } },
	{
		label: 'uft.importUft',
		input: {
			source: { kind: 'git' },
			paths: ['Tests/Order/Action1/Script.mts'],
			replacePlans: true
		}
	},
	{
		label: 'workflow.startWorkflowFrom',
		input: { source: 'description', goal: 'Create a sales order' }
	},
	{ label: 'workflow.leaveWorkflowQueue', input: WORKFLOW },
	{ label: 'workflow.approveWorkflowPlan', input: { id: WORKFLOW, read: true, hash: HASH } },
	{ label: 'workflow.sendWorkflowBack', input: { id: WORKFLOW, note: 'Add the delivery' } },
	{ label: 'workflow.cancelWorkflowNow', input: WORKFLOW },
	{ label: 'workflow.writeWorkflowTests', input: WORKFLOW },
	{ label: 'workflow.recordWorkflowTests', input: WORKFLOW },
	{ label: 'workflow.finishWorkflowRecording', input: WORKFLOW },
	{ label: 'workflow.runWorkflowTests', input: { id: WORKFLOW, read: {} } },
	{ label: 'workflow.runWorkflowRepair', input: { id: WORKFLOW, testId: 'abc-123' } },
	{ label: 'workflow.runWorkflowTestAgain', input: { id: WORKFLOW, testId: 'abc-123' } },
	{ label: 'workflow.finishWorkflowAsItIs', input: WORKFLOW }
];

describe('the admin guard of each remote function', () => {
	test('every remote function that calls requireAdmin() is in this table, and only those', () => {
		const calling = remote
			.remoteFunctions()
			.filter((f) => /\brequireAdmin\b/.test(f.body.toString()))
			.map((f) => f.label);
		expect(calling.toSorted()).toEqual(GUARDED.map((g) => g.label).toSorted());
	});

	test.each(GUARDED)('$label: a member is refused, an admin is not', async ({ label, input }) => {
		expect(await remote.outcome('member', label, input)).toBe(403);
		expect(await remote.outcome('admin', label, input)).toBe('passed');
	});

	test.each(GUARDED)('$label: with sign-in off nobody is refused', async ({ label, input }) => {
		expect(await remote.outcome('off', label, input)).toBe('passed');
	});

	// New tests and plans are every member's to import; replacing a plan is an admin's. Each input
	// leads nowhere (a folder no system has, an upload nobody made, a process not imported), so the
	// call stops before it reaches Octane or writes a file, after the guard it did not need.
	test.each([
		{
			label: 'best-practices.importBestPracticesScript',
			input: { script: BEST_PRACTICES, numbers: [1], folder: 'nowhere', replacePlans: false }
		},
		{
			label: 'octane.importOctaneTests',
			input: { ids: ['1001'], folder: 'nowhere', replacePlans: false }
		},
		{
			label: 'uft.importUft',
			input: {
				source: { kind: 'upload', id: '6f1c1f1e-2b8a-4c1d-9b4e-0d6f2a3b4c5d' },
				paths: ['Tests/Order/Action1/Script.mts'],
				replacePlans: false
			}
		},
		{ label: 'signavio.writePlanOfProcess', input: { model: MODEL, replace: false } }
	])('$label: a member imports without replacing plans', async ({ label, input }) => {
		expect(await remote.outcome('member', label, input)).not.toBe(403);
		expect(await remote.outcome('member', label, input)).not.toBe('passed');
	});

	test('an input the schema refuses never reaches the guard', async () => {
		expect(
			await remote.outcome('member', 'people.createInvite', { name: '', role: 'member' })
		).toBe(400);
		expect(await remote.outcome('admin', 'planner.stopPlanner', '../etc')).toBe(400);
	});
});

describe('startTestRun on a protected target', () => {
	test('a member is refused; an admin and sign-in off are asked to confirm', async () => {
		const run = { target: 'pre', files: ['fiori/order.spec.ts'] };
		expect(await remote.refusal('member', 'runs.startTestRun', run)).toEqual([
			403,
			expect.any(String)
		]);
		expect(await remote.refusal('admin', 'runs.startTestRun', run)).toEqual([
			409,
			expect.stringContaining('Pre-production')
		]);
		expect(await remote.refusal('off', 'runs.startTestRun', run)).toEqual([
			409,
			expect.stringContaining('Pre-production')
		]);
		// Confirming is no way past the admin.
		expect(
			await remote.refusal('member', 'runs.startTestRun', { ...run, confirmed: true })
		).toEqual([403, expect.any(String)]);
	});
});

describe('startTestRun with a process', () => {
	const ORDER = 'b0000000000000000000000000000002';

	beforeAll(async () => {
		const { storeProcess } = await import('#lib/server/signavio-store.js');
		storeProcess({
			model: {
				id: ORDER,
				name: 'Order to cash',
				bpmn: true,
				revision: 1,
				link: `https://editor.signavio.com/p/hub/model/${ORDER}`
			},
			xml: '<a/>',
			outline: {
				pools: [{ name: 'Order to cash', lanes: ['Sales'] }],
				steps: [{ id: 'create', name: 'Create order', kind: 'task', element: 'task', next: [] }]
			}
		});
	});

	test('a process that is not imported: 404', async () => {
		expect(
			await remote.refusal('member', 'runs.startTestRun', { process: { model: MODEL } })
		).toEqual([404, 'This process is not imported.']);
	});

	test('a process no test is linked to: 409', async () => {
		expect(
			await remote.refusal('member', 'runs.startTestRun', { process: { model: ORDER } })
		).toEqual([409, 'No test is linked to the process "Order to cash".']);
		expect(
			await remote.refusal('member', 'runs.startTestRun', {
				process: { model: ORDER, step: 'create' }
			})
		).toEqual([409, expect.stringMatching(/^No test is linked to the step "Create order"/)]);
	});

	test('a process with more linked tests than a run takes: 409', async () => {
		const { listSpecs } = await import('#lib/server/specs.js');
		const many = Array.from({ length: 201 }, (_, i): SpecFile => {
			const file = `fiori/linked-${i}.spec.ts`;
			const linked = { file, title: 't', titlePath: ['t'], line: 3, surface: 'fiori' as const };
			return {
				file,
				surface: 'fiori',
				issues: [],
				tests: [{ ...linked, key: `k${i}`, steps: [], issues: [], covers: [{ model: ORDER }] }]
			};
		});
		vi.mocked(listSpecs).mockReturnValueOnce(many);
		expect(
			await remote.refusal('member', 'runs.startTestRun', { process: { model: ORDER } })
		).toEqual([409, expect.stringContaining('More than 200 tests')]);
	});
});
