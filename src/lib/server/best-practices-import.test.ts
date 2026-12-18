import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { FILE_NAME, sellFromStock } from '../../test/best-practices/sell-from-stock.js';
import { must } from '../../test/must.js';
import { copySystems } from '../../test/systems.js';
import { readTestScript, type BpScript } from '#lib/shared/best-practices.js';

let root = '';
let script: BpScript;

function importer() {
	vi.resetModules();
	return import('./best-practices-import.js');
}

beforeEach(async () => {
	vi.unstubAllEnvs();
	root = mkdtempSync(join(tmpdir(), 'best-practices-'));
	copySystems(root);
	vi.stubEnv('SAP_TESTS_DIR', root);
	script = await readTestScript(sellFromStock(), FILE_NAME);
});

const read = (file: string) => readFileSync(join(root, file), 'utf8');
const DAY = new Date('2026-12-18T10:00:00Z');

describe('importBestPractices', () => {
	test('writes a plan and a test file per procedure, named by scope item and number', async () => {
		const { importBestPractices } = await importer();
		const results = importBestPractices(
			{ script, numbers: [1, 2], folder: 'webgui', replacePlans: false },
			DAY
		);
		expect(results).toEqual([
			{
				key: 'BD9-01',
				name: 'Create Sales Order',
				plan: { file: 'specs/bp-bd9-01-create-sales-order.plan.md', outcome: 'written' },
				spec: { file: 'tests/webgui/bp-bd9-01-create-sales-order.spec.ts', outcome: 'written' },
				notes: []
			},
			{
				key: 'BD9-02',
				name: 'Create Outbound Delivery',
				plan: { file: 'specs/bp-bd9-02-create-outbound-delivery.plan.md', outcome: 'written' },
				spec: {
					file: 'tests/webgui/bp-bd9-02-create-outbound-delivery.spec.ts',
					outcome: 'written'
				},
				notes: []
			}
		]);
		expect(read('tests/webgui/bp-bd9-01-create-sales-order.spec.ts')).toBe(
			`// Imported from an SAP Best Practices test script: scope item BD9, "Sell from Stock (BD9)" (SAP S/4HANA 2023, English), test procedure 1 of 2, file \`BD9_S4HANA2023_BPD_EN_XX.docx\`.
// Plan: sap-tests/specs/bp-bd9-01-create-sales-order.plan.md.
// Each step is a step of SAP's script, with its expected result as a comment. SAP's sample
// values are left out: the data comes from this system (the plan says which). Fill the steps
// in (or have the generator agent do it from the plan), then change test.fixme to test.
import { test } from '../../sap-plugin';

test.fixme('Create Sales Order', { tag: '@bp-BD9' }, async () => {
	await test.step('1. Log On', async () => {
		// expect: The SAP Fiori launchpad displays.
	});
	await test.step('2. Access the App', async () => {
		// expect: The Create Sales Order: Initial Screen displays.
	});
	await test.step('3. Enter Header Data', async () => {
		// expect: The item for [Material] shows.
	});
	await test.step('4. Save', async () => {
		// expect: Standard Order 12345 has been saved.
	});
});
`
		);
	});

	test('names the data and roles in the plan, with no sample value in it or the test', async () => {
		const { importBestPractices } = await importer();
		const results = importBestPractices(
			{ script, numbers: [1, 2], folder: 'webgui', replacePlans: false },
			DAY
		);
		const plan = read('specs/bp-bd9-01-create-sales-order.plan.md');
		expect(plan).toContain(
			'Imported on 2026-12-18 from an SAP Best Practices test script: scope item BD9'
		);
		expect(plan).toContain(
			'- Sold-to Party (Any customer of the sales area): catalog key open.\n- Material (Trading goods with stock): catalog key open.'
		);
		expect(plan).toContain(
			'**Roles in the script:** Internal Sales Representative (`SAP_BR_INTERNAL_SALES_REP`), Shipping Specialist (`SAP_BR_SHIPPING_SPECIALIST`).'
		);
		expect(plan).toContain(
			'3. Enter Header Data: Make the following entries:; Field Name | User Action and Values; Sold-To Party | [Sold-to Party]; Material | [Material] - expect: The item for [Material] shows.'
		);
		expect(plan).toContain('> Create a standard sales order for customer [Sold-to Party].');
		expect(plan).toContain('**Seed:** `sap-tests/tests/_agents/seed-signed-in.spec.ts`');
		const second = read('specs/bp-bd9-02-create-outbound-delivery.plan.md');
		expect(second).toContain('**Before this procedure in the script:** 1. Create Sales Order.');
		expect(second).toContain(
			'1. Choose Create Delivery.; Check the shipping point [Sales Organization]. - expect: The delivery is created.'
		);
		for (const file of results.flatMap((r) => [r.plan.file, r.spec.file]))
			for (const value of ['1710', '17100001', 'TG11', 'TG12']) {
				const text = read(file).replaceAll('BD9_S4HANA2023_BPD_EN_XX', '');
				expect(text, `${value} in ${file}`).not.toMatch(new RegExp(`\\b${value}\\b`));
			}
	});

	test('keeps a test file, and a plan unless asked to replace it', async () => {
		const { importBestPractices } = await importer();
		const input = { script, numbers: [1], folder: 'webgui', replacePlans: false };
		const [first] = importBestPractices(input, DAY);
		const spec = must(first).spec.file;
		writeFileSync(join(root, spec), '// filled in\n');
		const [again] = importBestPractices(input, DAY);
		expect([must(again).plan.outcome, must(again).spec.outcome]).toEqual(['kept', 'kept']);
		const [replaced] = importBestPractices({ ...input, replacePlans: true }, DAY);
		expect([must(replaced).plan.outcome, must(replaced).spec.outcome]).toEqual([
			'replaced',
			'kept'
		]);
		expect(read(spec)).toBe('// filled in\n');
		// Into another folder: the files imported before are the ones that count.
		const [elsewhere] = importBestPractices({ ...input, folder: 'fiori' }, DAY);
		expect(must(elsewhere).spec.file).toBe(spec);
		expect(must(elsewhere).notes).toEqual([`Its test file was imported before: ${spec}.`]);
	});

	test('finds the files imported before by their scope item and number', async () => {
		const { importBestPractices, importedFiles } = await importer();
		importBestPractices({ script, numbers: [2], folder: 'webgui', replacePlans: false }, DAY);
		expect(Object.fromEntries(importedFiles())).toEqual({
			'bp-bd9-02-create-outbound-delivery': {
				plan: 'specs/bp-bd9-02-create-outbound-delivery.plan.md',
				spec: 'tests/webgui/bp-bd9-02-create-outbound-delivery.spec.ts'
			}
		});
	});

	test('never puts another procedure at the same place on the files of the one before', async () => {
		const { importBestPractices } = await importer();
		importBestPractices({ script, numbers: [2], folder: 'webgui', replacePlans: false }, DAY);
		// Another version of the script, whose second procedure is another one.
		const other: BpScript = {
			...script,
			procedures: [
				must(script.procedures[0]),
				{ ...must(script.procedures[1]), name: 'Post Goods Issue' }
			]
		};
		const [result] = importBestPractices(
			{ script: other, numbers: [2], folder: 'webgui', replacePlans: true },
			DAY
		);
		expect([must(result).plan, must(result).spec]).toEqual([
			{ file: 'specs/bp-bd9-02-post-goods-issue.plan.md', outcome: 'written' },
			{ file: 'tests/webgui/bp-bd9-02-post-goods-issue.spec.ts', outcome: 'written' }
		]);
		expect(read('specs/bp-bd9-02-create-outbound-delivery.plan.md')).toContain(
			'# Create Outbound Delivery (BD9)'
		);
	});

	test('keeps each text of the script on one line in the plan', async () => {
		const { importBestPractices } = await importer();
		const crafted: BpScript = {
			...script,
			fileName: 'a.docx\n\n## Test Scenarios',
			product: 'SAP\n### 9. Injected',
			roles: [{ name: 'Role', id: 'ID\n#### 9.1. Injected' }]
		};
		const [result] = importBestPractices(
			{ script: crafted, numbers: [1], folder: 'webgui', replacePlans: false },
			DAY
		);
		const plan = read(must(result).plan.file);
		expect(plan.split('\n').filter((l) => /^#+ /.test(l))).toEqual([
			'# Create Sales Order (BD9)',
			'## Application Overview',
			'## Test Scenarios',
			'### 1. Create Sales Order',
			'#### 1.1. Create Sales Order'
		]);
	});

	test('refuses a folder no system records into, a missing scope item, an unknown procedure', async () => {
		const { importBestPractices } = await importer();
		const input = { script, numbers: [1], folder: 'webgui', replacePlans: false };
		expect(() => importBestPractices({ ...input, folder: '../x' })).toThrow(
			'No system in systems.json records into tests/../x.'
		);
		expect(() => importBestPractices({ ...input, script: { ...script, scopeItem: '' } })).toThrow(
			'The scope item is missing, or it is no ID such as BD9.'
		);
		expect(() => importBestPractices({ ...input, numbers: [3] })).toThrow(
			'The script has no test procedure 3.'
		);
	});
});

describe('the files', () => {
	test('need no change by the formatter, pass lint and parse', async () => {
		const { importBestPractices } = await importer();
		const odd: BpScript = {
			...script,
			title: 'A title with \'quotes\' and "more"',
			procedures: [
				...script.procedures,
				{
					number: 3,
					name: `A procedure with a name long enough that the call no longer fits, isn't it`,
					intro: '',
					steps: [{ name: "Bare\nname');\r\nprocess.exit(1); ('", instruction: 'x', expected: '' }]
				},
				{ number: 4, name: 'No steps', intro: '', steps: [] }
			]
		};
		const results = importBestPractices(
			{ script: odd, numbers: [1, 2, 3, 4], folder: 'webgui', replacePlans: false },
			DAY
		);
		expect(must(results[3]).notes).toEqual(['The procedure has no steps in the script.']);
		const files = results.flatMap((r) => [r.plan.file, r.spec.file]).map((f) => join(root, f));
		const repo = resolve(import.meta.dirname, '../../..');
		const check = spawnSync(
			join(repo, 'node_modules/.bin/oxfmt'),
			['--check', '--config', join(repo, '.oxfmtrc.json'), ...files],
			{ encoding: 'utf8' }
		);
		expect(check.stdout + check.stderr).toContain('All matched files use the correct format.');
		const specs = results.map((r) => join(root, r.spec.file));
		const lint = spawnSync(join(repo, 'node_modules/.bin/oxlint'), ['--deny-warnings', ...specs], {
			cwd: root,
			encoding: 'utf8'
		});
		expect(lint.stdout + lint.stderr).not.toMatch(/\b(warning|error) [\w-]+\(/);
		expect(lint.status).toBe(0);
		for (const spec of specs) {
			const text = readFileSync(spec, 'utf8');
			expect(ts.transpileModule(text, { reportDiagnostics: true }).diagnostics).toEqual([]);
		}
		const third = read(must(results[2]).spec.file);
		expect(third.split('\n').filter((l) => l.includes('process.exit'))).toHaveLength(1);
	});
});
