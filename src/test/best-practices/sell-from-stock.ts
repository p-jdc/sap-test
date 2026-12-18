// A test script in the layout of SAP's Best Practices template, written by hand for the tests: it is
// NOT a copy of SAP's script for BD9, and its texts are made up. Replace it with a trimmed real
// script once one has been through the import (issue #351).
import { docx, p, tbl } from '../docx.js';

/** A cell with a table inside it, as SAP writes the field values of a step. */
const fields = tbl([
	['Field Name', 'User Action and Values'],
	['Sold-To Party', '17100001'],
	['Material', 'TG11']
]);

const BODY = [
	p('Test Script', 0),
	p('SAP S/4HANA – 2023'),
	p('Sell from Stock (BD9)'),
	// What Word leaves in a paragraph besides its text.
	'<w:p><w:bookmarkStart w:id="0" w:name="_Toc1"/><w:r><w:t>Purpose</w:t></w:r><w:bookmarkEnd w:id="0"/><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr></w:p>',
	'<w:p><w:r><w:t xml:space="preserve">This scope item </w:t></w:r><w:proofErr w:type="spellStart"/><w:r><w:t>covers</w:t></w:r><w:del><w:r><w:delText> deleted</w:delText></w:r></w:del><w:r><w:t xml:space="preserve"> the sale of goods from stock.</w:t></w:r></w:p>',
	p('1 Prerequisites', 1),
	p('1.1 Roles', 2),
	tbl([
		['Business Role', 'Business Role ID', 'Log On'],
		['Internal Sales Representative', 'SAP_BR_INTERNAL_SALES_REP', 'Yes'],
		['Shipping Specialist', 'SAP_BR_SHIPPING_SPECIALIST', 'Yes']
	]),
	p('1.2 Master Data, Organizational Data, and Other Data', 2),
	tbl([
		['Data', 'Sample Value / Details', 'Comment'],
		['Sales Organization', '1710', ''],
		['Sold-to Party', '17100001 (Domestic US Customer 1)', 'Any customer of the sales area'],
		['Material', 'TG11, TG12', 'Trading goods with stock']
	]),
	p('2 Overview Table', 1),
	tbl([
		['Process Step', 'Business Role', 'Expected Results'],
		['Create Sales Order', 'Internal Sales Representative', 'Order is created']
	]),
	p('3 Test Procedures', 1),
	p('3.1 Create Sales Order', 2),
	p('Purpose', 3),
	p('Create a standard sales order for customer 17100001.'),
	// A paragraph inside a content control.
	`<w:sdt><w:sdtPr/><w:sdtContent>${p('Navigation: Fiori app Create Sales Orders (VA01)')}</w:sdtContent></w:sdt>`,
	p('Procedure', 3),
	tbl([
		['Test Step #', 'Test Step Name', 'Instruction', 'Expected Result', 'Pass / Fail / Comment'],
		[
			'1',
			'Log On',
			'Log on to the SAP Fiori launchpad as an Internal Sales Representative.',
			'The SAP Fiori launchpad displays.',
			''
		],
		[
			'2',
			'Access the App',
			'Open Create Sales Orders (VA01).',
			'The Create Sales Order: Initial Screen displays.',
			''
		],
		[
			'3',
			'Enter Header Data',
			`<w:p><w:r><w:t>Make the following entries:</w:t></w:r></w:p>${fields}`,
			'The item for TG11 shows.',
			''
		],
		// The heading row again, where the table goes on over a page break.
		['Test Step #', 'Test Step Name', 'Instruction', 'Expected Result', 'Pass / Fail / Comment'],
		['4', 'Save', 'Choose Save.', 'Standard Order 12345 has been saved.', '']
	]),
	p('3.2 Create Outbound Delivery', 2),
	p('Procedure', 3),
	// A row spanning the table, and a step without a name.
	`<w:tbl><w:tr><w:tc>${p('Test Step #')}</w:tc><w:tc>${p('Test Step Name')}</w:tc><w:tc>${p('Instruction')}</w:tc><w:tc>${p('Expected Result')}</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val="4"/></w:tcPr>${p('')}</w:tc></w:tr><w:tr><w:tc>${p('1')}</w:tc><w:tc>${p('')}</w:tc><w:tc>${p('Choose Create Delivery.\nCheck the shipping point 1710.')}</w:tc><w:tc>${p('The delivery is created.')}</w:tc></w:tr></w:tbl>`,
	p('4 Appendix', 1),
	p('Nothing to test here.')
].join('');

export const FILE_NAME = 'BD9_S4HANA2023_BPD_EN_XX.docx';

export const sellFromStock = () => docx(BODY);
