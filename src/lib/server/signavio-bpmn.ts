import { XMLParser } from 'fast-xml-parser';
import { SignavioError } from './signavio-error.js';
import type { ProcessOutline, ProcessStep, ProcessStepKind } from '#lib/shared/signavio.js';

/**
 * Reads a BPMN 2.0 diagram, as Signavio exports it, into a list: the pools with their lanes, and
 * the steps (tasks, sub-processes, gateways, events) in the order of the flow. The drawing itself
 * (positions, sizes) is not read.
 */

/** What each BPMN element is in the list. Elements not named here (data objects, notes) are left out. */
const KINDS: Record<string, ProcessStepKind> = {
	task: 'task',
	userTask: 'task',
	serviceTask: 'task',
	sendTask: 'task',
	receiveTask: 'task',
	manualTask: 'task',
	scriptTask: 'task',
	businessRuleTask: 'task',
	subProcess: 'subprocess',
	adHocSubProcess: 'subprocess',
	transaction: 'subprocess',
	callActivity: 'subprocess',
	exclusiveGateway: 'gateway',
	parallelGateway: 'gateway',
	inclusiveGateway: 'gateway',
	eventBasedGateway: 'gateway',
	complexGateway: 'gateway',
	startEvent: 'start',
	endEvent: 'end',
	intermediateCatchEvent: 'event',
	intermediateThrowEvent: 'event',
	boundaryEvent: 'event'
};

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@',
	removeNSPrefix: true,
	// Every element as a list, so one lane and several lanes read the same way.
	isArray: (_name, _path, _leaf, isAttribute) => !isAttribute,
	parseTagValue: false,
	parseAttributeValue: false,
	ignoreDeclaration: true,
	ignorePiTags: true
});

/** An element of the parser's output: its attributes (`@name`), children and `#text`. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- the XML parser's own output shape, read through the checks below
type XmlNode = Record<string, unknown>;

const isNode = (value: unknown): value is XmlNode =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const children = (node: XmlNode, name: string): XmlNode[] => {
	const value = node[name];
	return Array.isArray(value) ? value.filter((v) => isNode(v)) : [];
};

/** The text of each child of this name: `<flowNodeRef>id</flowNodeRef>`. */
const texts = (node: XmlNode, name: string): string[] => {
	const value = node[name];
	if (!Array.isArray(value)) return [];
	return value
		.map((v: unknown) => (isNode(v) ? v['#text'] : v))
		.filter((v) => typeof v === 'string')
		.map((v) => v.trim());
};

/** An attribute, with numeric references decoded (Signavio writes a line break in a label as `&#10;`). */
const attribute = (node: XmlNode, name: string): string => {
	const value = node[`@${name}`];
	if (typeof value !== 'string') return '';
	return value.replaceAll(/&#(x[0-9a-f]+|\d+);/gi, (ref, code: string) => {
		const point =
			code.startsWith('x') || code.startsWith('X')
				? Number.parseInt(code.slice(1), 16)
				: Number(code);
		return point > 0 && point <= 0x10_ffff ? String.fromCodePoint(point) : ref;
	});
};

/** A label on one line. */
const label = (node: XmlNode): string => attribute(node, 'name').replaceAll(/\s+/g, ' ').trim();

/** Each lane's name by the ID of every step in it; a lane inside a lane wins over the outer one. */
function lanesOf(process: XmlNode): { names: string[]; byStep: Map<string, string> } {
	const names: string[] = [];
	const byStep = new Map<string, string>();
	const read = (owner: XmlNode, set: 'laneSet' | 'childLaneSet') => {
		for (const laneSet of children(owner, set))
			for (const lane of children(laneSet, 'lane')) {
				const name = label(lane);
				if (name) {
					names.push(name);
					for (const id of texts(lane, 'flowNodeRef')) byStep.set(id, name);
				}
				read(lane, 'childLaneSet');
			}
	};
	read(process, 'laneSet');
	return { names, byStep };
}

/**
 * Sorts the steps along the flow: a step comes after the steps that lead to it, and a branch is
 * followed to its end before the next one starts. Where the flow runs in a circle, the circle is
 * entered at the step reached first.
 */
function inFlowOrder(steps: ProcessStep[], edges: Map<string, string[]>): ProcessStep[] {
	const byId = new Map(steps.map((s) => [s.id, s]));
	const waitingFor = new Map(steps.map((s) => [s.id, 0]));
	for (const targets of edges.values())
		for (const to of targets)
			if (waitingFor.has(to)) waitingFor.set(to, (waitingFor.get(to) ?? 0) + 1);

	const ordered: ProcessStep[] = [];
	const done = new Set<string>();
	const reached = new Set<string>();
	// Start events first, then whatever else nothing leads to.
	const ready = steps
		.filter((s) => waitingFor.get(s.id) === 0)
		.toSorted((a, b) => Number(b.kind === 'start') - Number(a.kind === 'start'))
		.map((s) => s.id);

	while (ordered.length < steps.length) {
		const id =
			ready.shift() ??
			steps.find((s) => !done.has(s.id) && reached.has(s.id))?.id ??
			steps.find((s) => !done.has(s.id))?.id;
		const step = id === undefined ? undefined : byId.get(id);
		if (!step) break;
		if (done.has(step.id)) continue;
		done.add(step.id);
		ordered.push(step);
		const next: string[] = [];
		for (const to of edges.get(step.id) ?? []) {
			if (!byId.has(to) || done.has(to)) continue;
			reached.add(to);
			const left = (waitingFor.get(to) ?? 1) - 1;
			waitingFor.set(to, left);
			if (left === 0) next.push(to);
		}
		ready.unshift(...next);
	}
	return ordered;
}

const add = (to: Map<string, string[]>, from: string, id: string) =>
	to.set(from, [...(to.get(from) ?? []), id]);

/** The steps of a BPMN 2.0 diagram, or an error that says why it cannot be read. */
export function processOutline(xml: string): ProcessOutline {
	// A diagram from Signavio declares no entities; one that does is not read.
	if (/<!DOCTYPE|<!ENTITY/i.test(xml))
		throw new SignavioError('The diagram declares a document type, which the app does not read.');
	let root: unknown;
	try {
		root = parser.parse(xml);
	} catch (e) {
		const reason = e instanceof Error ? e.message : String(e);
		throw new SignavioError(`The diagram is not well-formed XML: ${reason}`);
	}
	const [definitions] = isNode(root) ? children(root, 'definitions') : [];
	if (!definitions) throw new SignavioError('The diagram is not BPMN 2.0 XML: no definitions.');

	// The name of each pool by the process it shows.
	const poolNames = new Map<string, string>();
	for (const collaboration of children(definitions, 'collaboration'))
		for (const participant of children(collaboration, 'participant')) {
			const process = attribute(participant, 'processRef');
			if (process) poolNames.set(process, label(participant));
		}

	const pools: ProcessOutline['pools'] = [];
	const steps: ProcessStep[] = [];
	// What comes after each step: the steps inside it and its connections, then, after those, the
	// events attached to it (a timer on a task), so that the way round comes after the main way.
	const edges = new Map<string, string[]>();
	const attached = new Map<string, string[]>();
	const follow = (from: string, to: string) => add(edges, from, to);

	for (const process of children(definitions, 'process')) {
		const pool = poolNames.get(attribute(process, 'id')) ?? label(process);
		const lanes = lanesOf(process);
		const first = steps.length;

		const collect = (container: XmlNode, inside?: string, laneAround?: string) => {
			for (const [element, kind] of Object.entries(KINDS))
				for (const node of children(container, element)) {
					const id = attribute(node, 'id');
					if (!id) continue;
					const lane = lanes.byStep.get(id) ?? laneAround;
					const step: ProcessStep = { id, name: label(node), kind, element, next: [] };
					if (lane) step.lane = lane;
					if (pool) step.pool = pool;
					if (inside) step.inside = inside;
					steps.push(step);
					// A step inside a sub-process comes after the sub-process itself.
					if (inside) follow(inside, id);
					const attachedTo = attribute(node, 'attachedToRef');
					if (attachedTo) add(attached, attachedTo, id);
					if (kind === 'subprocess') collect(node, id, lane);
				}
			for (const flow of children(container, 'sequenceFlow')) {
				const from = attribute(flow, 'sourceRef');
				const to = attribute(flow, 'targetRef');
				const source = steps.find((s) => s.id === from);
				if (!source || !to) continue;
				const name = label(flow);
				source.next.push(name ? { to, label: name } : { to });
				follow(from, to);
			}
		};
		collect(process);
		if (steps.length > first || lanes.names.length > 0)
			pools.push({ name: pool, lanes: lanes.names });
	}

	if (steps.length === 0)
		throw new SignavioError('The diagram has no steps: no task, gateway or event was found in it.');
	for (const [from, events] of attached) for (const id of events) follow(from, id);
	return { pools, steps: inFlowOrder(steps, edges) };
}
