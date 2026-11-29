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
	saveSample,
	TYPE_NAME
} from '#lib/server/idoc-editor.js';
import { EditedIdocSchema } from '#lib/shared/idoc.js';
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

/** The schema, gzip-compressed and base64-encoded by the page: well within a request even for large types. */
export const importIdocType = command(z.string().min(1).max(2_000_000), async (gzipBase64) => {
	const imported = act(() => importIdocSchema(gzipBase64));
	await recordActivity(
		imported.replaced ? 'Replaced an IDoc type' : 'Imported an IDoc type',
		imported.name
	);
	await getIdocTypes().refresh();
	return imported;
});

export const getIdocSampleToEdit = query(sampleName, (name) => act(() => readSample(name)));

export const saveIdocSample = command(
	z.object({
		name: sampleName,
		description: z.string().max(1000),
		idoc: EditedIdocSchema,
		overwrite: z.boolean()
	}),
	async (input) => {
		const saved = act(() => saveSample(input));
		if (saved.saved) {
			await recordActivity('Saved an IDoc sample', input.name);
			await getIdocSamples().refresh();
		}
		return saved;
	}
);

export const deleteIdocSample = command(sampleName, async (name) => {
	act(() => {
		deleteSample(name);
	});
	await recordActivity('Deleted an IDoc sample', name);
	await getIdocSamples().refresh();
});
