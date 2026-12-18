// The environment preflight on the home page (#148): the last answer per landscape, and a check
// now. A check signs in as each test user, like a run's sign-in, and reads through the APIs only.
import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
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
	if (id !== undefined && !landscapes().some((l) => l.id === id))
		error(400, texts(requestLang()).server.run.targetUnknown(id));
	const result = await checkSystems(id);
	await getPreflight(id).refresh();
	return result;
});
