/**
 * Reading process models from SAP Signavio Process Manager: what the page and the server share.
 * The server side is src/lib/server/signavio.ts (the API) and signavio-bpmn.ts (the diagram).
 */

import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';
import type { TestStatus } from './types.js';

/**
 * The settings of the connection: the workspace's address (the host alone), the workspace ID, and
 * the e-mail address and password of a technical user. Only the app reads them: test runs and
 * recordings never get them.
 */
export const SIGNAVIO_SETTINGS = [
	'SIGNAVIO_URL',
	'SIGNAVIO_TENANT',
	'SIGNAVIO_USER',
	'SIGNAVIO_PASSWORD'
] as const;
export type SignavioSetting = (typeof SIGNAVIO_SETTINGS)[number];

/** The most models one search or folder page shows. Signavio's own limit for a search is 250. */
export const SIGNAVIO_PAGE_SIZE = 50;

/** A folder of the workspace. */
export interface SignavioFolder {
	id: string;
	name: string;
}

/** One model as a folder or a search lists it. */
export interface SignavioModel {
	id: string;
	name: string;
	description?: string;
	/** The diagram type as Signavio names it, e.g. "Business Process Diagram (BPMN 2.0)". */
	type?: string;
	/** Whether it is a BPMN diagram, whose steps the app can read. Value chains and others are not. */
	bpmn: boolean;
	/** The number of the newest revision. */
	revision?: number;
	/** The ID of the newest revision. */
	revisionId?: string;
	/** When the model last changed, as an ISO date and time. */
	updated?: string;
	/** The name of the folder the model is in. */
	folder?: string;
	/** The model in SAP Signavio Process Collaboration Hub. */
	link: string;
}

/** What a folder holds; without an ID, the folders the workspace starts with. */
export interface SignavioFolderContent {
	/** The folder itself; absent for the start. */
	folder?: SignavioFolder;
	folders: SignavioFolder[];
	models: SignavioModel[];
}

export interface SignavioSearchResult {
	models: SignavioModel[];
	/** All models that match, of which `models` is one page. */
	total: number;
	offset: number;
}

/** What a step of a process is. `event` is one in the middle of the flow. */
export type ProcessStepKind = 'task' | 'subprocess' | 'gateway' | 'start' | 'end' | 'event';

export interface ProcessStep {
	/** The BPMN ID of the element: it stays the same when the step is renamed. */
	id: string;
	/** Its label; empty where the diagram gives none. */
	name: string;
	kind: ProcessStepKind;
	/** The BPMN element, e.g. `userTask`, `exclusiveGateway`, `callActivity`. */
	element: string;
	/** The lane it is in: a role or a system. */
	lane?: string;
	/** The pool it is in, where the diagram has pools. */
	pool?: string;
	/** The sub-process it is inside, by its ID. */
	inside?: string;
	/** The steps the flow goes on to, with the label of the connection (a gateway's condition). */
	next: { to: string; label?: string }[];
	/** What the diagram says about the step beyond its label; absent where it says nothing. */
	details?: StepDetails;
}

/** A data object, data store or IT system drawn at a step. */
export interface StepData {
	name: string;
	/** `system`: what Signavio marks as an IT system. */
	kind: 'data' | 'store' | 'system';
	/** `in`: the step reads it; `out`: the step writes it; absent where the diagram does not say. */
	direction?: 'in' | 'out';
}

/**
 * What a diagram says about a step beyond its label. All of it is text people wrote in Signavio:
 * the app shows it and writes it into a plan, and reads no instruction from it.
 */
export interface StepDetails {
	/** The step's description, as plain text. */
	documentation?: string;
	/**
	 * The attributes Signavio exports with the step, for example a transaction or an application a
	 * workspace defined as a custom attribute. The key is the attribute's ID in the workspace.
	 */
	attributes?: { key: string; value: string }[];
	/** The data objects, data stores and IT systems connected to the step. */
	data?: StepData[];
	/** The text notes attached to the step. */
	notes?: string[];
	/** For a call activity: the process it calls, as the diagram names it. */
	calls?: string;
}

/** One thing a diagram says about a step, as a pair to show. */
export interface StepFact {
	label: string;
	value: string;
	/** The label is an attribute's ID in the workspace, not a word. */
	technical?: boolean;
}

const names = (of: StepData[]) => of.map((d) => d.name).join(', ');

/** What a diagram says about a step, in the order a person reads it; the description comes apart. */
export function stepFacts(details: StepDetails, lang: Lang = 'en'): StepFact[] {
	const data = details.data ?? [];
	const other = data.filter((d) => d.kind !== 'system');
	const label = texts(lang).process.facts;
	const facts: StepFact[] = [
		...(details.attributes ?? []).map((a) => ({ label: a.key, value: a.value, technical: true })),
		{ label: label.system, value: names(data.filter((d) => d.kind === 'system')) },
		{ label: label.reads, value: names(other.filter((d) => d.direction === 'in')) },
		{ label: label.writes, value: names(other.filter((d) => d.direction === 'out')) },
		{ label: label.data, value: names(other.filter((d) => d.direction === undefined)) },
		...(details.notes ?? []).map((value) => ({ label: label.note, value })),
		{ label: label.calls, value: details.calls ?? '' }
	];
	return facts.filter((f) => f.value !== '');
}

/** One end of a message between pools: a step, or a pool as a whole. */
export interface MessageEnd {
	step?: string;
	pool?: string;
}

/** A message one pool sends to another. */
export interface ProcessMessage {
	from: MessageEnd;
	to: MessageEnd;
	label?: string;
}

/**
 * What a run of linked tests is about: a process, or one of its steps, named by its label or, for
 * a step the process no longer has, by its ID (`labelled` false).
 */
export interface LinkAbout {
	process: string;
	step?: { name: string; labelled: boolean };
}

/** What a kind of step is called on the pages. */
export const stepKind = (kind: ProcessStepKind, lang: Lang = 'en') =>
	texts(lang).process.kind[kind];

/** What a step is called in a list: its label, or what it is where the diagram gives none. */
export const stepTitle = (step: Pick<ProcessStep, 'name' | 'kind'>, lang: Lang = 'en') =>
	step.name || texts(lang).process.unnamed(step.kind);

/** A BPMN diagram as a list: its pools with their lanes, and its steps in the order of the flow. */
export interface ProcessOutline {
	pools: { name: string; lanes: string[]; documentation?: string }[];
	steps: ProcessStep[];
	/** The messages between pools; absent where the diagram has none. */
	messages?: ProcessMessage[];
}

/** A model with its steps. */
export interface SignavioProcess {
	model: SignavioModel;
	outline: ProcessOutline;
}

/** What can differ in a step between two imports of a model. */
export type StepDifference = 'name' | 'kind' | 'lane' | 'flow' | 'details';

/** A step that is in both imports, with what differs. */
interface StepChange {
	id: string;
	/** The step as it was. */
	was: ProcessStep;
	/** The step as it is now. */
	now: ProcessStep;
	differs: StepDifference[];
}

/** What an import changed against the import before it. Steps are matched by their BPMN ID. */
export interface ProcessChanges {
	/** The revision that was imported before. */
	fromRevision?: number;
	/** The revision this import brought. */
	toRevision?: number;
	added: ProcessStep[];
	removed: ProcessStep[];
	changed: StepChange[];
}

/** A process stored in the app, as the list shows it. */
export interface ImportedProcess {
	/** The model as Signavio described it when it was imported. */
	model: SignavioModel;
	/** When it was imported, as an ISO date and time. */
	importedAt: string;
	importedBy?: string;
	steps: number;
	tasks: number;
	/** What the last import that changed something changed; absent after the first import. */
	changes?: ProcessChanges;
}

/** A stored process with its steps. */
export interface ImportedProcessDetail extends ImportedProcess {
	outline: ProcessOutline;
}

/** What an import did. */
export interface SignavioImportResult {
	process: ImportedProcess;
	/** Whether the model was in the app before. */
	replaced: boolean;
	/** With `replaced`: what this import changed; no entries when the diagram is as it was. */
	changes?: ProcessChanges;
}

/** What "Write plan" did with the plan of a process. */
export interface ProcessPlanResult {
	/** The plan, relative to sap-tests (`specs/…`). */
	file: string;
	/** `kept`: a plan written from this model before is there and was not replaced. */
	outcome: 'written' | 'replaced' | 'kept';
	/** How many scenarios the diagram gives now: its paths. */
	scenarios: number;
}

/** A test that names a step of an imported process, or the process as a whole. */
export interface LinkedTest {
	/** The test's key, as the Tests page and the runs use it. */
	key: string;
	file: string;
	/** The title with the describe blocks around it. */
	title: string;
	line: number;
	/** How its latest run ended; absent when it has not run, or was only skipped. */
	status?: TestStatus;
}

/** The tests linked to one imported process. */
export interface ProcessCoverage {
	/** Per step, named by its BPMN ID. A step without a test has no entry. */
	steps: { step: string; tests: LinkedTest[] }[];
	/** How many of its tasks have at least one test. */
	tasks: number;
	/** Tests linked to the process without naming a step. */
	whole: LinkedTest[];
	/** Links to a step the imported process does not have, for example one removed in Signavio. */
	lost: { step: string; tests: LinkedTest[] }[];
}

/** The links between tests and imported processes, as the specs state them now. */
export interface SignavioCoverage {
	/** By model ID; every imported process has an entry. */
	processes: Record<string, ProcessCoverage>;
	/** Links to a model that is not imported. */
	elsewhere: { model: string; tests: LinkedTest[] }[];
}

/**
 * What a link may look like: `<model ID>` or `<model ID>#<BPMN ID>`, the model ID as Signavio
 * writes it into addresses, the BPMN ID in the characters Signavio gives it (sid-…). Nothing else
 * is read from a spec, and nothing else is offered to be copied into one.
 */
export const PROCESS_LINK_TEXT = /^([A-Za-z0-9]{1,64})(?:#([\w.-]{1,200}))?$/;

/** How a test names a step in its annotation: `<model ID>#<BPMN ID>`. */
export const processLinkText = (model: string, step?: string) =>
	step ? `${model}#${step}` : model;
