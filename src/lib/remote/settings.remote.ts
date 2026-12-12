import { command } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { changeSetting } from '#lib/server/env-file.js';
import { settingProblem } from '#lib/server/setting-value.js';
import { secretSettings, settingNames } from '#lib/server/systems.js';
import { getEnvStatus } from './specs.remote.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

// The list comes from sap-tests/systems.json, so it is checked on each call, not at import.
const name = z.string().refine((n) => settingNames().includes(n), { message: 'Unknown setting' });

function message(e: unknown) {
	return e instanceof Error ? e.message : String(e);
}

/** Stores one setting in the system credential store. The value never travels back. */
export const saveSetting = command(
	z.object({ name, value: z.string().min(1).max(2000) }),
	async (input) => {
		requireAdmin();
		// A password is stored exactly as typed; anything else loses stray spaces from a paste.
		const value = secretSettings().includes(input.name) ? input.value : input.value.trim();
		const problem = settingProblem(input.name, value);
		if (problem) error(400, problem);
		try {
			const result = await changeSetting(input.name, value);
			// The name only: never the value.
			await recordActivity({ key: 'settingChanged', name: input.name });
			await getEnvStatus().refresh();
			return result;
		} catch (e) {
			return error(500, texts(requestLang()).server.commands.couldNotSave(input.name, message(e)));
		}
	}
);

export const removeSetting = command(name, async (setting) => {
	requireAdmin();
	try {
		const result = await changeSetting(setting, null);
		await recordActivity({ key: 'settingRemoved', name: setting });
		await getEnvStatus().refresh();
		return result;
	} catch (e) {
		return error(500, texts(requestLang()).server.commands.couldNotRemove(setting, message(e)));
	}
});
