import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { IdocError } from '../../../sap-tests/idoc/idoc.mts';
import { recordActivity } from '#lib/server/auth/access.js';
import { SAMPLE_NAME } from '#lib/server/idoc.js';
import {
	deleteSample,
	IdocEditorError,
	importIdocSchema,
	listIdocTypes,
	readIdocType,
	readSample,
	sampleFile,
	saveSample,
	TYPE_NAME,
	typeFile
} from '#lib/server/idoc-editor.js';
import { commitSaved } from '#lib/server/tests-commit.js';
import { EditedIdocSchema, MAX_PACKED_SCHEMA } from '#lib/shared/idoc.js';
import { getIdocSamples } from './idoc.remote.js';

/** A refusal (no such type or sample, not a schema, a name taken) reaches the page as its message. */
function act<T>(action: () => T): T {
	try {
		return action();
	} catch (e) {
		if (e instanceof IdocEditorError || e instanceof IdocError) error(409, e.message);
		throw e;
	}
}

const sampleName = z
	.string()
	.regex(SAMPLE_NAME, 'lower-case letters, digits and dashes, ending in .xml');

export const getIdocTypes = query(() => listIdocTypes());

export const getIdocType = query(z.string().regex(TYPE_NAME), (name) =>
	act(() => readIdocType(name))
);

/** The schema, gzip-compressed and base64-encoded by the page (MAX_PACKED_SCHEMA). */
export const importIdocType = command(
	z.string().min(1).max(MAX_PACKED_SCHEMA),
	async (gzipBase64) => {
		// A type says what a sample may hold, for everyone, and replaces one of its name: noted in the activity log.
		const imported = act(() => importIdocSchema(gzipBase64));
		await recordActivity(
			imported.replaced ? 'Replaced an IDoc type' : 'Imported an IDoc type',
			imported.name
		);
		await commitSaved(
			[typeFile(imported.name)],
			`${imported.replaced ? 'Replace' : 'Import'} IDoc type ${imported.name}`
		);
		// A replaced type must not be read from the page's cache.
		await Promise.all([getIdocTypes().refresh(), getIdocType(imported.name).refresh()]);
		return imported;
	}
);

export const getIdocSampleToEdit = query(sampleName, (name) => act(() => readSample(name)));

export const saveIdocSample = command(
	z.object({
		name: sampleName,
		description: z.string().max(1000),
		idoc: EditedIdocSchema,
		soap: z.boolean(),
		overwrite: z.boolean()
	}),
	async (input) => {
		const saved = act(() => saveSample(input));
		if (saved.saved) {
			await recordActivity('Saved an IDoc sample', input.name);
			await commitSaved([sampleFile(input.name)], `Save IDoc sample ${input.name}`);
			// Opened again, the sample must come as saved, not from the page's cache.
			await Promise.all([getIdocSamples().refresh(), getIdocSampleToEdit(input.name).refresh()]);
		}
		return saved;
	}
);

export const deleteIdocSample = command(sampleName, async (name) => {
	act(() => {
		deleteSample(name);
	});
	await recordActivity('Deleted an IDoc sample', name);
	await commitSaved([sampleFile(name)], `Delete IDoc sample ${name}`);
	await getIdocSamples().refresh();
});
