import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { growth, LINEAR } from '../../test/growth.js';
import { copySystems } from '../../test/systems.js';
import { uftSource } from '../../test/uft/fixtures.js';

// The run history: a stand-in, so that a test can say how often an imported test has passed.
const history = vi.hoisted(
	(): { rows: { file: string; streak: number; lastStatus?: string; run?: string }[] } => ({
		rows: []
	})
);
vi.mock('./runs-store.js', () => ({
	PILOT_STREAK: 10,
	stability: () =>
		history.rows.map(({ run, ...r }) => ({
			key: `${r.file}::x`,
			title: 'x',
			history: [{ runId: run ?? '20261128-0', status: r.lastStatus ?? 'passed' }],
			...r
		}))
}));

let root = '';

function importer() {
	vi.resetModules();
	return import('./uft-import.js');
}

beforeEach(() => {
	vi.unstubAllEnvs();
	root = mkdtempSync(join(tmpdir(), 'uft-'));
	copySystems(root);
	vi.stubEnv('SAP_TESTS_DIR', root);
	history.rows = [];
});

const read = (file: string) => readFileSync(join(root, file), 'utf8');

describe('scan', () => {
	test('lists each test with what it drives and how much translates', async () => {
		const { scan } = await importer();
		const result = scan(uftSource(), 'upload', 'uploaded');
		expect(result.tests).toEqual([
			{
				path: 'UFT/Sales/VA01_Create',
				name: 'VA01_Create',
				target: 'mixed',
				actions: ['Create order', 'Check in Fiori'],
				statements: 15,
				translated: 10,
				plan: 'specs/uft-va01-create.plan.md',
				spec: 'tests/webgui/uft-va01-create.spec.ts'
			}
		]);
		expect(result.repositories).toEqual(['UFT/Sales/VA01_Create/ObjectRepository.xml']);
		expect(result.notes).toEqual([]);
	});

	test('says so when no repository could be read', async () => {
		const { scan } = await importer();
		const result = scan(
			uftSource().filter((f) => !f.path.endsWith('.xml')),
			'upload'
		);
		expect(result.notes.join(' ')).toContain('Export to XML');
	});
});

/** Tests of one name, each in a folder of its own. */
const manyTests = (count: number) =>
	Array.from({ length: count }, (_, i) => ({
		path: `Area ${i % 50}/Suite ${i}/Create Order/Action1/Script.mts`,
		text: 'Wait 1'
	}));

describe('a source of thousands of tests', () => {
	test(
		'of one name gets its file names without comparing each test with every other',
		{ timeout: 60_000 },
		async () => {
			const { scan } = await importer();
			// The growth from 1250 tests to 5000, not the time itself, which depends on the machine.
			expect(growth(1250, manyTests, (source) => scan(source, 'upload'))).toBeLessThan(LINEAR);
			const result = scan(manyTests(5000), 'upload');
			expect(result.tests).toHaveLength(5000);
			// Each its own file: the folders above make the names differ.
			expect(new Set(result.tests.map((t) => t.spec)).size).toBe(5000);
			expect(result.tests[0]?.spec).toBe('tests/webgui/uft-suite-0-create-order.spec.ts');
		}
	);

	test('tests of one name and one folder name get a number', async () => {
		const { scan } = await importer();
		const files = ['a/X/T', 'b/X/T', 'T'].map((path) => ({
			path: `${path}/Action1/Script.mts`,
			text: 'Wait 1'
		}));
		expect(scan(files, 'upload').tests.map((t) => t.spec)).toEqual([
			'tests/webgui/uft-a-x-t.spec.ts',
			'tests/webgui/uft-b-x-t.spec.ts',
			'tests/webgui/uft-t.spec.ts'
		]);
	});
});

describe('passwords in the UFT scripts', () => {
	test('reach neither the test file nor the plan', async () => {
		const { importTests } = await importer();
		const files = [
			{
				path: 'lib/Common.qfl',
				text: 'Public Sub OpenSystem(user, password)\nEnd Sub'
			},
			{
				path: 'Sales/Blocked/Action1/Script.mts',
				text: [
					"' the password of ALICE is Hunter2a",
					'strPassword = "Hunter2b"',
					'SAPGuiSession("Session").SAPGuiWindow("Logon").SAPGuiEdit("Password").Set "Hunter2c"',
					'If retry Then',
					'  SAPGuiSession("Session").SAPGuiWindow("Logon").SAPGuiEdit("Kennwort").SetSecure "Hunter2d"',
					'End If',
					'OpenSystem "ALICE", "Hunter2e"',
					'Browser("B").Page("P").WebEdit("Search").Set "Hunter boots"'
				].join('\n')
			}
		];
		await importTests(files, { paths: ['Sales/Blocked'], replacePlans: false }, 'uploaded');
		const spec = read('tests/webgui/uft-blocked.spec.ts');
		const plan = read('specs/uft-blocked.plan.md');
		expect(spec + plan).not.toContain('Hunter2');
		// The statements are still there for a person, and an ordinary value is kept.
		expect(spec).toContain('SAPGuiEdit("Password").Set "***"');
		expect(spec).toContain('OpenSystem "***", "***"');
		expect(plan).toContain('strPassword = "***"');
		expect(spec + plan).toContain('Hunter boots');
	});
});

describe('importTests', () => {
	test('words the notes in the language of the person importing, and the plan in English', async () => {
		const { importTests } = await importer();
		const { withRequestLang } = await import('./request-lang.js');
		const [result] = await withRequestLang('de', () =>
			importTests(
				uftSource(),
				{ paths: ['UFT/Sales/VA01_Create'], replacePlans: false },
				'uploaded'
			)
		);
		expect(result?.notes.join(' ')).toContain('in der Reihenfolge ihrer Nummern zugeordnet');
		// The plan is kept in Git and read by others.
		const plan = read('specs/uft-va01-create.plan.md');
		expect(plan).toContain('they were matched in the order of their numbers');
		expect(plan).not.toContain('Reihenfolge');
	});

	test('writes the test file and plan, formatted, and keeps the test file on the next import', async () => {
		const { importTests, scan } = await importer();
		const results = await importTests(
			uftSource(),
			{ paths: ['UFT/Sales/VA01_Create'], replacePlans: false },
			'uploaded',
			new Date('2026-11-27T10:00:00Z')
		);
		expect(results).toMatchObject([
			{
				name: 'VA01_Create',
				plan: { file: 'specs/uft-va01-create.plan.md', outcome: 'written' },
				spec: { file: 'tests/webgui/uft-va01-create.spec.ts', outcome: 'written' },
				translated: 10,
				statements: 15
			}
		]);
		const spec = read('tests/webgui/uft-va01-create.spec.ts');
		expect(spec.split('\n').slice(0, 3)).toEqual([
			'// Aus UFT übersetzt, geprüft von:',
			'// UFT test: UFT/Sales/VA01_Create',
			'// Translated from UFT (uploaded) on 2026-11-27: 10 of 15 statements.'
		]);
		// oxfmt laid it out: the long locator call is wrapped, trailing commas are gone.
		expect(spec).toContain("const DATA = {\n\tOrderType: ''\n};");
		expect(spec).toContain(
			"test.fixme('VA01_Create', { tag: ['@uft', '@uft-va01-create'] }, async ({ page }) => {"
		);
		expect(read('specs/uft-va01-create.plan.md')).toContain('#### 1.1. VA01_Create');

		// Someone worked on the test: importing again keeps it, and the scan shows how far it is.
		writeFileSync(
			join(root, 'tests/webgui/uft-va01-create.spec.ts'),
			"// Aus UFT übersetzt, geprüft von: A. Tester\ntest('VA01_Create', async () => {});\n"
		);
		history.rows = [
			{
				file: 'webgui/uft-va01-create.spec.ts',
				streak: 10,
				lastStatus: 'passed',
				run: '20261128-1'
			},
			// The test under its title before a rename: its last run is older and does not count.
			{ file: 'webgui/uft-va01-create.spec.ts', streak: 0, lastStatus: 'failed', run: '20261127-1' }
		];
		const again = await importTests(
			uftSource(),
			{ paths: ['UFT/Sales/VA01_Create'], replacePlans: true },
			'uploaded'
		);
		expect(again[0]).toMatchObject({ plan: { outcome: 'replaced' }, spec: { outcome: 'kept' } });
		expect(read('tests/webgui/uft-va01-create.spec.ts')).toContain('A. Tester');
		expect(scan(uftSource(), 'upload').tests[0]?.imported).toEqual({
			spec: 'tests/webgui/uft-va01-create.spec.ts',
			open: 0,
			fixme: false,
			reviewer: 'A. Tester',
			lastStatus: 'passed',
			streak: 10,
			target: 10
		});
	});

	test('a SAP GUI test goes to the WebGUI folder, a Fiori test to the Fiori folder', async () => {
		const { importTests } = await importer();
		// The Fiori action as a test of its own, without a flow.
		const files = uftSource().map((f) =>
			Object.assign({}, f, { path: f.path.replace('VA01_Create/Action2', 'Fiori_Check/Action2') })
		);
		const results = await importTests(
			files,
			{ paths: ['UFT/Sales/Fiori_Check'], replacePlans: false },
			'uploaded'
		);
		expect(results[0]?.spec.file).toBe('tests/fiori/uft-fiori-check.spec.ts');
	});

	test('refuses a folder no SAP system records into, and a test that is not in the source', async () => {
		const { importTests } = await importer();
		await expect(
			importTests(
				uftSource(),
				{ paths: ['UFT/Sales/VA01_Create'], replacePlans: false, folders: { webgui: 'ariba' } },
				'x'
			)
		).rejects.toThrow('No SAP system in systems.json records into tests/ariba');
		await expect(
			importTests(uftSource(), { paths: ['nope'], replacePlans: false }, 'x')
		).rejects.toThrow('The source has no UFT test nope');
	});

	test('a test with nothing left to do counts no open step, header and all', async () => {
		const { importTests, scan } = await importer();
		const files = [{ path: 'Done/Action1/Script.mts', text: 'Wait 1' }];
		await importTests(files, { paths: ['Done'], replacePlans: false }, 'uploaded');
		expect(read('tests/webgui/uft-done.spec.ts')).toContain("test('Done',");
		expect(scan(files, 'upload').tests[0]?.imported).toMatchObject({ open: 0, fixme: false });
	});

	test('the same UFT test from another source finds its earlier import; another test of the same name does not', async () => {
		const { importTests, scan } = await importer();
		const upload = [{ path: 'Mine/Sales/Create/Action1/Script.mts', text: 'Wait 1' }];
		await importTests(upload, { paths: ['Mine/Sales/Create'], replacePlans: false }, 'uploaded');
		// From Git, without the folder that was uploaded: the same test.
		const git = [{ path: 'Sales/Create/Action1/Script.mts', text: 'Wait 1' }];
		expect(scan(git, 'git').tests[0]?.imported?.spec).toBe('tests/webgui/uft-create.spec.ts');
		// Another test called Create: a name of its own.
		const other = [{ path: 'Purchasing/Create/Action1/Script.mts', text: 'Wait 1' }];
		expect(scan(other, 'upload').tests[0]).toMatchObject({
			spec: 'tests/webgui/uft-purchasing-create.spec.ts'
		});
		expect(scan(other, 'upload').tests[0]?.imported).toBeUndefined();
	});

	test('tests of the same name get as many folders above them as make them differ', async () => {
		const { scan } = await importer();
		const files = ['Sales/Regression/Create', 'Purchasing/Regression/Create', 'Login'].map(
			(path) => ({ path: `${path}/Action1/Script.mts`, text: 'Wait 1' })
		);
		expect(scan(files, 'upload').tests.map((t) => t.spec)).toEqual([
			'tests/webgui/uft-login.spec.ts',
			'tests/webgui/uft-purchasing-regression-create.spec.ts',
			'tests/webgui/uft-sales-regression-create.spec.ts'
		]);
	});
});
