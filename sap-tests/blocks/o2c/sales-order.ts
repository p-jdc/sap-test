// Blocks for sales orders: finding codes a new order can use, creating one over the API or in
// Fiori, and opening one in WebGUI. The steps themselves are in helpers/sales-order.ts and
// helpers/webgui.ts; these blocks give them names, declared inputs and outputs, and a read-back.
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { z } from 'zod';
import { block } from '../../sap-plugin/block';
import type { Cleanup, Page, SapApiFixtures } from '../../sap-plugin/odata';
import { expect } from '../../sap-plugin/odata';
import { button, input } from '../../helpers/fiori';
import {
	createSalesOrder,
	deleteByReferenceAfterTest,
	findOrderTemplate,
	findSalesOrderByReference,
	newReference
} from '../../helpers/sales-order';
import { field, pressKey, runTransaction } from '../../helpers/webgui';

type Api = { sapApi: HttpDestination; salesOrder: SapApiFixtures['salesOrder'] };

const code = z.string().trim().min(1);

const reference = code
	.max(35)
	.optional()
	.describe(
		'The customer reference the order carries, to find it again. Leave it empty for a new one (PW-…) that no other test uses.'
	);

export const findSalesOrderCodes = block(
	{
		name: 'Find codes for a new sales order',
		description:
			'Reads the newest standard order (type OR) without delivery or billing block that no test made, over the API, and returns its organization, customer and material, so a new order fits the customizing and master data of the system under test. Creates nothing.',
		process: 'o2c',
		system: 'sap',
		channel: 'odata',
		inputs: z.object({
			plant: code
				.optional()
				.describe(
					'Only an order with a main item from this plant counts; its material is one the plant has.'
				)
		}),
		outputs: z.object({
			salesOrganization: code.describe('Sales organization'),
			distributionChannel: code.describe('Distribution channel'),
			division: code.describe('Division'),
			soldToParty: code.describe('Sold-to party: a customer of that sales area'),
			material: code.describe('A material sold in that sales area'),
			unit: code.describe('The sales unit of that material'),
			plant: z.string().describe('The plant of that material, empty when the order item has none')
		})
	},
	async ({ sapApi, salesOrder }: Api, { plant }) => {
		const template = await findOrderTemplate(salesOrder, sapApi, { plant });
		return {
			salesOrganization: template.salesOrganization,
			distributionChannel: template.distributionChannel,
			division: template.organizationDivision,
			soldToParty: template.soldToParty,
			material: template.material,
			unit: template.unit,
			plant: template.plant
		};
	}
);

export const createSalesOrderByApi = block(
	{
		name: 'Create sales order (API)',
		description:
			'Creates a standard order with one item over the API, with the codes of the newest order no test made (see "Find codes for a new sales order"), and deletes it after the test.',
		process: 'o2c',
		system: 'sap',
		channel: 'odata',
		inputs: z.object({
			quantity: z.number().int().positive().default(2).describe('Quantity of the one item'),
			reference
		}),
		outputs: z.object({
			salesOrder: code.describe('The number SAP gave the order'),
			reference: code.describe('The customer reference of the order'),
			soldToParty: code.describe('Sold-to party'),
			material: code.describe('Material of the item'),
			unit: code.describe('Unit of the item'),
			quantity: z.number().describe('Quantity of the item')
		})
	},
	async ({ sapApi, salesOrder, cleanup }: Api & { cleanup: Cleanup }, given) => {
		const ref = given.reference ?? newReference();
		const order = await createSalesOrder(salesOrder, sapApi, cleanup, ref, given.quantity);
		return { ...order, reference: ref };
	}
);

export const createSalesOrderInFiori = block(
	{
		name: 'Create sales order in Fiori',
		description:
			'Starts on the sales order app the page shows (after page.SAPLogin): Create, enters the sold-to party and a customer reference, saves, and waits for the confirmation. Then reads the saved order back over the API by its reference. Every order with that reference is deleted after the test, also when the save fails.',
		process: 'o2c',
		system: 'sap',
		channel: 'fiori',
		inputs: z.object({
			soldToParty: code.describe(
				'Sold-to party, for example from "Find codes for a new sales order"'
			),
			reference
		}),
		outputs: z.object({
			salesOrder: code.describe('The number SAP gave the order'),
			reference: code.describe('The customer reference of the order'),
			soldToParty: z.string().describe('The sold-to party SAP saved')
		})
	},
	async ({ page, sapApi, salesOrder, cleanup }: Api & { page: Page; cleanup: Cleanup }, given) => {
		const ref = given.reference ?? newReference();
		// Before saving: the order is deleted after the test even if it is never found.
		deleteByReferenceAfterTest(salesOrder, sapApi, cleanup, ref);
		await button(page, 'Create').click();
		await input(page, 'Sold-To Party').fill(given.soldToParty);
		await input(page, 'Customer Reference').fill(ref);
		await button(page, 'Save').click();
		await expect(page.getByText('Sales order')).toBeVisible();
		const saved = await findSalesOrderByReference(salesOrder, sapApi, ref);
		return { salesOrder: saved.salesOrder, reference: ref, soldToParty: saved.soldToParty ?? '' };
	}
);

/** The transaction that opens a sales order for each way of opening it. */
const OPEN_WITH = { display: 'VA03', change: 'VA02' } as const;

export const openSalesOrder = block(
	{
		name: 'Open sales order in WebGUI',
		description:
			"Starts VA03 (display) or VA02 (change) on the page, enters the order number and presses Enter. Ends on the order overview, or on the first screen with SAP's error in the status bar. In change mode it leaves the transaction after the test, before the order is deleted: SAP cannot delete an order a session holds.",
		process: 'o2c',
		system: 'sap',
		channel: 'webgui',
		inputs: z.object({
			salesOrder: code.describe('Order number'),
			mode: z
				.enum(['display', 'change'])
				.default('display')
				.describe('display opens VA03, change opens VA02 and locks the order')
		}),
		outputs: z.object({})
	},
	async ({ page, cleanup }: { page: Page; cleanup: Cleanup }, { salesOrder, mode }) => {
		const tcode = OPEN_WITH[mode];
		if (mode === 'change')
			cleanup(`leave ${tcode} (sales order ${salesOrder})`, () => runTransaction(page, ''));
		await runTransaction(page, tcode);
		await field(page, 'VBAK-VBELN').fill(salesOrder);
		await pressKey(page, 'Enter');
		return {};
	}
);
