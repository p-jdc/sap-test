import { XMLParser } from 'fast-xml-parser';
import { requestLang } from './request-lang.js';
import { SignavioError } from './signavio-error.js';
import { texts as catalogue } from '#lib/shared/i18n/catalogue.js';
import type {
	MessageEnd,
	ProcessMessage,
	ProcessOutline,
	ProcessStep,
	ProcessStepKind,
	StepData,
	StepDetails
} from '#lib/shared/signavio.js';

/** The texts of the errors below, in the language of the person asking (request-lang.ts). */
const say = () => catalogue(requestLang()).server.signavio;

/**
 * Reads a BPMN 2.0 diagram, as Signavio exports it, into a list: the pools with their lanes, and
 * the steps (tasks, sub-processes, gateways, events) in the order of the flow, each with what the
 * diagram says about it: its description, Signavio's attributes, the data and IT systems drawn at
 * it and its notes. The drawing itself (positions, sizes, colours) is not read.
 */

/**
 * What each BPMN element is in the list. Elements not named here are no steps: data objects, IT
 * systems and notes are read as details of the steps they are connected to.
 */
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
	// References are decoded here, once (see `decoded`).
	processEntities: false,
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
		.map((v) => decoded(v).trim());
};

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * The references of XML decoded, each once: the parser leaves them as they are written
 * (`processEntities` is off), so that `&amp;#10;`, which spells out a reference, stays the text
 * `&#10;`, while `&#10;` is the line break Signavio writes into a label.
 */
const decoded = (value: string): string =>
	value.replaceAll(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#\d+);/gi, (ref, code: string) => {
		const named = NAMED[code.toLowerCase()];
		if (named !== undefined) return named;
		const point =
			code[1] === 'x' || code[1] === 'X'
				? Number.parseInt(code.slice(2), 16)
				: Number(code.slice(1));
		return point > 0 && point <= 0x10_ffff ? String.fromCodePoint(point) : ref;
	});

/** An attribute's value. */
const attribute = (node: XmlNode, name: string): string => {
	const value = node[`@${name}`];
	return typeof value === 'string' ? decoded(value) : '';
};

/** A label on one line. */
const label = (node: XmlNode): string => attribute(node, 'name').replaceAll(/\s+/g, ' ').trim();

/** The most text read of one description or note, and of one attribute's value. */
const TEXT_LENGTH = 4000;
const VALUE_LENGTH = 500;
/** The most attributes, data objects and notes read of one step. */
const LIST_LENGTH = 40;

const cut = (text: string, length: number) =>
	text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;

/** The formatting Signavio's editor writes into a description. Other text in angle brackets stays. */
const MARKUP = /<\/?(?:p|br|div|span|ul|ol|li|b|i|u|strong|em|a|font|h[1-6])\b[^>]{0,300}>/gi;
const ENTITIES: Record<string, string> = {
	'&nbsp;': ' ',
	'&amp;': '&',
	'&lt;': '<',
	'&gt;': '>',
	'&quot;': '"'
};

/** Text a person wrote, without the editor's formatting: paragraphs as lines. */
function plainText(raw: string, length = TEXT_LENGTH): string {
	let text = raw;
	if (MARKUP.test(text)) {
		text = text
			.replaceAll(/<br\b[^>]{0,300}>|<\/(?:p|div|li|h[1-6])>/gi, '\n')
			.replaceAll(MARKUP, '')
			.replaceAll(/&(?:nbsp|amp|lt|gt|quot);/g, (entity) => ENTITIES[entity] ?? entity);
	}
	MARKUP.lastIndex = 0;
	return cut(
		text
			.replaceAll(/[^\S\n]+/g, ' ')
			.replaceAll(/ ?\n[\n ]*/g, '\n')
			.trim(),
		length
	);
}

/** The description of an element: its `documentation`, several joined as paragraphs. */
const documentation = (node: XmlNode): string =>
	plainText(
		texts(node, 'documentation')
			.filter((t) => t !== '')
			.join('\n')
	);

/** The Signavio extensions of an element: `signavioMetaData`, `signavioType` and the like. */
const extensions = (node: XmlNode, name: string): XmlNode[] =>
	children(node, 'extensionElements').flatMap((e) => children(e, name));

/**
 * How the drawing looks, which says nothing about the process: the keys Signavio uses for it, as a
 * whole. An attribute of the workspace that only has such a word in its ID is kept.
 */
const LOOKS =
	/^(?:(?:bg|border|font|text|background)?-?colou?r|font(?:-?(?:size|family|style|weight))?|x|y|width|height|bounds)$/i;

/** A value as text: a list as its entries; nothing for what is empty. */
function metaValue(raw: string): string {
	const value = raw.trim();
	if (value === '' || value === '[]' || value === '{}' || value === 'null' || value === '""')
		return '';
	if (value.startsWith('[')) {
		try {
			const list: unknown = JSON.parse(value);
			if (Array.isArray(list) && list.every((v) => typeof v === 'string' || typeof v === 'number'))
				return plainText(list.join(', '), VALUE_LENGTH);
		} catch {
			// No list after all: the text as it is.
		}
	}
	return plainText(value, VALUE_LENGTH);
}

/** The attributes Signavio exports with an element, without those of the drawing. */
function metaData(node: XmlNode, element = 'signavioMetaData'): { key: string; value: string }[] {
	const found: { key: string; value: string }[] = [];
	for (const meta of extensions(node, element)) {
		const key = attribute(meta, 'metaKey').replaceAll(/\s+/g, ' ').trim().slice(0, 100);
		const value = metaValue(attribute(meta, 'metaValue'));
		if (key && value && !LOOKS.test(key) && found.length < LIST_LENGTH) found.push({ key, value });
	}
	return found;
}

/** What is drawn beside the steps of one process: data, IT systems, notes, and their connections. */
interface Beside {
	data: Map<string, Pick<StepData, 'name' | 'kind'>>;
	notes: Map<string, string>;
	/** The undirected connections (`association`), as pairs of IDs. */
	links: [string, string][];
}

const DATA_ELEMENTS: Record<string, StepData['kind']> = {
	dataObject: 'data',
	dataObjectReference: 'data',
	dataInput: 'data',
	dataOutput: 'data',
	dataStoreReference: 'store'
};

const SUBPROCESSES = Object.entries(KINDS)
	.filter(([, kind]) => kind === 'subprocess')
	.map(([element]) => element);

/** Collects what is drawn beside the steps of a process, also inside its sub-processes. */
function besideSteps(container: XmlNode, beside: Beside, names: Map<string, string>): Beside {
	for (const [element, kind] of Object.entries(DATA_ELEMENTS))
		for (const node of children(container, element)) {
			const id = attribute(node, 'id');
			// A reference without a label of its own is called what it refers to.
			const name =
				label(node) ||
				names.get(attribute(node, 'dataObjectRef') || attribute(node, 'dataStoreRef')) ||
				'';
			if (!id) continue;
			if (name) names.set(id, name);
			const system = extensions(node, 'signavioType').some((t) =>
				/it.?system/i.test(attribute(t, 'dataObjectType'))
			);
			if (name) beside.data.set(id, { name, kind: system ? 'system' : kind });
		}
	for (const note of children(container, 'textAnnotation')) {
		const text = plainText(texts(note, 'text').join('\n'), 1000);
		if (attribute(note, 'id') && text) beside.notes.set(attribute(note, 'id'), text);
	}
	for (const link of children(container, 'association')) {
		const from = attribute(link, 'sourceRef');
		const to = attribute(link, 'targetRef');
		if (from && to) beside.links.push([from, to]);
	}
	for (const element of SUBPROCESSES)
		for (const node of children(container, element)) besideSteps(node, beside, names);
	return beside;
}

/** What starts or ends an event, from its definition: `timer`, `message`, `error` … */
const triggerOf = (node: XmlNode): string =>
	Object.keys(node)
		.filter((key) => key.endsWith('EventDefinition'))
		.map((key) => key.slice(0, -'EventDefinition'.length).toLowerCase())
		.join(', ');

/** What the diagram says about one step beyond its label; undefined where it says nothing. */
function detailsOf(node: XmlNode, id: string, beside: Beside): StepDetails | undefined {
	const details: StepDetails = {};
	const text = documentation(node);
	if (text) details.documentation = text;

	const attributes = metaData(node);
	const trigger = triggerOf(node);
	if (trigger) attributes.unshift({ key: 'trigger', value: trigger });
	if (attributes.length > 0) details.attributes = attributes;

	const data = new Map<string, StepData>();
	const draw = (ref: string, direction?: StepData['direction']) => {
		const found = beside.data.get(ref);
		if (!found || data.size >= LIST_LENGTH) return;
		const key = `${found.kind}\n${found.name}\n${direction ?? ''}`;
		data.set(key, direction ? { ...found, direction } : { ...found });
	};
	for (const input of children(node, 'dataInputAssociation'))
		for (const ref of texts(input, 'sourceRef')) draw(ref, 'in');
	for (const output of children(node, 'dataOutputAssociation'))
		for (const ref of texts(output, 'targetRef')) draw(ref, 'out');
	const notes: string[] = [];
	for (const [from, to] of beside.links) {
		const other = from === id ? to : to === id ? from : undefined;
		if (other === undefined) continue;
		draw(other);
		const note = beside.notes.get(other);
		if (note && notes.length < LIST_LENGTH) notes.push(note);
	}
	if (data.size > 0) details.data = [...data.values()];
	if (notes.length > 0) details.notes = notes;

	const calls = attribute(node, 'calledElement').replaceAll(/\s+/g, ' ').trim();
	if (calls) details.calls = cut(calls, VALUE_LENGTH);
	return Object.keys(details).length > 0 ? details : undefined;
}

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
	if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new SignavioError(say().doctype);
	let root: unknown;
	try {
		root = parser.parse(xml);
	} catch (e) {
		const reason = e instanceof Error ? e.message : String(e);
		throw new SignavioError(say().notXml(reason));
	}
	const [definitions] = isNode(root) ? children(root, 'definitions') : [];
	if (!definitions) throw new SignavioError(say().noDefinitions);

	// The name of each pool by the process it shows, and by its own ID for the messages.
	const poolNames = new Map<string, string>();
	const participants = new Map<string, string>();
	const poolTexts = new Map<string, string>();
	for (const collaboration of children(definitions, 'collaboration'))
		for (const participant of children(collaboration, 'participant')) {
			const process = attribute(participant, 'processRef');
			if (process) poolNames.set(process, label(participant));
			if (process && documentation(participant)) poolTexts.set(process, documentation(participant));
			if (attribute(participant, 'id'))
				participants.set(attribute(participant, 'id'), label(participant));
		}
	// Data stores are declared beside the processes, and referred to from inside them.
	const dataNames = new Map<string, string>();
	for (const store of children(definitions, 'dataStore'))
		if (attribute(store, 'id') && label(store)) dataNames.set(attribute(store, 'id'), label(store));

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
		const beside = besideSteps(
			process,
			{ data: new Map(), notes: new Map(), links: [] },
			dataNames
		);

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
					const details = detailsOf(node, id, beside);
					if (details) step.details = details;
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
		if (steps.length > first || lanes.names.length > 0) {
			const text = documentation(process) || poolTexts.get(attribute(process, 'id'));
			pools.push({ name: pool, lanes: lanes.names, ...(text ? { documentation: text } : {}) });
		}
	}

	if (steps.length === 0) throw new SignavioError(say().noSteps);
	for (const [from, events] of attached) for (const id of events) follow(from, id);

	// A message goes from a step or a pool to a step or a pool of another pool.
	const stepIds = new Set(steps.map((s) => s.id));
	const end = (ref: string): MessageEnd | undefined => {
		if (stepIds.has(ref)) return { step: ref };
		const pool = participants.get(ref);
		return pool === undefined ? undefined : { pool };
	};
	const messages: ProcessMessage[] = [];
	for (const collaboration of children(definitions, 'collaboration'))
		for (const flow of children(collaboration, 'messageFlow')) {
			const from = end(attribute(flow, 'sourceRef'));
			const to = end(attribute(flow, 'targetRef'));
			if (!from || !to || messages.length >= 200) continue;
			messages.push(label(flow) ? { from, to, label: label(flow) } : { from, to });
		}

	const outline: ProcessOutline = { pools, steps: inFlowOrder(steps, edges) };
	if (messages.length > 0) outline.messages = messages;
	return outline;
}
