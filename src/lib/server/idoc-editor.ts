// The IDoc editor's files: the IDoc types in sap-tests/idoc/types (XML schemas from WE60, imported on the Mock
// IDoc page) and the samples in sap-tests/idoc/samples that it writes. Both are checked in, like tests; the samples
// are what tests and the Mock IDoc page send. Reading and writing IDoc-XML is the receiver's own code
// (sap-tests/idoc), so a sample the editor saves reads the same everywhere.
import { gunzipSync } from 'node:zlib';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { resolve } from 'node:path';
import {
	hasControlChars,
	IdocError,
	idocTypeName,
	type Idoc
} from '../../../sap-tests/idoc/idoc.mts';
import {
	checkIdoc,
	MAX_SCHEMA,
	parseIdocXsd,
	type IdocProblem,
	type IdocType,
	type SegmentDef
} from '../../../sap-tests/idoc/types.mts';
import { parseIdocXml, toIdocXml } from '../../../sap-tests/idoc/xml.mts';
import { SAMPLE_NAME } from './idoc.js';
import { TESTS_ROOT } from './paths.js';
import type { IdocTypeInfo } from '#lib/shared/idoc.js';

const TYPES_DIR = resolve(TESTS_ROOT, 'idoc/types');
const SAMPLES_DIR = resolve(TESTS_ROOT, 'idoc/samples');
/** A basic type or extension, with an optional namespace: ORDERS05, ZPWMOCK01, /PWM/ZORD01. */
export const TYPE_NAME = /^(?:\/[A-Z0-9_]{1,10}\/)?[A-Z0-9_]{1,30}$/;
const MAX_DESCRIPTION = 300;
/** Imported types kept: each can be 10 MB, and listing them reads every one. */
export const MAX_TYPES = 200;

/** A refusal for the person at the page: what they sent can't be imported or saved, and why. */
export class IdocEditorError extends Error {}

/** The file of a type: SAP's `_-` for the `/` of a namespace, as in IDoc-XML. */
export const typeFile = (name: string) => resolve(TYPES_DIR, `${name.replaceAll('/', '_-')}.xsd`);

function countSegments(defs: SegmentDef[]): number {
	return defs.reduce((sum, def) => sum + 1 + countSegments(def.children), 0);
}

const typeFiles = () =>
	existsSync(TYPES_DIR) ? readdirSync(TYPES_DIR).filter((file) => file.endsWith('.xsd')) : [];

/** What listing a type file found, kept until the file changes: a schema can be 10 MB, and the page lists the
 * types every time it opens. */
const listed = new Map<string, { stamp: string; info: IdocTypeInfo }>();

function typeInfo(file: string): IdocTypeInfo {
	const path = resolve(TYPES_DIR, file);
	let stamp: string;
	try {
		const { mtimeMs, size } = statSync(path);
		stamp = `${mtimeMs}:${size}`;
	} catch (error) {
		// Gone since the folder was read, or a link to nothing: listed with why, and looked at again next time.
		listed.delete(file);
		return { file, error: error instanceof Error ? error.message : String(error) };
	}
	const known = listed.get(file);
	if (known?.stamp === stamp) return known.info;
	let info: IdocTypeInfo;
	try {
		const type = parseIdocXsd(readFileSync(path, 'utf8'));
		info = { file, name: type.name, segments: countSegments(type.segments) };
		if (type.description) info.description = type.description;
	} catch (error) {
		info = { file, error: error instanceof Error ? error.message : String(error) };
	}
	listed.set(file, { stamp, info });
	return info;
}

/** The imported types, by name; a file that isn't a readable schema is listed with why. */
export function listIdocTypes(): IdocTypeInfo[] {
	const files = typeFiles();
	for (const file of listed.keys()) if (!files.includes(file)) listed.delete(file);
	return files
		.map((file) => typeInfo(file))
		.toSorted((a, b) => (a.name ?? a.file).localeCompare(b.name ?? b.file));
}

export function readIdocType(name: string): IdocType {
	if (!TYPE_NAME.test(name)) throw new IdocEditorError(`"${name}" is not an IDoc type name`);
	const file = typeFile(name);
	if (!existsSync(file))
		throw new IdocEditorError(
			`The IDoc type ${name} is not imported: import its schema from WE60 first.`
		);
	return parseIdocXsd(readFileSync(file, 'utf8'));
}

/** Writes through a temporary file, so a reader never sees half of it. */
function writeAtomically(file: string, text: string): void {
	const temp = `${file}.${process.pid}.tmp`;
	writeFileSync(temp, text);
	renameSync(temp, file);
}

/**
 * Imports the schema of an IDoc type, gzip-compressed and base64-encoded: the page compresses it, since a
 * schema can be larger than a request may be. It is saved as it came, under the name of its type; one of the
 * same name is replaced.
 */
export function importIdocSchema(gzipBase64: string): { name: string; replaced: boolean } {
	let text: string;
	try {
		// The limit stops a small upload that unpacks to gigabytes.
		text = gunzipSync(Buffer.from(gzipBase64, 'base64'), { maxOutputLength: MAX_SCHEMA }).toString(
			'utf8'
		);
	} catch {
		throw new IdocEditorError('The file could not be read (larger than 10 MB, or damaged).');
	}
	let type: IdocType;
	try {
		type = parseIdocXsd(text);
	} catch (error) {
		if (error instanceof IdocError)
			throw new IdocEditorError(`Not the schema of an IDoc type: ${error.message}`);
		throw error;
	}
	if (!TYPE_NAME.test(type.name))
		throw new IdocEditorError(`"${type.name}" is not an IDoc type name`);
	mkdirSync(TYPES_DIR, { recursive: true });
	const file = typeFile(type.name);
	const replaced = existsSync(file);
	if (!replaced && typeFiles().length >= MAX_TYPES)
		throw new IdocEditorError(
			`There are ${MAX_TYPES} IDoc types already, the most the app keeps: remove one from sap-tests/idoc/types first.`
		);
	writeAtomically(file, text);
	return { name: type.name, replaced };
}

/** The file of a sample; refused for a name that is none. */
export function sampleFile(name: string): string {
	if (!SAMPLE_NAME.test(name))
		throw new IdocEditorError(
			`"${name}" is not a sample name: lower-case letters, digits and dashes, ending in .xml`
		);
	return resolve(SAMPLES_DIR, name);
}

const leadingComment = (xml: string) =>
	/^\s*(?:<\?xml[^>]*\?>\s*)?<!--([^]*?)-->/.exec(xml)?.[1]?.replaceAll(/\s+/g, ' ').trim();

/** A sample to edit: its one IDoc, its description, whether it is in a SOAP envelope, and where it doesn't fit
 * its type. */
export function readSample(name: string): {
	name: string;
	description: string;
	type: string;
	soap: boolean;
	idoc: Idoc;
	problems: IdocProblem[];
} {
	const file = sampleFile(name);
	if (!existsSync(file)) throw new IdocEditorError(`There is no sample "${name}".`);
	const xml = readFileSync(file, 'utf8');
	const { idocs, soap } = parseIdocXml(xml);
	const [idoc] = idocs;
	if (!idoc || idocs.length !== 1)
		throw new IdocEditorError(
			`${name} holds ${idocs.length} IDocs; the editor edits samples of one IDoc.`
		);
	const type = idocTypeName(idoc);
	return {
		name,
		description: leadingComment(xml) ?? '',
		type,
		soap,
		idoc,
		problems: checkIdoc(readIdocType(type), idoc)
	};
}

/**
 * Saves one IDoc as a sample, if it fits its imported type: in a SOAP envelope with `soap`, as the sample it was
 * opened from may have been. Answers with the problems instead when it doesn't fit, and refuses to replace a
 * sample unless `overwrite` says so.
 */
export function saveSample(input: {
	name: string;
	description: string;
	idoc: Idoc;
	soap: boolean;
	overwrite: boolean;
}): { saved: true; replaced: boolean } | { saved: false; problems: IdocProblem[] } {
	const file = sampleFile(input.name);
	const description = input.description.replaceAll(/\s+/g, ' ').trim();
	if (!description)
		throw new IdocEditorError('Describe the sample in a sentence: the pickers show it.');
	if (description.length > MAX_DESCRIPTION)
		throw new IdocEditorError(`The description is longer than ${MAX_DESCRIPTION} characters.`);
	if (description.includes('--')) throw new IdocEditorError('The description may not hold "--".');
	// The control record says what the IDoc is and between whom it travels, on one line each: SAP's fields hold no
	// line breaks, and logs and lists show these values.
	for (const [name, value] of Object.entries(input.idoc.control))
		if (hasControlChars(value) || hasControlChars(name))
			throw new IdocEditorError(
				`The control field ${name.replaceAll(/[^A-Za-z0-9_]/g, '?')} holds a line break or control character.`
			);
	const problems = checkIdoc(readIdocType(idocTypeName(input.idoc)), input.idoc);
	if (problems.length > 0) return { saved: false, problems };
	const replaced = existsSync(file);
	if (replaced && !input.overwrite)
		throw new IdocEditorError(
			`There is a sample "${input.name}" already: replace it, or choose another name.`
		);
	// The description goes right after the XML declaration, where listSamples reads it.
	// A function, so that `$` in the description stays as typed instead of being read as a replacement pattern.
	const xml = toIdocXml(input.idoc, { pretty: true, soap: input.soap }).replace(
		/^<\?xml[^>]*\?>\n/,
		(declaration) => `${declaration}<!-- ${description} -->\n`
	);
	mkdirSync(SAMPLES_DIR, { recursive: true });
	writeAtomically(file, xml);
	return { saved: true, replaced };
}

export function deleteSample(name: string): void {
	const file = sampleFile(name);
	if (!existsSync(file)) throw new IdocEditorError(`There is no sample "${name}".`);
	rmSync(file);
}
