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
		expect(outline.pools).toEqual([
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
