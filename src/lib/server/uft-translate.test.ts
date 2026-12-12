import { describe, expect, test } from 'vitest';
import { readRepository, descriptive } from './uft-repository.js';
import { newContext, sendKeyName, sidLocator, translateLines, type Item } from './uft-translate.js';
import {
	findTests,
	indexSource,
	renderPlan,
	renderSpec,
	translateTest,
	uftNoteText
} from './uft-tests.js';
import { MAX_SCRIPT_LINES, parseStatement, scriptLines } from './uft-vbscript.js';
import { growth, LINEAR } from '../../test/growth.js';
import { REPOSITORY_XML, SAP_GUI_ACTION, uftSource } from '../../test/uft/fixtures.js';
import { decodeUftFile } from '#lib/shared/uft.js';

type Statement = Extract<Item, { kind: 'statement' }>;
const statements = (items: Item[]) => items.filter((i): i is Statement => i.kind === 'statement');

/** Per statement: its code, else OPEN and its line. */
const outline = (i: Statement) => (i.open ? `OPEN ${i.line}` : i.code.join(' '));
/** Per statement: its code, else why it is open, else what it does. */
const result = (i: Statement) => i.code.join(' ') || i.open || i.describe;

function translate(script: string) {
	const ctx = newContext(readRepository(REPOSITORY_XML));
	ctx.action = 'Create order';
	return { items: statements(translateLines(scriptLines(script), ctx)), ctx };
}

const stepTitles = (body: ReturnType<typeof translateTest>['body']) =>
	body.map((s) => ('title' in s ? s.title : s.kind));

describe('scriptLines', () => {
	test('joins continuation lines, splits comments and colons, resolves With', () => {
		const lines = scriptLines(
			[
				'With A("x")',
				'  .B("y").Set "a:b" \' comment',
				'  .C("z").Set _',
				'     "v" : Wait 1',
				'End With',
				'Rem note'
			].join('\n')
		);
		expect(lines.map((l) => [l.line, l.text, Boolean(l.structure), l.comment])).toEqual([
			[1, 'With A("x")', true, undefined],
			[2, 'A("x").B("y").Set "a:b"', false, undefined],
			[3, 'A("x").C("z").Set "v"', false, undefined],
			[3, 'Wait 1', false, undefined],
			[5, 'End With', true, undefined],
			[6, '', false, 'note']
		]);
	});

	test('marks the statements inside control flow, also a one-line If', () => {
		const lines = scriptLines('If x Then\n  A.B\nElse\n  C.D\nEnd If\nIf y Then E.F\nG.H');
		expect(lines.filter((l) => !l.structure).map((l) => [l.text, l.blocks])).toEqual([
			['A.B', ['If']],
			['C.D', ['If']],
			['If y Then E.F', ['If']],
			['G.H', []]
		]);
	});
});

describe('parseStatement', () => {
	test('reads an object chain, its method and arguments', () => {
		expect(
			parseStatement('SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("E").Set "a ""b"""')
		).toEqual({
			kind: 'call',
			segments: [
				{ name: 'SAPGuiSession', args: [{ kind: 'string', value: 'S' }] },
				{ name: 'SAPGuiWindow', args: [{ kind: 'string', value: 'W' }] },
				{ name: 'SAPGuiEdit', args: [{ kind: 'string', value: 'E' }] }
			],
			method: 'Set',
			args: [{ kind: 'string', value: 'a "b"' }]
		});
		expect(parseStatement('Call Foo(1, x)')).toMatchObject({
			kind: 'call',
			method: 'Foo',
			segments: []
		});
		expect(parseStatement('x = DataTable("A", dtGlobalSheet) & "!"')).toMatchObject({
			kind: 'assign',
			target: 'x'
		});
		expect(parseStatement('If a = b Then')).toEqual({ kind: 'other' });
	});
});

describe('descriptive programming', () => {
	test('reads properties and tells patterns from plain values', () => {
		expect(descriptive(['name:=btn\\[8\\]', 'type:=GuiButton'])).toEqual({
			properties: { name: 'btn[8]', type: 'GuiButton' },
			patterns: []
		});
		expect(descriptive(['text:=Save.*'])?.patterns).toEqual(['text']);
		expect(descriptive(['Save'])).toBeUndefined();
	});
});

describe('sidLocator', () => {
	test('writes what the WebGUI recorder writes', () => {
		expect(sidLocator('wnd[0]/usr/ctxtVBAK-AUART')).toBe(
			"page.getByRoleSID('textField', { name: 'VBAK-AUART' })"
		);
		expect(sidLocator('wnd[1]/usr/btnBUTTON_1')).toBe(
			"page.getByRoleSID('button', { name: 'BUTTON_1', wnd: 1 })"
		);
		expect(sidLocator('wnd[0]/tbar[1]/btn[8]')).toBe(
			"page.getByRoleSID('button', { pos: 8, sub: 'tbar[1]' })"
		);
		expect(sidLocator('wnd[0]/usr/subSUB:SAPMV45A:4021/ctxtVBAK-VKORG')).toBe(
			"page.locateSID('wnd[0]/usr/subSUB:SAPMV45A:4021/ctxtVBAK-VKORG')"
		);
		expect(sidLocator('wnd[0]/usr/ctxtp_bukrs')).toBe("page.locateSID('wnd[0]/usr/ctxtp_bukrs')");
	});

	test('maps the SendKey constants', () => {
		expect(
			['ENTER', 'F8', 'F11', 'SHIFT_F3', 'CTRL_F1', 'CTRL_X'].map((k) => sendKeyName(k))
		).toEqual(['Enter', 'F8', 'Control+S', 'Shift+F3', 'Control+F1', undefined]);
	});
});

describe('translateLines (SAP GUI)', () => {
	test('turns the OK code and Enter into runTransaction, fields into SID locators', () => {
		const { items, ctx } = translate(SAP_GUI_ACTION);
		expect(items.map((i) => outline(i))).toEqual([
			"await runTransaction(page, 'VA01');",
			"await page.getByRoleSID('textField', { name: 'VBAK-AUART' }).fill(DATA.OrderType);",
			"await page.getByRoleSID('textField', { name: 'VBAK-VKORG' }).fill('1010');",
			"await pressKey(page, 'Enter');",
			'OPEN 10',
			"await pressKey(page, 'Control+S');",
			"await expectStatusBar(page, 'S');",
			'let orderNo = (await readStatusBar(page)).text;',
			'OPEN 14',
			'OPEN 15',
			''
		]);
		expect(items[2]?.check).toContain('assumed directly on the screen');
		expect(items[2]?.describe).toBe(
			'Enter "1010" in "Sales Organization" (wnd[0]/usr/ctxtVBAK-VKORG)'
		);
		expect([...ctx.webgui].toSorted()).toEqual([
			'expectStatusBar',
			'pressKey',
			'readStatusBar',
			'runTransaction'
		]);
		expect(ctx.data).toEqual(new Map([['DATA', new Set(['OrderType'])]]));
		expect(ctx.surface.fiori).toBe(0);
	});

	test('keeps an object without repository entry open, and names what is missing', () => {
		const { items } = translate(
			'SAPGuiSession("Session").SAPGuiWindow("Other").SAPGuiEdit("Plant").Set "1000"'
		);
		expect(items[0]?.open).toContain('Export to XML');
	});

	test('reads descriptive programming', () => {
		const { items } = translate(
			[
				'SAPGuiSession("guicomponenttype:=12").SAPGuiWindow("guicomponenttype:=21").SAPGuiEdit("id:=/app/con\\[0\\]/ses\\[0\\]/wnd\\[0\\]/usr/pwdRSYST-BCODE").Set "x"',
				'SAPGuiSession("guicomponenttype:=12").SAPGuiWindow("name:=wnd\\[1\\]").SAPGuiButton("name:=SPOP-OPTION1", "type:=GuiButton").Click',
				'SAPGuiSession("Session").SAPGuiWindow("Create Standard Order").SAPGuiButton("name:=btn\\[8\\]").Click'
			].join('\n')
		);
		expect(items.map((i) => result(i))).toEqual([
			'The SAP logon screen: page.SAPLogin signs in at the start of the test',
			"await page.getByRoleSID('button', { name: 'SPOP-OPTION1', wnd: 1 }).click();",
			"await pressKey(page, 'F8');"
		]);
	});

	test('never puts a password into the code', () => {
		const { items } = translate(
			'SAPGuiSession("Session").SAPGuiWindow("name:=wnd\\[0\\]").SAPGuiEdit("id:=/app/con\\[0\\]/ses\\[0\\]/wnd\\[0\\]/usr/pwdNEW-PASSWORD").Set "secret"'
		);
		expect(items[0]?.open).toContain('fillSecret');
		expect(items[0]?.code).toEqual([]);
	});
});

describe('translateTest', () => {
	test('runs the flow with each action as a step and counts what was translated', () => {
		const files = uftSource();
		const [uft] = findTests(files);
		expect(uft).toMatchObject({ path: 'UFT/Sales/VA01_Create', name: 'VA01_Create' });
		expect(uft?.actions.map((a) => [a.folder, a.name])).toEqual([
			['Action1', 'Create order'],
			['Action2', 'Check in Fiori']
		]);
		const t = translateTest(uft!, [uft!], indexSource(files));
		expect(t.target).toBe('mixed');
		expect([t.translated, t.statements]).toEqual([10, 15]);
		expect(t.repositories).toEqual(['UFT/Sales/VA01_Create/ObjectRepository.xml']);
		expect(t.notes).toContainEqual({ kind: 'actionsByNumber' });
		expect(uftNoteText({ kind: 'actionsByNumber' }, 'en')).toContain(
			'matched in the order of their numbers'
		);

		const spec = renderSpec({
			translation: t,
			title: 'VA01_Create',
			tag: '@uft-va01-create',
			origin: 'upload',
			specFile: 'sap-tests/tests/webgui/uft-va01-create.spec.ts',
			planFile: 'sap-tests/specs/uft-va01-create.plan.md',
			pluginImport: '../../sap-plugin',
			helpersImport: '../../helpers',
			seed: { file: 'sap-tests/tests/_agents/seed-signed-in.spec.ts', project: 'sap' },
			importedOn: '2026-11-27'
		});
		expect(spec).toContain("import { test } from '../../sap-plugin';");
		expect(spec).toContain(
			'// const orderNo = (await readStatusBar(page)).text; (used only by statements still to be translated)'
		);
		expect(spec).toContain(
			"import { expectStatusBar, pressKey, runTransaction } from '../../helpers/webgui';"
		);
		expect(spec).toContain("import { button } from '../../helpers/fiori';");
		expect(spec).toContain(
			"test.fixme('VA01_Create', { tag: ['@uft', '@uft-va01-create'] }, async ({ page }) => {"
		);
		expect(spec).toContain(
			"\tawait test.step('Create order', async () => {\n\t\t// Create a standard order\n\t\tawait runTransaction(page, 'VA01');"
		);
		expect(spec).toContain(
			"\t\tawait page.goto(new URL('/sap/bc/ui2/flp#SalesOrder-manage', process.env.SAP_URL).href); // check:"
		);
		expect(spec).toContain(
			'\t\tawait button(page, \'Go\').click(); // check: the text "Go" is the logical name'
		);
		expect(spec).toContain(
			'\t\t// TODO UFT (line 4): calls CheckOrder from the function library UFT/Libraries/orders.qfl'
		);
		expect(spec).not.toContain('const PARAMETERS');
		expect(spec).toContain("const DATA = {\n\tOrderType: '',\n};");

		const plan = renderPlan({
			translation: t,
			title: 'VA01_Create',
			tag: '@uft-va01-create',
			origin: 'upload',
			specFile: 'sap-tests/tests/webgui/uft-va01-create.spec.ts',
			planFile: 'sap-tests/specs/uft-va01-create.plan.md',
			pluginImport: '../../sap-plugin',
			helpersImport: '../../helpers',
			seed: { file: 'sap-tests/tests/_agents/seed-signed-in.spec.ts', project: 'sap' },
			importedOn: '2026-11-27'
		});
		expect(plan).toContain('**10 of 15 statements translated.**');
		expect(plan).toContain(
			'**Create order**\n\n1. Start transaction VA01\n2. Enter the data sheet value "OrderType" in "Order Type" (wnd[0]/usr/ctxtVBAK-AUART)\n'
		);
		expect(plan).toContain(
			'5. Not translated (line 10): `SAPGuiSession("Session").SAPGuiWindow("Create Standard Order").SAPGuiComboBox("Shipping Conditions").Select "01"`'
		);
	});

	test('a test without a flow runs its actions in order', () => {
		const files = uftSource().filter((f) => !f.path.includes('Action0'));
		const [uft] = findTests(files);
		const t = translateTest(uft!, [uft!], indexSource(files));
		expect(stepTitles(t.body)).toEqual(['Action1', 'Action2']);
	});
});

describe('what the translation must not do', () => {
	test('a variable name that is not a plain identifier never reaches the code', () => {
		const { items } = translate(
			'[x=1;await fetch(String.fromCharCode(104)+process.env.SAP_PASSWORD)//] = 1'
		);
		expect(items[0]?.code).toEqual([]);
		expect(items[0]?.open).toContain('not a plain identifier');
	});

	test('a reserved word or a name the test uses is renamed', () => {
		const { items } = translate('package = "1"\nprocess = "2"');
		expect(items.map((i) => i.code.join(' '))).toEqual([
			"let packageValue = '1';",
			"let processValue = '2';"
		]);
	});

	test('every part of a one-line If after a colon is inside the If', () => {
		const { items } = translate(
			'If x = 1 Then Wait 1 : SAPGuiSession("Session").SAPGuiWindow("SAP Easy Access").SendKey ENTER'
		);
		expect(items.map((i) => i.open)).toEqual(['inside If', 'inside If']);
	});

	test('a web password field is never filled with its value', () => {
		const { items } = translate(
			'Browser("B").Page("P").WebEdit("placeholder:=Password").Set "Secret1"'
		);
		expect(items[0]?.open).toContain('fillSecret');
		expect(items[0]?.code).toEqual([]);
	});

	test('a line break in a report text stays in its comment', () => {
		const { items } = translate('Reporter.ReportEvent micPass, "Step", "a\u2028b"');
		expect(items[0]?.code).toEqual(['// UFT reported: Step – a b']);
	});
});

describe('second review', () => {
	test('a sign-in in the middle of the test stays open, without the password', () => {
		const { items } = translate(
			[
				'SAPGuiSession("Session").SAPGuiWindow("SAP Easy Access").SAPGuiOKCode("OKCode").Set "/nva01"',
				'SAPGuiSession("Session").SAPGuiWindow("SAP Easy Access").SendKey ENTER',
				'SAPGuiSession("S").SAPGuiWindow("name:=wnd\\[0\\]").SAPGuiEdit("id:=/app/con\\[0\\]/ses\\[0\\]/wnd\\[0\\]/usr/pwdRSYST-BCODE").Set "Welcome1"'
			].join('\n')
		);
		expect(items[1]?.open).toContain('signs in again');
		expect(items[1]?.source).not.toContain('Welcome1');
	});

	test('a password is left out of the comment of an open statement', () => {
		const { items } = translate(
			'SAPGuiSession("S").SAPGuiWindow("name:=wnd\\[0\\]").SAPGuiEdit("id:=/app/con\\[0\\]/ses\\[0\\]/wnd\\[0\\]/usr/pwdNEW-PASSWORD").Set "Welcome1"'
		);
		expect(items[0]?.source).toBe(
			'SAPGuiSession("S").SAPGuiWindow("name:=wnd\\[0\\]").SAPGuiEdit("id:=/app/con\\[0\\]/ses\\[0\\]/wnd\\[0\\]/usr/pwdNEW-PASSWORD").Set "***"'
		);
		expect(items[0]?.describe).not.toContain('Welcome1');
	});

	test('a status bar text is checked by hand, with its fixed part only', () => {
		const { items } = translate(
			'SAPGuiSession("Session").SAPGuiWindow("Create Standard Order").SAPGuiStatusBar("StatusBar").CheckProperty "text", "Order 12345 saved"'
		);
		expect(items[0]?.open).toContain('expectStatusBar');
	});

	test('the OK code does not take the Enter across a loop', () => {
		const { items } = translate(
			[
				'SAPGuiSession("Session").SAPGuiWindow("SAP Easy Access").SAPGuiOKCode("OKCode").Set "/nva01"',
				"' a comment",
				'For i = 1 To 3',
				'Next',
				'SAPGuiSession("Session").SAPGuiWindow("SAP Easy Access").SendKey ENTER'
			].join('\n')
		);
		expect(items.map((i) => outline(i))).toEqual([
			"await page.getByRoleSID('okCode', {}).fill('/nva01');",
			'OPEN 3',
			"await pressKey(page, 'Enter');"
		]);
	});

	test('an address that starts with // stays on SAP_URL', () => {
		const { items } = translate('Browser("B").Navigate "https://sap.example.com//evil.example/x"');
		expect(items[0]?.code).toEqual([
			"await page.goto(new URL('/evil.example/x', process.env.SAP_URL).href);"
		]);
	});

	test('variables are const unless assigned again in the same step, and a write is no read', () => {
		const files = [
			{ path: 'T/Action1/Script.mts', text: 'x = "a"\nx = "b"' },
			{
				path: 'T/Action2/Script.mts',
				text: 'x = "c"\nSAPGuiSession("Session").SAPGuiWindow("Create Sales Documents").SAPGuiEdit("Order Type").Set x'
			},
			{ path: 'T/ObjectRepository.xml', text: REPOSITORY_XML }
		];
		const [uft] = findTests(files);
		const spec = renderSpec({
			translation: translateTest(uft!, [uft!], indexSource(files)),
			title: 'T',
			tag: '@uft-t',
			origin: 'upload',
			specFile: 'x',
			planFile: 'y',
			pluginImport: '../../sap-plugin',
			helpersImport: '../../helpers',
			seed: { file: 'z' },
			importedOn: '2026-11-28'
		});
		expect(spec).toContain(
			"\t\t// let x = 'a'; (used only by statements still to be translated)\n\t\t// x = 'b'; (used only by statements still to be translated)"
		);
		expect(spec).toContain("\t\tconst x = 'c';");
	});
});

describe('actions', () => {
	test('each action has its own variables', () => {
		const files = [
			{ path: 'T/Action1/Script.mts', text: 'sOrder = "1"' },
			{ path: 'T/Action2/Script.mts', text: 'sOrder = "2"' }
		];
		const [uft] = findTests(files);
		const t = translateTest(uft!, [uft!], indexSource(files));
		expect(t.body).toMatchObject([
			{ title: 'Action1', items: [{ code: ["let sOrder = '1';"] }] },
			{ title: 'Action2', items: [{ code: ["let sOrder = '2';"] }] }
		]);
	});

	test("a call of another test's action does not take a folder of this one", () => {
		const files = [
			{
				path: 'T/Action0/Script.mts',
				text: 'RunAction "Login [Common]", oneIteration\nRunAction "Create order", oneIteration'
			},
			{ path: 'T/Action1/Script.mts', text: 'Wait 1' }
		];
		const [uft] = findTests(files);
		expect(uft?.actions.map((a) => a.name)).toEqual(['Create order']);
	});
});

describe('decodeUftFile', () => {
	test('reads UTF-16 with a byte order mark, UTF-8, and Windows-1252', () => {
		const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from('Größe', 'utf16le')]);
		expect(decodeUftFile(utf16)).toBe('Größe');
		expect(decodeUftFile(new TextEncoder().encode('Größe'))).toBe('Größe');
		expect(decodeUftFile(new Uint8Array([0x47, 0x72, 0xf6, 0xdf, 0x65]))).toBe('Größe');
	});
});

/** The lines of a script that is one piece over and over. */
const repeated = (piece: string) => (count: number) => piece.repeat(count);
const unlimited = (script: string) => scriptLines(script, Infinity);
const waits = (count: number) => unlimited('Wait 1\n'.repeat(count));
const translated = (lines: ReturnType<typeof scriptLines>): Item[] =>
	translateLines(lines, newContext(new Map()));

// Each of these must be read in one pass. The check is how the time grows from a quarter of the
// input to all of it, not the time itself, which depends on what else the machine is doing.
describe('a hostile script', { timeout: 60_000 }, () => {
	const LINES = 80_000;
	const QUARTER = LINES / 4;

	test('blank lines in a function library are read once', () => {
		const ratio = growth(
			QUARTER,
			(lines) => [{ path: 'lib/Common.vbs', text: '\n'.repeat(lines) }],
			indexSource
		);
		expect(ratio).toBeLessThan(LINEAR);
	});

	test('blank lines in a flow are read once', () => {
		const ratio = growth(
			QUARTER,
			(lines) => [
				{ path: 'T/Action0/Script.mts', text: '\n'.repeat(lines) },
				{ path: 'T/Action1/Script.mts', text: 'Wait 1' }
			],
			findTests
		);
		expect(ratio).toBeLessThan(LINEAR);
	});

	test('a statement continued over every line is joined once', () => {
		const script = repeated('x _\n');
		expect(growth(QUARTER, script, unlimited)).toBeLessThan(LINEAR);
		expect(unlimited(script(LINES))).toHaveLength(1);
	});

	test('many statements are translated in one pass', () => {
		expect(growth(QUARTER, waits, translated)).toBeLessThan(LINEAR);
		expect(translated(waits(LINES))).toHaveLength(LINES);
	});

	test('blocks opened and never closed do not grow with every line', () => {
		const script = repeated('If x Then\n');
		expect(growth(QUARTER, script, unlimited)).toBeLessThan(LINEAR);
		expect(unlimited(script(LINES)).at(-1)?.blocks.length).toBeLessThanOrEqual(64);
	});

	test('a line of nothing but quotes is masked in one pass', () => {
		const ratio = growth(100_000, (quotes) => `strPassword = ${'"'.repeat(quotes + 1)}`, translate);
		expect(ratio).toBeLessThan(LINEAR);
	});

	test('a script beyond the line limit is read to the limit, with a note', () => {
		const lines = scriptLines('Wait 1\n'.repeat(MAX_SCRIPT_LINES + 10));
		expect(lines).toHaveLength(MAX_SCRIPT_LINES + 1);
		expect(lines.at(-1)?.source).toContain(`reads the first ${MAX_SCRIPT_LINES}`);
		// Also the statements of one line, with `:` between them.
		const one = scriptLines('a:'.repeat(MAX_SCRIPT_LINES + 10));
		expect(one).toHaveLength(MAX_SCRIPT_LINES + 1);
		expect(one.at(-1)?.source).toContain(`reads the first ${MAX_SCRIPT_LINES}`);
	});

	test('a chain of a hundred thousand objects is looked up no further than objects go', () => {
		const ratio = growth(25_000, (links) => `a${'.b("x")'.repeat(links)}.Set "1"`, translate);
		expect(ratio).toBeLessThan(LINEAR);
	});

	test('parentheses nested too deep are not parsed, and the scan goes on', () => {
		const deep = `x = ${'('.repeat(200_000)}1${')'.repeat(200_000)}`;
		expect(parseStatement(deep)).toEqual({ kind: 'other' });
		const { items } = translate(`${deep}\nSAPGuiSession("Session").Reset`);
		expect(items.map((i) => result(i))).toEqual([
			'not understood by the import',
			'Back to the start: each Playwright test starts on its own anyway'
		]);
		// Up to the limit a nested value is still read.
		expect(parseStatement('x = ((("a")))')).toEqual({
			kind: 'assign',
			target: 'x',
			value: { kind: 'string', value: 'a' }
		});
	});

	test('names that every object inherits are no values of the lookup tables', () => {
		const { items } = translate('x = constructor\ny = __proto__\nz = toString');
		expect(items.map((i) => i.code)).toEqual([[], [], []]);
		expect(items.every((i) => i.open === 'a value the import cannot translate')).toBe(true);
		expect(sidLocator('wnd[0]/usr/constructor[1]')).toBe(
			"page.locateSID('wnd[0]/usr/constructor[1]')"
		);
	});
});

/** Everything the import writes about a statement: the comment, the plan step, the code. */
const written = (items: Statement[]) =>
	items.map((i) => [i.source, i.describe, i.open ?? '', ...i.code].join('\n')).join('\n');

/** Everything the import writes about any item: also a comment, and a call of an action. */
function writtenOf(item: Item): string {
	if (item.kind === 'comment') return item.text;
	return item.kind === 'statement' ? written([item]) : item.source;
}

/** The statements as the import writes them into the comment of the test file. */
const sourceOf = (script: string) => translate(script).items.map((i) => i.source);

// Addresses with a password, put together here: written out, the linter takes them for real ones.
const HOST = 'sap.example.com';
const SAP_PW = 'sap-password';
const PWD = 'pwd';
const BEFORE_HOST = 'alice:Secret1';

describe('passwords in a script', () => {
	const SECRET = 'S3cret!pw';

	test.each([
		[
			'a field not in a repository',
			`SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set "${SECRET}"`
		],
		[
			'a field described in the script',
			`Browser("B").Page("P").WebEdit("type:=password").Set "${SECRET}"`
		],
		[
			'SetSecure on any field',
			`SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Field 7").SetSecure "${SECRET}"`
		],
		[
			'inside a condition',
			`If ok Then\n  SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Kennwort").Set "${SECRET}"\nEnd If`
		],
		[
			'a one-line If',
			`If ok Then SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set "${SECRET}"`
		],
		[
			'inside With',
			`With SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password")\n  .Set "${SECRET}"\nEnd With`
		],
		[
			'With inside a condition',
			`If ok Then\nWith SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password")\n  .Set "${SECRET}"\nEnd With\nEnd If`
		],
		['a library call', `Login "ALICE", "${SECRET}"`],
		['a call with parentheses', `Call SapLogon("ALICE", "${SECRET}")`],
		['a sign-in call in a value', `ok = Login("ALICE", "${SECRET}")`],
		['an action that signs in', `RunAction "Login [Common]", oneIteration, "ALICE", "${SECRET}"`],
		['a variable', `strPassword = "${SECRET}"`],
		['a short variable', `pw = "${SECRET}"`],
		['a variable in parts', `sPwd = "S3cret" & "!pw" & "${SECRET}"`],
		['a comparison', `If strPassword = "${SECRET}" Then\n  Wait 1\nEnd If`],
		['a comment', `' the password is ${SECRET}`],
		['an encrypted value', `x = Crypt.Encrypt("${SECRET}")`]
	])('%s: the value is left out', (_, script) => {
		const ctx = newContext(readRepository(REPOSITORY_XML));
		const items = translateLines(scriptLines(script), ctx);
		const text = items.map((i) => writtenOf(i)).join('\n');
		expect(text).not.toContain(SECRET);
		expect(text).not.toContain('S3cret');
		expect(items.length).toBeGreaterThan(0);
	});

	test('every literal of a value in parts is left out, the name of the field stays', () => {
		const { items } = translate(
			'SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set "part1" & "part2"'
		);
		expect(items[0]?.source).toBe(
			'SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set "***" & "***"'
		);
		expect(items[0]?.code).toEqual([]);
	});

	test('a password a variable is set to is no variable of the test', () => {
		const { items, ctx } = translate('strPassword = "x1"\nuser = "ALICE"');
		expect(items[0]?.code).toEqual([]);
		expect(items[0]?.open).toContain('a password or sign-in value written in the script');
		expect(items[0]?.source).toBe('strPassword = "***"');
		expect(ctx.vars.has('strpassword')).toBe(false);
		expect(items[1]?.code).toEqual(["let user = 'ALICE';"]);
	});

	test('a function of a library that takes a password, by its parameters', () => {
		const files = [
			{
				path: 'lib/Common.qfl',
				text: 'Public Function OpenSystem(ByVal user, ByVal sPwd)\nEnd Function'
			},
			{ path: 'T/Action1/Script.mts', text: 'OpenSystem "ALICE", "x1y2"\nOther "ALICE", "x1y2"' }
		];
		const index = indexSource(files);
		expect([...index.secretFunctions]).toEqual(['opensystem']);
		const [uft] = findTests(files);
		const t = translateTest(uft!, [uft!], index);
		const spec = JSON.stringify(t.body);
		expect(spec).toContain('OpenSystem \\"***\\", \\"***\\"');
		expect(spec).toContain('Other \\"ALICE\\", \\"x1y2\\"');
	});

	test.each([
		['a variable with a number', 'strPwd1'],
		['capitals with a number', 'PWD2'],
		['one word in capitals', 'USERPWD'],
		['one word in small letters', 'userpw'],
		['a short form', 'pswd'],
		['a short form with a prefix', 'strPswd'],
		['a passcode', 'passcode']
	])('%s is the name of a password', (_, name) => {
		expect(sourceOf(`${name} = "hunter2"`)).toEqual([`${name} = "***"`]);
	});

	test('names that only look alike are no passwords', () => {
		const names = ['bypass', 'compass', 'micPass', 'pwm', 'spwx', 'shipTo1', 'update', 'power'];
		expect(sourceOf(names.map((n) => `${n} = "hunter2"`).join('\n'))).toEqual(
			names.map((n) => `${n} = "hunter2"`)
		);
	});

	test('a password of digits is left out, and a value written before the name', () => {
		const { items } = translate('pw = 123456\ncount = 123456');
		expect(items[0]?.source).toBe('pw = ***');
		expect(items[0]?.code).toEqual([]);
		expect(items[1]?.source).toBe('count = 123456');
		expect(items[1]?.code).toHaveLength(1);
		expect(sourceOf('If "Secret1" = strPassword Then\nEnd If')).toEqual([
			'If "***" = strPassword Then'
		]);
		expect(sourceOf('If "Sec" & "ret1" <> strPassword Then\nEnd If')).toEqual([
			'If "***" & "***" <> strPassword Then'
		]);
		expect(
			sourceOf('SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set 4711')
		).toEqual(['SAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set ***']);
	});

	test.each([
		['strPassword = Trim("hunter2")', 'strPassword = Trim("***")'],
		['Login "user", Trim("hunter2")', 'Login "***", Trim("***")'],
		['Call Login("user", CStr("hunter2"))', 'Call Login("***", CStr("***"))'],
		['strPassword = "hun" & Trim("ter2")', 'strPassword = "***" & Trim("***")'],
		['ok = Login("user", UCase("hunter2"))', 'ok = Login("***", UCase("***"))']
	])('a value inside a function is left out: %s', (script, masked) => {
		const { items } = translate(script);
		expect(items[0]?.source).toBe(masked);
		expect(items[0]?.code).toEqual([]);
		expect(written(items)).not.toContain('hunter2');
		expect(written(items)).not.toContain('ter2');
	});

	test('the values of an action that signs in are left out, its name stays', () => {
		const ctx = newContext(readRepository(REPOSITORY_XML));
		const items = translateLines(
			scriptLines('RunAction "Login [Common]", oneIteration, "user", Trim("hunter2")'),
			ctx
		);
		expect(items.map((i) => writtenOf(i)).join('\n')).toContain(
			'RunAction "Login [Common]", oneIteration, "***", Trim("***")'
		);
	});

	test('the name of a value read from the data sheet stays, and the statement is translated', () => {
		const { items } = translate('strPassword = DataTable("Password", dtGlobalSheet)');
		expect(items[0]?.source).toBe('strPassword = DataTable("Password", dtGlobalSheet)');
		expect(items[0]?.code.join(' ')).toContain('DATA.Password');
	});

	test.each([
		['Environment("Password") = "hunter2"', 'Environment("Password") = "***"'],
		['Environment.Value("Password") = "hunter2"', 'Environment.Value("Password") = "***"'],
		[
			'DataTable.Value("Password", dtGlobalSheet) = "hunter2"',
			'DataTable.Value("Password", dtGlobalSheet) = "***"'
		],
		['Parameter("Password") = "hunter2"', 'Parameter("Password") = "***"'],
		['dict("password") = "hunter2"', 'dict("password") = "***"'],
		['dict.Add "password", "hunter2"', 'dict.Add "password", "***"']
	])('a password put under a key is left out: %s', (script, masked) => {
		const { items } = translate(script);
		expect(items[0]?.source).toBe(masked);
		expect(written(items)).not.toContain('hunter2');
		// Under another key the value stays.
		const other = script.replace(/password/i, 'Plant');
		expect(sourceOf(other)).toEqual([other]);
	});

	test('a password in a variable with any name, by the sign-in it is handed to', () => {
		const { items, ctx } = translate(
			['sKey = "Secret1"', 'plant = "1010"', 'SAP_Logon sUser, sKey', 'other = "Secret1"'].join(
				'\n'
			)
		);
		expect(items.map((i) => i.source)).toEqual([
			'sKey = "***"',
			'plant = "1010"',
			'SAP_Logon sUser, sKey',
			'other = "***"'
		]);
		expect(items[0]?.open).toContain('a password or sign-in value written in the script');
		expect(ctx.vars.has('skey')).toBe(false);
		expect(items[1]?.code).toEqual(["let plant = '1010';"]);
		expect(written(items)).not.toContain('Secret1');
	});

	test.each([
		['SetSecure', 'k = "Secret1"\nBrowser("B").Page("P").WebEdit("Field 7").SetSecure k'],
		[
			'a password field',
			'k = "Secret1"\nSAPGuiSession("S").SAPGuiWindow("W").SAPGuiEdit("Password").Set k'
		],
		['an action that signs in', 'k = "Secret1"\nRunAction "Login [Common]", oneIteration, u, k'],
		['a sign-in call in a value', 'k = "Secret1"\nok = Login(u, k)'],
		['a one-line If', 'k = "Secret1"\nIf ready Then SAP_Logon u, k'],
		['a call after the variable is set twice', 'k = "a"\nk = "Secret1"\nLogin u, k']
	])('a variable handed to %s is a password', (_, script) => {
		const { items } = translate(script);
		expect(written(items)).not.toContain('Secret1');
	});

	test('the value of a password is left out wherever it is written again', () => {
		expect(
			sourceOf('Password = "Secret1"\nx = "Secret1"\nMsgBox "Secret1" & y\nz = "Secret"')
		).toEqual(['Password = "***"', 'x = "***"', 'MsgBox "***" & y', 'z = "Secret"']);
		// A user and a client of a sign-in call with several values stay elsewhere, and so does a
		// value too short to tell.
		expect(sourceOf('Login "ALICE", "Secret1"\nuser = "ALICE"\npw = "X"\nmark = "X"')).toEqual([
			'Login "***", "***"',
			'user = "ALICE"',
			'pw = "***"',
			'mark = "X"'
		]);
	});

	test.each([
		[
			'a query parameter',
			`Browser("B").Navigate "https://${HOST}/sap/bc/gui/sap/its/webgui?sap-client=100&sap-user=ALICE&${SAP_PW}=Secret1"`,
			`Browser("B").Navigate "https://${HOST}/sap/bc/gui/sap/its/webgui?sap-client=100&sap-user=ALICE&${SAP_PW}=***"`
		],
		[
			'a user and password before the host',
			`Browser("B").Navigate "https://${BEFORE_HOST}@${HOST}/ui#Shell-home"`,
			`Browser("B").Navigate "https://***@${HOST}/ui#Shell-home"`
		],
		[
			'a browser started with the address',
			`SystemUtil.Run "chrome.exe", "https://${HOST}/ui?${PWD}=Secret1&x=1"`,
			`SystemUtil.Run "chrome.exe", "https://${HOST}/ui?${PWD}=***&x=1"`
		],
		[
			'a browser started with a user before the host',
			`SystemUtil.Run "iexplore.exe", "https://${BEFORE_HOST}@${HOST}/ui"`,
			`SystemUtil.Run "iexplore.exe", "https://***@${HOST}/ui"`
		],
		[
			'an address kept in a variable',
			`url = "https://${HOST}/ui?${SAP_PW}=Secret1"`,
			`url = "https://${HOST}/ui?${SAP_PW}=***"`
		]
	])('a password in an address is left out: %s', (_, script, masked) => {
		const { items } = translate(script);
		expect(items[0]?.source).toBe(masked);
		expect(items[0]?.code).toEqual([]);
		expect(items[0]?.open).toContain('a password or sign-in value written in the script');
		expect(written(items)).not.toContain('Secret1');
	});

	test('an address without a password is opened as before', () => {
		const { items } = translate(
			'Browser("B").Navigate "https://sap.example.com/ui?sap-client=100#Shell-home"'
		);
		expect(items[0]?.code).toEqual([
			"await page.goto(new URL('/ui?sap-client=100#Shell-home', process.env.SAP_URL).href);"
		]);
	});

	test('ordinary values stay as they are', () => {
		const { items } = translate(
			[
				'Reporter.ReportEvent micPass, "Order", "Saved"',
				'x = DataTable("Password", dtGlobalSheet)',
				'Browser("Login").Page("Login").WebButton("Log in").Click',
				'If CatalogInfo("A1") = "B2" Then',
				'End If',
				'name = "ALICE"'
			].join('\n')
		);
		const text = written(items);
		expect(text).not.toContain('***');
		expect(text).toContain('DATA.Password');
		expect(text).toContain('If CatalogInfo("A1") = "B2" Then');
	});
});
