import { query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { readTestEnv } from '#lib/server/env-file.js';
import { signavioConfig, withSignavio, type SignavioSession } from '#lib/server/signavio.js';
import { processOutline } from '#lib/server/signavio-bpmn.js';
import { SignavioError } from '#lib/server/signavio-error.js';
import {
	SIGNAVIO_PAGE_SIZE,
	type SignavioFolderContent,
	type SignavioProcess,
	type SignavioSearchResult
} from '#lib/shared/signavio.js';

/** A folder or model ID: written into the address of the request. */
const id = z.string().regex(/^[A-Za-z0-9]{1,64}$/);

/** Runs `work` signed in to Signavio. What Signavio refuses reaches the page as its message. */
async function signedIn<T>(work: (session: SignavioSession) => Promise<T>): Promise<T> {
	const result = signavioConfig(await readTestEnv());
	if (result.problem) error(409, `${result.problem} Correct it on the Settings page.`);
	if (result.missing)
		error(
			409,
			`Signavio is not set up yet. Set ${result.missing.join(', ')} on the Settings page.`
		);
	try {
		return await withSignavio(result.config, work);
	} catch (e) {
		if (e instanceof SignavioError) error(502, e.message);
		throw e;
	}
}

/** Which Signavio settings are missing, and the host the models are read from. */
export const getSignavioSetup = query(async () => {
	const result = signavioConfig(await readTestEnv());
	return {
		missing: result.missing ?? [],
		problem: result.problem,
		server: result.config ? new URL(result.config.url).host : undefined,
		pageSize: SIGNAVIO_PAGE_SIZE
	};
});

/** What a folder holds; without a folder, the folders the workspace starts with. */
export const browseSignavio = query(
	z.object({ folder: id.nullable() }),
	({ folder }): Promise<SignavioFolderContent> =>
		signedIn(async (session) =>
			folder ? session.folder(folder) : { folders: await session.roots(), models: [] }
		)
);

export const searchSignavio = query(
	z.object({
		text: z.string().trim().min(1).max(200),
		offset: z.number().int().min(0).max(100_000)
	}),
	({ text, offset }): Promise<SignavioSearchResult> =>
		signedIn(async (session) => ({ ...(await session.search(text, offset)), offset }))
);

/** One model with the steps of its diagram. */
export const getSignavioProcess = query(id, (model): Promise<SignavioProcess> =>
	signedIn(async (session) => {
		const [info, xml] = await Promise.all([session.model(model), session.bpmnXml(model)]);
		return { model: info, outline: processOutline(xml) };
	})
);
