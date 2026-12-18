import { describe, expect, test } from 'vitest';
import { FILE_NAME, sellFromStock } from '../../test/best-practices/sell-from-stock.js';
import { docx, p, tbl } from '../../test/docx.js';
import {
	BpError,
	parseTestScript,
	readTestScript,
	sampleValues,
	withoutSamples
} from './best-practices.js';

const problem = async (promise: Promise<unknown>) => {
	try {
		await promise;
	} catch (e) {
		if (e instanceof BpError) return e.problem;
		throw e;
	}
	return 'none';
};

const STEPS_HEAD = ['Test Step #', 'Test Step Name', 'Instruction', 'Expected Result'];

describe('readTestScript', () => {
	test('reads the parts of the template', async () => {
		const script = await readTestScript(sellFromStock(), FILE_NAME);
		expect(script).toEqual({
			fileName: FILE_NAME,
			scopeItem: 'BD9',
			title: 'Sell from Stock (BD9)',
			product: 'SAP S/4HANA 2023',
			language: 'EN',
			purpose: 'This scope item covers the sale of goods from stock.',
			roles: [
				{ name: 'Internal Sales Representative', id: 'SAP_BR_INTERNAL_SALES_REP' },
				{ name: 'Shipping Specialist', id: 'SAP_BR_SHIPPING_SPECIALIST' }
			],
			data: [
				{ what: 'Sales Organization', sample: '1710' },
				{
					what: 'Sold-to Party',
					sample: '17100001 (Domestic US Customer 1)',
					details: 'Any customer of the sales area'
				},
				{ what: 'Material', sample: 'TG11, TG12', details: 'Trading goods with stock' }
			],
			procedures: [
				{
					number: 1,
					name: 'Create Sales Order',
					intro:
						'Create a standard sales order for customer 17100001.\nNavigation: Fiori app Create Sales Orders (VA01)',
					steps: [
						{
							name: 'Log On',
							instruction: 'Log on to the SAP Fiori launchpad as an Internal Sales Representative.',
							expected: 'The SAP Fiori launchpad displays.'
						},
						{
							name: 'Access the App',
							instruction: 'Open Create Sales Orders (VA01).',
							expected: 'The Create Sales Order: Initial Screen displays.'
						},
						{
							name: 'Enter Header Data',
							instruction:
								'Make the following entries:\nField Name | User Action and Values\nSold-To Party | 17100001\nMaterial | TG11',
							expected: 'The item for TG11 shows.'
						},
						{
							name: 'Save',
							instruction: 'Choose Save.',
							expected: 'Standard Order 12345 has been saved.'
						}
					]
				},
				{
					number: 2,
					name: 'Create Outbound Delivery',
					intro: '',
					steps: [
						{
							name: 'Choose Create Delivery.',
							instruction: 'Choose Create Delivery.\nCheck the shipping point 1710.',
							expected: 'The delivery is created.'
						}
					]
				}
			]
		});
	});

	test('takes the title and the scope item from the properties, or the file name', () => {
		const blocks = [
			{ kind: 'paragraph' as const, text: 'Procedure A', level: 1 },
			{ kind: 'table' as const, rows: [STEPS_HEAD, ['1', 'Do', 'Do it', 'Done']] }
		];
		const fromTitle = parseTestScript({ blocks, title: 'Accounts Payable (J60)' }, 'x.docx');
		expect([fromTitle.title, fromTitle.scopeItem]).toEqual(['Accounts Payable (J60)', 'J60']);
		const fromName = parseTestScript({ blocks }, '1EZ_S4CLD2502_BPD_DE_XX.docx');
		expect([fromName.title, fromName.scopeItem, fromName.language]).toEqual([
			'Procedure A',
			'1EZ',
			'DE'
		]);
		// A file name that does not start with a scope item gives none.
		expect(parseTestScript({ blocks }, 'Test_Script.docx').scopeItem).toBe('');
	});

	test('reads German column headings, and a procedure without a heading of its own', async () => {
		const bytes = docx(
			tbl([
				['Testschritt #', 'Testschrittname', 'Anweisung', 'Erwartetes Ergebnis'],
				['1', 'Anmelden', 'Melden Sie sich an.', 'Das Launchpad erscheint.']
			])
		);
		const script = await readTestScript(bytes, 'BD9_OP2023_BPD_DE_XX.docx');
		expect(script.procedures).toEqual([
			{
				number: 1,
				name: 'Procedure 1',
				intro: '',
				steps: [
					{
						name: 'Anmelden',
						instruction: 'Melden Sie sich an.',
						expected: 'Das Launchpad erscheint.'
					}
				]
			}
		]);
	});

	test('puts two step tables under one heading into one procedure', async () => {
		const bytes = docx(
			[
				p('Post Goods Issue', 1),
				tbl([STEPS_HEAD, ['1', 'A', 'Do A', 'A done']]),
				p('Between the tables'),
				tbl([STEPS_HEAD, ['2', 'B', 'Do B', 'B done']])
			].join('')
		);
		const { procedures } = await readTestScript(bytes, 'x.docx');
		expect(procedures.map((pr) => [pr.name, pr.intro, pr.steps.map((s) => s.name)])).toEqual([
			['Post Goods Issue', 'Between the tables', ['A', 'B']]
		]);
	});

	test('refuses a document without a table of steps, and a file that is no document', async () => {
		expect(await problem(readTestScript(docx(p('Just a letter')), 'letter.docx'))).toBe('noSteps');
		expect(await problem(readTestScript(new Uint8Array(100), 'x.docx'))).toBe('notZip');
	});

	test('cuts a text that is too long', async () => {
		const bytes = docx(tbl([STEPS_HEAD, ['1', 'A', 'x'.repeat(10_000), 'ok']]));
		const [procedure] = (await readTestScript(bytes, 'x.docx')).procedures;
		expect(procedure?.steps[0]?.instruction).toHaveLength(4000);
		expect(procedure?.steps[0]?.instruction.endsWith('…')).toBe(true);
	});
});

describe('sample values', () => {
	test('are the codes with a digit in the sample column, the longest first', () => {
		const values = sampleValues({
			data: [
				{ what: 'Sales Organization', sample: '1710' },
				{ what: 'Customer', sample: '17100001 (Domestic US Customer 1)' },
				{ what: 'Material', sample: 'TG11, TG12' },
				{ what: 'Plant', sample: 'Plant 1710 / US' }
			]
		});
		// 1710 is the sample of two rows: named by both, so that neither is taken for the other.
		expect(values).toEqual([
			{ value: '17100001', what: 'Customer' },
			{ value: '1710', what: 'Sales Organization / Plant' },
			{ value: 'TG11', what: 'Material' },
			{ value: 'TG12', what: 'Material' }
		]);
	});

	test('are replaced by the name of their row where they stand as a word of their own', () => {
		const samples = [
			{ value: '17100001', what: 'Sold-to Party' },
			{ value: '1710', what: 'Sales [Org]' },
			{ value: 'TG11', what: 'Material' }
		];
		expect(
			withoutSamples('Customer 17100001 in 1710, material TG11; not TG110 or X1710', samples)
		).toBe('Customer [Sold-to Party] in [Sales Org], material [Material]; not TG110 or X1710');
	});
});
