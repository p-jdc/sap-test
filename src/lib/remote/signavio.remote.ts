import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { commitSaved, fromTests } from '#lib/server/tests-commit.js';
import { readTestEnv } from '#lib/server/env-file.js';
import { signavioConfig, withSignavio, type SignavioSession } from '#lib/server/signavio.js';
import { processOutline } from '#lib/server/signavio-bpmn.js';
import { SignavioError } from '#lib/server/signavio-error.js';
import { getPlanner } from './planner.remote.js';
import { stability } from '#lib/server/runs-store.js';
import { signavioCoverage } from '#lib/server/signavio-coverage.js';
import { planOf, writeProcessPlan } from '#lib/server/signavio-plan.js';
import { listSpecs } from '#lib/server/specs.js';
import {
	importedOutlines,
	importedProcess,
	importedProcesses,
	removeProcess,
	storeProcess
} from '#lib/server/signavio-store.js';
import {
	SIGNAVIO_PAGE_SIZE,
	type ImportedProcess,
	type ImportedProcessDetail,
	type ProcessPlanResult,
	type SignavioCoverage,
	type SignavioFolderContent,
	type SignavioImportResult,
	type SignavioProcess,
	type SignavioSearchResult
} from '#lib/shared/signavio.js';

/** A folder or model ID: written into the address of the request. */
const id = z.string().regex(/^[A-Za-z0-9]{1,64}$/);

/** Runs `work` signed in to Signavio. What Signavio refuses reaches the page as its message. */
async function signedIn<T>(work: (session: SignavioSession) => Promise<T>): Promise<T> {
	const result = signavioConfig(await readTestEnv());
	const say = texts(requestLang()).server.setup;
	if (result.problem) error(409, say.correctIt(result.problem));
	if (result.missing) error(409, say.signavioNotSetUp(result.missing.join(', ')));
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

/** The processes stored in the app. They are shown without a connection to Signavio too. */
export const getImportedProcesses = query((): ImportedProcess[] => importedProcesses());

/** One stored process with its steps, as they were when it was imported. */
export const getImportedProcess = query(id, (model): ImportedProcessDetail => {
	const found = importedProcess(model);
	if (!found) error(404, texts(requestLang()).server.signavio.notImported);
	return found;
});

/**
 * The tests linked to the imported processes, with each test's latest result. The links are read
 * from the specs as they are on disk now.
 */
export const getSignavioCoverage = query((): SignavioCoverage => {
	const latest = new Map(
		stability().flatMap((row) => (row.lastStatus ? [[row.key, row.lastStatus] as const] : []))
	);
	return signavioCoverage(importedOutlines(), listSpecs(), latest);
});

/**
 * Stores a model as Signavio has it now: its BPMN 2.0 XML and the steps read from it. A model
 * imported before is replaced, and the answer says what changed.
 */
export const importSignavioProcess = command(id, async (model): Promise<SignavioImportResult> => {
	// The details and the XML are two answers. The details are read again afterwards: when the
	// revision is still the same, the XML in between belongs to it.
	const { before, ...read } = await signedIn(async (session) => {
		const [first, xml] = await Promise.all([session.model(model), session.bpmnXml(model)]);
		const info = await session.model(model);
		return { before: first, model: info, xml, outline: processOutline(xml) };
	});
	if (before.revision !== read.model.revision || before.revisionId !== read.model.revisionId)
		error(409, texts(requestLang()).server.signavio.savedDuringImport);
	const result = storeProcess(read, currentUser()?.name);
	await recordActivity({ key: 'processImported', name: read.model.name, model });
	await getImportedProcesses().refresh();
	await getImportedProcess(model).refresh();
	await getSignavioCoverage().refresh();
	return result;
});

/** Removes a stored process from the app. Nothing changes in Signavio. */
export const removeImportedProcess = command(id, async (model) => {
	const found = importedProcess(model);
	if (!found || !removeProcess(model)) error(404, texts(requestLang()).server.signavio.notImported);
	await recordActivity({ key: 'processRemoved', name: found.model.name, model });
	await getImportedProcesses().refresh();
	await getSignavioCoverage().refresh();
});

/** The plan written from an imported process before, relative to sap-tests; null when there is none. */
export const getProcessPlan = query(id, (model): string | null => planOf(model) ?? null);

/**
 * Writes the plan skeleton of an imported process into sap-tests/specs: one scenario per path
 * through its diagram. It is written from what is stored in the app; Signavio is not asked.
 */
export const writePlanOfProcess = command(
	z.object({ model: id, replace: z.boolean() }),
	async ({ model, replace }): Promise<ProcessPlanResult> => {
		// A plan is what an admin reads before the generator works from it: only an admin puts
		// another text in its place. Writing a plan that is new is open to every member.
		if (replace) requireAdmin();
		const found = importedProcess(model);
		if (!found) error(404, texts(requestLang()).server.signavio.notImported);
		const result = writeProcessPlan(found, replace);
		if (result.outcome !== 'kept') {
			await recordActivity({
				key: 'processPlanWritten',
				name: found.model.name,
				model,
				file: result.file,
				replaced: result.outcome === 'replaced'
			});
			await commitSaved(fromTests([result.file]), `Write plan from Signavio: ${found.model.name}`);
		}
		await getProcessPlan(model).refresh();
		await getPlanner().refresh();
		return result;
	}
);
