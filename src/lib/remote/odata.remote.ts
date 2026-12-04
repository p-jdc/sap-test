import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import {
	allowTestsOnSystem,
	clearOdataRequests,
	ODATA_NAME,
	odataEntitySets,
	odataRequest,
	odataRows,
	resetOdataData,
	setOdataAnswer,
	startOdataMock,
	stopOdataMock,
	useOdataMockForTests,
	watchOdata
} from '#lib/server/odata.js';
import { OdataAnswerInputSchema } from '#lib/shared/odata.js';

const name = z.string().regex(ODATA_NAME, 'Not a service or entity set name');

/** Runs an action against the mock; its refusal (not running, bad input, …) reaches the page as a 409. */
async function act<T>(action: () => Promise<T>): Promise<T> {
	try {
		return await action();
	} catch (e) {
		// `error` throws; the return only tells the linter that nothing comes after it.
		return error(409, e instanceof Error ? e.message : String(e));
	}
}

export const watchOdataLive = query.live(() => watchOdata());

export const getOdataRequest = query(z.number().int().positive(), (seq) =>
	act(() => odataRequest(seq))
);

export const getOdataEntitySets = query(name, (service) => act(() => odataEntitySets(service)));

export const getOdataRows = query(
	z.object({ service: name, set: name, top: z.number().int().min(1).max(200) }),
	({ service, set, top }) => act(() => odataRows(service, set, top))
);

export const startOdata = command(() => act(() => startOdataMock()));

export const stopOdata = command(async () => {
	const stopped = stopOdataMock();
	if (stopped) await recordActivity('Stopped the OData mock');
	return { stopped };
});

export const clearOdataLog = command(() => act(() => clearOdataRequests()));

export const resetOdata = command(() => act(() => resetOdataData()));

/** Whether the API tests this app starts call the mock instead of the system in the settings. */
export const setOdataForTests = command(z.boolean(), (use) => {
	// Decides which system the API tests of everyone's runs write to.
	requireAdmin();
	return act(async () => {
		useOdataMockForTests(use);
		await recordActivity(
			use
				? 'Set the API tests to call the OData mock'
				: 'Set the API tests to call the SAP system instead of the OData mock'
		);
	});
});

/**
 * Lets runs start again after the mock was stopped, or switched off for tests, while the API tests were set to
 * call it: from now on they call the SAP system in the settings.
 */
export const allowOdataTestsOnSystem = command(async () => {
	requireAdmin();
	allowTestsOnSystem();
	await recordActivity('Confirmed that the API tests call the SAP system');
});

/** How the mock answers a service's requests, for everyone using it, until it is set back. */
export const setOdataServiceAnswer = command(
	z.object({ service: name, answer: OdataAnswerInputSchema.nullable() }),
	({ service, answer }) => act(() => setOdataAnswer(service, answer))
);
