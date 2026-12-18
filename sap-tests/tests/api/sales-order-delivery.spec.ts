// KI-generiert, geprüft von: <Name>
// The sales chain over the S/4HANA APIs: sales order → outbound delivery → picking → goods issue,
// each a block (blocks/o2c). No browser: the requests go straight to API_SALES_ORDER_SRV and
// API_OUTBOUND_DELIVERY_SRV through the typed clients in odata/clients.
// Against a real system, picking and goods issue need stock of the template order's material in
// its plant. If the shipping point belongs to a decentralized EWM, the delivery is picked and
// posted there, not in S/4HANA: picking fails, and this test does not apply to such a plant.
import { test, expect } from '../../sap-plugin/odata';
import { createDelivery, pickDelivery, postGoodsIssue } from '../../blocks/o2c/delivery';
import { createSalesOrderByApi } from '../../blocks/o2c/sales-order';

test('delivers a sales order: delivery with reference, picking and goods issue', async ({
	sapApi,
	salesOrder,
	outboundDelivery,
	cleanup
}) => {
	const order = await createSalesOrderByApi({ sapApi, salesOrder, cleanup });

	const delivery = await createDelivery(
		{ sapApi, salesOrder, outboundDelivery, cleanup },
		{ salesOrder: order.salesOrder }
	);
	expect(delivery.material).toBe(order.material);
	expect(delivery.quantity).toBe(order.quantity);
	expect(delivery.pickingStatus).toBe('A');
	expect(delivery.goodsMovementStatus).toBe('A');
	expect(delivery.orderDeliveryStatus).toBe('C');

	const picked = await pickDelivery(
		{ sapApi, outboundDelivery },
		{ deliveryDocument: delivery.deliveryDocument }
	);
	expect(picked.pickingStatus).toBe('C');

	const issued = await postGoodsIssue(
		{ sapApi, outboundDelivery, cleanup },
		{ deliveryDocument: delivery.deliveryDocument }
	);
	expect(issued.goodsMovementStatus).toBe('C');
	expect(issued.goodsMovementDate).toBeDefined();
});
