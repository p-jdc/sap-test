// Blocks for outbound deliveries over API_OUTBOUND_DELIVERY_SRV: create one for a sales order,
// pick it and post its goods issue. Against a real system, picking and goods issue need stock of
// the material in its plant. A shipping point of a decentralized EWM picks and posts there, not in
// S/4HANA: picking then fails, and these blocks do not apply to such a plant.
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import moment from 'moment';
import { z } from 'zod';
import { block } from '../../sap-plugin/block';
import type { Cleanup, SapApiFixtures } from '../../sap-plugin/odata';
import { expect } from '../../sap-plugin/odata';

type Api = { sapApi: HttpDestination; outboundDelivery: SapApiFixtures['outboundDelivery'] };

const code = z.string().trim().min(1);
const deliveryDocument = code.describe('Delivery number');

/**
 * The delivery's ETag for If-Match: S/4HANA refuses the picking and goods issue actions without it
 * (428). Read right before the action, as each action changes it. The mock hands out none and only
 * checks that one is sent, so it gets `*`.
 */
async function etagOf({ sapApi, outboundDelivery }: Api, delivery: string) {
	const { outbDeliveryHeaderApi: deliveries } = outboundDelivery;
	const read = await deliveries.requestBuilder().getByKey(delivery).execute(sapApi);
	return read.versionIdentifier ?? '*';
}

export const createDelivery = block(
	{
		name: 'Create outbound delivery',
		description:
			'Creates an outbound delivery with reference to one item of a sales order over the API, and deletes it after the test (before the order). Reads the delivery back and checks that it has one item from that order; returns what it holds, and the delivery status SAP then shows on the order.',
		process: 'o2c',
		system: 'sap',
		channel: 'odata',
		inputs: z.object({
			salesOrder: code.describe('The sales order to deliver'),
			item: code.default('10').describe('The item of the order to deliver')
		}),
		outputs: z.object({
			deliveryDocument,
			material: z.string().describe('Material of the delivery item'),
			quantity: z.number().optional().describe('Delivery quantity of the item'),
			pickingStatus: z.string().describe('Overall picking status: A not picked, C picked'),
			goodsMovementStatus: z
				.string()
				.describe('Overall goods movement status: A not posted, C posted'),
			orderDeliveryStatus: z
				.string()
				.describe('Overall delivery status of the sales order afterwards: C fully delivered')
		})
	},
	async (
		{
			sapApi,
			outboundDelivery,
			salesOrder: orders,
			cleanup
		}: Api & {
			salesOrder: SapApiFixtures['salesOrder'];
			cleanup: Cleanup;
		},
		{ salesOrder, item }
	) => {
		const { outbDeliveryHeaderApi: deliveries, outbDeliveryItemApi: items } = outboundDelivery;
		const draft = deliveries
			.entityBuilder()
			.toDeliveryDocumentItem([
				items.entityBuilder().referenceSdDocument(salesOrder).referenceSdDocumentItem(item).build()
			])
			.build();
		const created = await deliveries.requestBuilder().create(draft).execute(sapApi);
		// The system assigns the number.
		expect(created.deliveryDocument).toBeTruthy();
		// Runs before the order is deleted: cleanup steps run newest first.
		cleanup(`delete delivery ${created.deliveryDocument}`, () =>
			deliveries
				.requestBuilder()
				.delete(created.deliveryDocument)
				// The delivery has an ETag; If-Match: * deletes it whatever the test changed.
				.ignoreVersionIdentifier()
				.execute(sapApi)
		);

		const stored = await deliveries
			.requestBuilder()
			.getByKey(created.deliveryDocument)
			.select(
				deliveries.schema.DELIVERY_DOCUMENT,
				deliveries.schema.OVERALL_PICKING_STATUS,
				deliveries.schema.OVERALL_GOODS_MOVEMENT_STATUS,
				deliveries.schema.TO_DELIVERY_DOCUMENT_ITEM
			)
			.execute(sapApi);
		expect(stored.toDeliveryDocumentItem, 'the items of the new delivery').toHaveLength(1);
		const [line] = stored.toDeliveryDocumentItem;
		expect(line.referenceSdDocument, 'the order the delivery item refers to').toBe(salesOrder);
		const order = await orders.salesOrderApi.requestBuilder().getByKey(salesOrder).execute(sapApi);
		return {
			deliveryDocument: created.deliveryDocument,
			material: line.material ?? '',
			quantity: line.actualDeliveryQuantity?.toNumber(),
			pickingStatus: stored.overallPickingStatus ?? '',
			goodsMovementStatus: stored.overallGoodsMovementStatus ?? '',
			orderDeliveryStatus: order.overallDeliveryStatus ?? ''
		};
	}
);

export const pickDelivery = block(
	{
		name: 'Pick all items of a delivery',
		description:
			'Picks every item of an outbound delivery over the API (PickAllItems) and reads the delivery back.',
		process: 'o2c',
		system: 'sap',
		channel: 'odata',
		inputs: z.object({ deliveryDocument }),
		outputs: z.object({
			pickingStatus: z.string().describe('Overall picking status afterwards: C picked')
		})
	},
	async (api: Api, { deliveryDocument: delivery }) => {
		const { outbDeliveryHeaderApi: deliveries, operations } = api.outboundDelivery;
		await operations
			.pickAllItems({ deliveryDocument: delivery })
			.addCustomHeaders({ 'if-match': await etagOf(api, delivery) })
			.execute(api.sapApi);
		const picked = await deliveries.requestBuilder().getByKey(delivery).execute(api.sapApi);
		return { pickingStatus: picked.overallPickingStatus ?? '' };
	}
);

export const postGoodsIssue = block(
	{
		name: 'Post goods issue for a delivery',
		description:
			'Posts the goods issue of a picked outbound delivery over the API (PostGoodsIssue) and reads the delivery back. Reverses the goods issue after the test, before the delivery is deleted: a delivery with goods issue cannot be deleted.',
		process: 'o2c',
		system: 'sap',
		channel: 'odata',
		inputs: z.object({ deliveryDocument }),
		outputs: z.object({
			goodsMovementStatus: z
				.string()
				.describe('Overall goods movement status afterwards: C posted'),
			goodsMovementDate: z
				.string()
				.optional()
				.describe('The actual goods movement date SAP saved, as YYYY-MM-DD')
		})
	},
	async (api: Api & { cleanup: Cleanup }, { deliveryDocument: delivery }) => {
		const { outbDeliveryHeaderApi: deliveries, operations } = api.outboundDelivery;
		await operations
			.postGoodsIssue({ deliveryDocument: delivery })
			.addCustomHeaders({ 'if-match': await etagOf(api, delivery) })
			.execute(api.sapApi);
		// Before the delivery is deleted: a delivery with goods issue cannot be deleted.
		api.cleanup(`reverse goods issue of delivery ${delivery}`, async () =>
			operations
				.reverseGoodsIssue({
					deliveryDocument: delivery,
					actualGoodsMovementDate: moment.utc().startOf('day')
				})
				.addCustomHeaders({ 'if-match': await etagOf(api, delivery) })
				.execute(api.sapApi)
		);
		const posted = await deliveries.requestBuilder().getByKey(delivery).execute(api.sapApi);
		const date = posted.actualGoodsMovementDate;
		return {
			goodsMovementStatus: posted.overallGoodsMovementStatus ?? '',
			goodsMovementDate: date?.isValid() ? date.utc().format('YYYY-MM-DD') : undefined
		};
	}
);
