/**
 * Reading process models from SAP Signavio Process Manager: what the page and the server share.
 * The server side is src/lib/server/signavio.ts (the API) and signavio-bpmn.ts (the diagram).
 */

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
}

/** A BPMN diagram as a list: its pools with their lanes, and its steps in the order of the flow. */
export interface ProcessOutline {
	pools: { name: string; lanes: string[] }[];
	steps: ProcessStep[];
}

/** A model with its steps. */
export interface SignavioProcess {
	model: SignavioModel;
	outline: ProcessOutline;
}
