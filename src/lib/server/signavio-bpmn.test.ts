import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { processOutline } from './signavio-bpmn.js';

const ORDER_TO_CASH = readFileSync(
	new URL('../../test/signavio/order-to-cash.bpmn', import.meta.url),
	'utf8'
);

const wrap = (body: string) =>
	`<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">${body}</bpmn:definitions>`;

describe('processOutline', () => {
	const outline = processOutline(ORDER_TO_CASH);

	test('names the pool and its lanes, with labels on one line', () => {
		expect(outline.pools).toMatchObject([
			{ name: 'Order to cash', lanes: ['Sales & Service (S/4HANA)', 'Warehouse (EWM)'] }
		]);
	});

	test('lists the steps along the flow, a branch to its end before the next', () => {
		expect(outline.steps.map((s) => s.id)).toEqual([
			'sid-start',
			'sid-order',
			'sid-credit',
			'sid-release',
			'sid-ship',
			'sid-ship-start',
			'sid-pick',
			'sid-goods-issue',
			'sid-ship-end',
			'sid-bill',
			'sid-end',
			'sid-timeout',
			'sid-escalate',
			'sid-blocked'
		]);
	});

	test('says what each step is, where it is and where the flow goes on', () => {
		const step = (id: string) => outline.steps.find((s) => s.id === id);
		expect(step('sid-credit')).toEqual({
			id: 'sid-credit',
			name: 'Credit limit exceeded?',
			kind: 'gateway',
			element: 'exclusiveGateway',
			lane: 'Sales & Service (S/4HANA)',
			pool: 'Order to cash',
			next: [
				{ to: 'sid-ship', label: 'No' },
				{ to: 'sid-release', label: 'Yes' }
			]
		});
		expect(step('sid-order')).toMatchObject({ kind: 'task', element: 'userTask' });
		expect(step('sid-ship')).toMatchObject({ kind: 'subprocess', lane: 'Warehouse (EWM)' });
		// A step inside a sub-process is in the lane of the sub-process.
		expect(step('sid-pick')).toMatchObject({
			inside: 'sid-ship',
			lane: 'Warehouse (EWM)',
			next: [{ to: 'sid-goods-issue' }]
		});
		expect(step('sid-timeout')).toMatchObject({ kind: 'event', element: 'boundaryEvent' });
		expect(step('sid-start')?.kind).toBe('start');
		expect(step('sid-blocked')?.kind).toBe('end');
		// Data objects and the other pool, which has no process, are not steps.
		expect(outline.steps.some((s) => s.name === 'Sales order')).toBe(false);
	});

	test('reads what the diagram says about a step: description, attributes, data, systems, notes', () => {
		expect(outline.steps.find((s) => s.id === 'sid-order')?.details).toEqual({
			// The editor's formatting is gone, its paragraphs are lines; other angle brackets stay.
			documentation: 'Enter the order with VA01.\nQuantity < 100 needs no approval.',
			// Without the drawing's colour and the attributes that hold nothing; a list as its entries.
			attributes: [
				{ key: 'meta-transaction', value: 'VA01' },
				{ key: 'meta-apps', value: 'F1873, F3893' }
			],
			data: [
				{ name: 'Customer order', kind: 'data', direction: 'in' },
				// A reference without a label is called what it refers to.
				{ name: 'Sales order', kind: 'data', direction: 'out' },
				{ name: 'S/4HANA Sales', kind: 'system' }
			],
			notes: ['Only for domestic customers']
		});
		expect(outline.steps.find((s) => s.id === 'sid-timeout')?.details).toEqual({
			attributes: [{ key: 'trigger', value: 'timer' }]
		});
		expect(outline.steps.find((s) => s.id === 'sid-pick')?.details).toBeUndefined();
	});

	test('reads the description of a pool and the messages between pools', () => {
		expect(outline.pools[0]?.documentation).toBe("From the customer's order to the invoice.");
		expect(outline.messages).toEqual([
			{ from: { pool: 'Customer' }, to: { step: 'sid-start' }, label: 'Order' },
			{ from: { step: 'sid-bill' }, to: { pool: 'Customer' } }
		]);
	});

	test('a call activity names the process it calls; a description is cut at its limit', () => {
		const read = processOutline(
			wrap(`<bpmn:process id="p">
				<bpmn:callActivity id="a" name="Bill" calledElement="Billing">
					<bpmn:documentation>${'x'.repeat(5000)}</bpmn:documentation>
				</bpmn:callActivity>
			</bpmn:process>`)
		);
		expect(read.steps[0]?.details?.calls).toBe('Billing');
		expect(read.steps[0]?.details?.documentation).toHaveLength(4000);
		expect(read.messages).toBeUndefined();
	});

	test('keeps an attribute with a colour in its ID, a message to a pool without a name, and text that spells out a reference', () => {
		const read = processOutline(
			`<definitions xmlns:signavio="http://www.signavio.com">
				<collaboration>
					<participant id="p1" name="Sales" processRef="p"/>
					<participant id="p2" name=""/>
					<messageFlow sourceRef="a" targetRef="p2"/>
				</collaboration>
				<process id="p">
					<task id="a" name="Paint &amp; ship&#10;now">
						<documentation>Write &amp;#60;p&amp;#62; and &amp;#10; as they are, R&amp;D &#38; more.</documentation>
						<extensionElements>
							<signavio:signavioMetaData metaKey="bgcolor" metaValue="#fff"/>
							<signavio:signavioMetaData metaKey="meta-colorcode" metaValue="RAL 9010"/>
						</extensionElements>
					</task>
				</process>
			</definitions>`
		);
		expect(read.steps[0]).toMatchObject({
			name: 'Paint & ship now',
			details: {
				documentation: 'Write &#60;p&#62; and &#10; as they are, R&D & more.',
				attributes: [{ key: 'meta-colorcode', value: 'RAL 9010' }]
			}
		});
		expect(read.messages).toEqual([{ from: { step: 'a' }, to: { pool: '' } }]);
	});

	test('reads a diagram with a prefix, without pools or lanes, and one that runs in a circle', () => {
		const circle = processOutline(
			wrap(`<bpmn:process id="p">
				<bpmn:task id="b" name="Check"/>
				<bpmn:task id="a" name="Enter"/>
				<bpmn:task id="c" name="Correct"/>
				<bpmn:sequenceFlow id="f1" sourceRef="a" targetRef="b"/>
				<bpmn:sequenceFlow id="f2" sourceRef="b" targetRef="c"/>
				<bpmn:sequenceFlow id="f3" sourceRef="c" targetRef="a"/>
			</bpmn:process>`)
		);
		expect(circle.pools).toEqual([{ name: '', lanes: [] }]);
		expect(circle.steps.map((s) => s.name)).toEqual(['Check', 'Correct', 'Enter']);
		expect(circle.steps[0]).toEqual({
			id: 'b',
			name: 'Check',
			kind: 'task',
			element: 'task',
			next: [{ to: 'c' }]
		});
	});

	test('says why a diagram cannot be read', () => {
		expect(() => processOutline('<html><body>Sign in</body></html>')).toThrow(
			'The diagram is not BPMN 2.0 XML: no definitions.'
		);
		expect(() => processOutline(wrap('<bpmn:process id="p"/>'))).toThrow(
			'The diagram has no steps: no task, gateway or event was found in it.'
		);
		expect(() =>
			processOutline(`<!DOCTYPE d [<!ENTITY a "aaaa">]>${wrap('<bpmn:process id="p"/>')}`)
		).toThrow(/declares a document type/);
	});
});
