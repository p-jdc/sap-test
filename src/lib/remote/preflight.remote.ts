// The environment preflight on the home page (#148): the last answer per landscape, and a check
// now. A check signs in as each test user, like a run's sign-in, and reads through the APIs only.
// It goes where a run would go and follows a run's rules for getting there: on a protected
// landscape only an admin may start it, and not while the Mock OData page holds runs back.
import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { isAdmin, recordActivity } from '#lib/server/auth/access.js';
import { authMode } from '#lib/server/auth/policy.js';
import { odataTestProblem } from '#lib/server/odata.js';
import { checkSystems, lastPreflight } from '#lib/server/preflight.js';
import { requestLang } from '#lib/server/request-lang.js';
import { landscapes } from '#lib/server/systems.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/** A landscape of systems.json (`targets`), as runs name it; none for each system's first target. */
const target = z
	.string()
	.regex(/^[a-z][a-z0-9-]{0,63}$/)
	.optional();

export const getPreflight = query(target, (id) => lastPreflight(id) ?? null);

export const runPreflight = command(target, async (id) => {
	const say = texts(requestLang()).server.run;
	const landscape = id === undefined ? undefined : landscapes().find((l) => l.id === id);
	if (id !== undefined && !landscape) error(400, say.targetUnknown(id));
	// Pre-production: the check signs in there as every test user, which only an admin may do.
	if (landscape?.protected && authMode() !== 'off' && !isAdmin())
		error(403, say.checkProtectedAdmin);
	// The mock stopped or was switched off for tests: the API settings would reach the SAP system
	// the person chose not to call, until an admin agrees, as for a run.
	const blocked = odataTestProblem();
	if (blocked) error(409, blocked);
	await recordActivity({ key: 'systemsChecked', ...(id === undefined ? {} : { target: id }) });
	const result = await checkSystems(id);
	await getPreflight(id).refresh();
	return result;
});
