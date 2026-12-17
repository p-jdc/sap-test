import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { commitSaved, importedFiles } from '#lib/server/tests-commit.js';
import { readTestEnv } from '#lib/server/env-file.js';
import { octaneConfig, PAGE_SIZE } from '#lib/server/octane.js';
import { OctaneError } from '#lib/server/octane-error.js';
import { importFolders, importOctane, searchOctane } from '#lib/server/octane-import.js';
import { MAX_IMPORT } from '#lib/shared/octane.js';
import { getSpecs } from './specs.remote.js';

/** Octane answered with an error, or cannot be reached: the page shows the message. */
function octaneFailure(e: unknown): never {
	if (e instanceof OctaneError) error(502, e.message);
	throw e;
}

/** Which Octane settings are missing, and the folders a test can be imported into. */
export const getOctaneSetup = query(async () => {
	const result = octaneConfig(await readTestEnv());
	return {
		missing: result.missing ?? [],
		problem: result.problem,
		server: result.config ? new URL(result.config.url).host : undefined,
		folders: importFolders(),
		pageSize: PAGE_SIZE
	};
});

export const searchOctaneTests = query(
	z.object({ text: z.string().max(200), offset: z.number().int().min(0).max(1_000_000) }),
	async ({ text, offset }) => {
		try {
			return await searchOctane(text, offset);
		} catch (e) {
			return octaneFailure(e);
		}
	}
);

export const importOctaneTests = command(
	z.object({
		ids: z
			.array(z.string().regex(/^\d{1,18}$/))
			.min(1)
			.max(MAX_IMPORT),
		folder: z.string().min(1).max(200),
		replacePlans: z.boolean()
	}),
	async (input) => {
		// A plan is what an admin reads before the generator works from it: only an admin puts
		// another text in its place. Importing tests that are new is open to every member.
		if (input.replacePlans) requireAdmin();
		const ids = [...new Set(input.ids)];
		let results;
		try {
			results = await importOctane({ ...input, ids });
		} catch (e) {
			return octaneFailure(e);
		}
		await recordActivity({ key: 'octaneImported', ids: ids.join(', ') });
		const replaced = results.filter((r) => r.plan.outcome === 'replaced').map((r) => r.plan.file);
		if (replaced.length > 0)
			await recordActivity({ key: 'octanePlansReplaced', files: replaced.join(', ') });
		await commitSaved(importedFiles(results), `Import from Octane: ${ids.join(', ')}`);
		await getSpecs().refresh();
		return results;
	}
);
