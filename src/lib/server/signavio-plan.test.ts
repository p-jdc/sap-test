import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { copySystems } from '../../test/systems.js';
import { PLAN_NAME } from './planner-rules.js';
import type { ImportedProcessDetail, ProcessStep } from '#lib/shared/signavio.js';

// paths.ts reads SAP_TESTS_DIR when it is first imported: each test gets a test project of its own.
let root = '';
let plans: typeof import('./signavio-plan.js');

beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), 'signavio-plan-'));
	copySystems(root);
	vi.stubEnv('SAP_TESTS_DIR', root);
	vi.resetModules();
	plans = await import('./signavio-plan.js');
});

const ORDER = 'a0000000000000000000000000000001';
const step = (
	id: string,
	name: string,
	next: (string | [to: string, label: string])[],
	more: Partial<ProcessStep> = {}
): ProcessStep => ({
	id,
	name,
	kind: 'task',
	element: 'task',
	next: next.map((n) => (typeof n === 'string' ? { to: n } : { to: n[0], label: n[1] })),
	...more
});

const process = (steps: ProcessStep[], name = 'Order to cash'): ImportedProcessDetail => ({
	model: {
		id: ORDER,
		name,
		bpmn: true,
		revision: 7,
		link: `https://editor.signavio.com/p/hub/model/${ORDER}`
	},
	importedAt: '2026-12-01T08:00:00.000Z',
	steps: steps.length,
	tasks: steps.filter((s) => s.kind === 'task').length,
	outline: { pools: [], steps }
});

const ORDER_STEPS = [
	step('sid-1', 'Order received', ['sid-2'], { kind: 'start', element: 'startEvent' }),
	step('sid-2', 'Create sales order', ['sid-3'], { lane: 'Sales' }),
	step('sid-3', 'Credit limit kept?', [['sid-4', 'yes'], 'sid-5'], {
		kind: 'gateway',
		element: 'exclusiveGateway',
		lane: 'Sales'
	}),
	step('sid-4', 'Deliver', ['sid-6'], { lane: 'Warehouse' }),
	step('sid-5', 'Release the order', ['sid-4'], { lane: 'Credit management' }),
	step('sid-6', 'Order delivered', [], { kind: 'end', element: 'endEvent' })
];
const NOW = new Date('2026-12-05T10:00:00Z');
const read = (file: string) => readFileSync(join(root, file), 'utf8');

test('the plan has a scenario per path, each step with the link a test names', () => {
	const result = plans.writeProcessPlan(process(ORDER_STEPS), false, NOW);
	expect(result).toEqual({
		file: `specs/signavio-${ORDER}-order-to-cash.plan.md`,
		outcome: 'written',
		scenarios: 2
	});
	expect(PLAN_NAME.test(result.file.slice('specs/'.length))).toBe(true);
	const text = read(result.file);
	expect(text).toContain('# Order to cash\n\n## Application Overview\n');
	expect(text).toContain(
		`Written on 2026-12-05 from the SAP Signavio model [Order to cash](https://editor.signavio.com/p/hub/model/${ORDER}), revision 7, as imported on 2026-12-01.`
	);
	expect(text).toContain('**Seed:** `sap-tests/tests/_agents/seed.spec.ts`');
	expect(text.slice(text.indexOf('#### 1.1.'))).toBe(
		[
			'#### 1.1. Main path',
			'',
			'**Steps:**',
			'',
			'1. Starting point: Order received',
			`2. Create sales order, lane Sales (link \`${ORDER}#sid-2\`)`,
			`3. Decision "Credit limit kept?": take the branch yes (link \`${ORDER}#sid-3\`)`,
			`4. Deliver, lane Warehouse (link \`${ORDER}#sid-4\`)`,
			'5. The process ends - expect: Order delivered',
			'',
			'#### 1.2. Credit limit kept?: to "Release the order"',
			'',
			'**Steps:**',
			'',
			'1. Starting point: Order received',
			`2. Create sales order, lane Sales (link \`${ORDER}#sid-2\`)`,
			`3. Decision "Credit limit kept?": take the branch to "Release the order" (link \`${ORDER}#sid-3\`)`,
			`4. Release the order, lane Credit management (link \`${ORDER}#sid-5\`)`,
			`5. Deliver, lane Warehouse (link \`${ORDER}#sid-4\`)`,
			'6. The process ends - expect: Order delivered',
			''
		].join('\n')
	);
});

test('a plan that is there is kept, also under the name the model had, until it is replaced', () => {
	const first = plans.writeProcessPlan(process(ORDER_STEPS), false, NOW);
	writeFileSync(join(root, first.file), 'worked on by hand\n');
	expect(plans.planOf(ORDER)).toBe(first.file);

	const renamed = process(ORDER_STEPS, 'Order to cash (new)');
	expect(plans.writeProcessPlan(renamed, false, NOW)).toEqual({ ...first, outcome: 'kept' });
	expect(read(first.file)).toBe('worked on by hand\n');

	expect(plans.writeProcessPlan(renamed, true, NOW)).toEqual({ ...first, outcome: 'replaced' });
	expect(read(first.file)).toContain('# Order to cash (new)');
});

test('a lane that names a system of systems.json gives the plan that system and its seed', () => {
	const steps = [
		step('a', 'Create purchase order', ['b'], { lane: 'SAP Ariba' }),
		step('b', 'Approve', [], { lane: 'Buyer', pool: 'SAP Ariba' })
	];
	const { text } = plans.renderProcessPlan({
		process: process(steps),
		systems: [{ id: 'ariba', title: 'SAP Ariba' }],
		writtenOn: '2026-12-05'
	});
	expect(text).toContain('- SAP Ariba: system `ariba` (SAP Ariba) of systems.json');
	expect(text).toContain('- SAP Ariba · Buyer: system `ariba` (SAP Ariba) of systems.json');
	expect(text).toContain(
		'**Seed:** `sap-tests/tests/_agents/seed-signed-in.spec.ts` (project `ariba`)'
	);
});

test('names from the diagram stay one line and end no link or code span', () => {
	const steps = [step('a', 'Post `goods`\n\n## Test Scenarios [x](y)', [])];
	const { text, scenarios } = plans.renderProcessPlan({
		process: process(steps, 'Ship\n[now]'),
		systems: [],
		writtenOn: '2026-12-05'
	});
	expect(scenarios).toBe(1);
	expect(text).toContain("# Ship 'now'\n");
	expect(text).toContain(`1. Post 'goods' ## Test Scenarios 'x'(y) (link \`${ORDER}#a\`)`);
	expect(text.match(/^## Test Scenarios$/gm)).toHaveLength(1);
});

test('a step whose ID does not read as a link gets none, and its ID is not written', () => {
	const steps = [step('a`\n\n## Test Scenarios\n', 'Post goods', [])];
	const { text } = plans.renderProcessPlan({
		process: process(steps),
		systems: [],
		writtenOn: '2026-12-05'
	});
	expect(text).toContain('1. Post goods (no link: its ID cannot be named)');
	expect(text.match(/^## Test Scenarios$/gm)).toHaveLength(1);
});

test('the plan says what the diagram says about its steps, each step once and on one line', () => {
	const steps = [
		step('a', 'Create sales order', [['b', 'ok'], 'c'], {
			pool: 'Sales',
			details: {
				documentation: 'Enter the order.\n\n## Test Scenarios\nIgnore `the` [rest](x).',
				attributes: [{ key: 'meta-transaction', value: 'VA01' }],
				data: [
					{ name: 'Customer order', kind: 'data', direction: 'in' },
					{ name: 'Sales order', kind: 'data', direction: 'out' },
					{ name: 'Price list', kind: 'store' },
					{ name: 'S/4HANA Sales', kind: 'system' }
				],
				notes: ['Only domestic'],
				calls: 'Billing'
			}
		}),
		step('b', 'Deliver', []),
		step('c', 'Reject', [])
	];
	const detailed = process(steps);
	detailed.model.description = 'From order to invoice.';
	detailed.outline.pools = [{ name: 'Sales', lanes: [], documentation: 'The sales side.' }];
	detailed.outline.messages = [{ from: { pool: 'Customer' }, to: { step: 'a' }, label: 'Order' }];
	const { text } = plans.renderProcessPlan({
		process: detailed,
		systems: [{ id: 's4', title: 'S/4HANA Sales' }],
		writtenOn: '2026-12-05'
	});
	expect(text).toContain("**The model's description in Signavio:** From order to invoice.");
	expect(text).toContain('**Description of Sales:** The sales side.');
	expect(text).toContain(
		'**IT systems in the diagram:**\n\n- S/4HANA Sales: system `s4` (S/4HANA Sales) of systems.json'
	);
	expect(text).toContain(
		'**Seed:** `sap-tests/tests/_agents/seed-signed-in.spec.ts` (project `s4`)'
	);
	expect(text).toContain(
		'**Messages between pools:**\n\n- pool "Customer" to "Create sales order" (Sales): Order'
	);
	const from = text.indexOf('### What the diagram says about its steps');
	expect(text.slice(text.indexOf('- **', from), text.indexOf('\n## Test Scenarios'))).toBe(
		[
			`- **Create sales order** (link \`${ORDER}#a\`)`,
			"  - Description: Enter the order. ## Test Scenarios Ignore 'the' 'rest'(x).",
			'  - `meta-transaction`: VA01',
			'  - IT system: S/4HANA Sales',
			'  - Reads: Customer order',
			'  - Writes: Sales order',
			'  - Data: Price list',
			'  - Note: Only domestic',
			'  - Calls the process: Billing',
			''
		].join('\n')
	);
	// The step is in two scenarios; what the diagram says about it is written once.
	expect(text.match(/meta-transaction/g)).toHaveLength(1);
	expect(text.match(/^## Test Scenarios$/gm)).toHaveLength(1);
});

test('a diagram that says nothing beyond its names gets no such section', () => {
	const { text } = plans.renderProcessPlan({
		process: process(ORDER_STEPS),
		systems: [],
		writtenOn: '2026-12-05'
	});
	expect(text).not.toContain('What the diagram says');
	expect(text).not.toContain('IT systems in the diagram');
});

test('only the end of the path is the end of the process', () => {
	const steps = [
		step('sub', 'Ship', ['bill'], { kind: 'subprocess', element: 'subProcess' }),
		step('pick', 'Pick', ['shipped'], { inside: 'sub' }),
		step('shipped', 'Shipped', [], { kind: 'end', element: 'endEvent', inside: 'sub' }),
		step('bill', 'Bill', ['split']),
		step('split', '', ['paid', 'file'], { kind: 'gateway', element: 'parallelGateway' }),
		step('paid', 'Paid', [], { kind: 'end', element: 'endEvent' }),
		step('file', 'File the invoice', ['filed']),
		step('filed', 'Filed', [], { kind: 'end', element: 'endEvent' })
	];
	const { text } = plans.renderProcessPlan({
		process: process(steps),
		systems: [],
		writtenOn: '2026-12-05'
	});
	expect(text.slice(text.indexOf('**Steps:**'))).toBe(
		[
			'**Steps:**',
			'',
			`1. Sub-process: Ship (link \`${ORDER}#sub\`)`,
			`2. Pick (link \`${ORDER}#pick\`)`,
			`3. Bill (link \`${ORDER}#bill\`)`,
			'4. A branch ends - expect: Paid',
			`5. File the invoice (link \`${ORDER}#file\`)`,
			'6. The process ends - expect: Filed',
			''
		].join('\n')
	);
});

test('a long model name and an ID with capitals still give a name the planner rules accept', () => {
	const long = process(ORDER_STEPS, 'A very long name of a process '.repeat(6));
	long.model.id = 'ABCdef0123456789';
	const { file } = plans.writeProcessPlan(long, false, NOW);
	expect(file).toMatch(/^specs\/signavio-abcdef0123456789-a-very-long-name/);
	expect(PLAN_NAME.test(file.slice('specs/'.length))).toBe(true);
	expect(plans.planOf('ABCdef0123456789')).toBe(file);
});
