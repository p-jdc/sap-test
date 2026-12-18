import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import {
	BestPracticesError,
	importBestPractices,
	importedFiles as importedProcedures,
	importFolders
} from '#lib/server/best-practices-import.js';
import { commitSaved, importedFiles } from '#lib/server/tests-commit.js';
import { BP_LIMITS, SCOPE_ITEM } from '#lib/shared/best-practices.js';
import { getSpecs } from './specs.remote.js';

/** A short text on one line: the reader gives no line breaks in names, titles or data. */
const name = z
	.string()
	.max(BP_LIMITS.name)
	.regex(/^[^\r\n\u2028\u2029]*$/);
const text = z.string().max(BP_LIMITS.text);

/**
 * A test script as the browser read it (src/lib/shared/best-practices.ts), with the steps of the
 * procedures to import. The other procedures come without steps: their names are context for the
 * plans, and the request stays small.
 */
const script = z.object({
	fileName: name.min(1),
	scopeItem: z.string().regex(SCOPE_ITEM),
	title: name,
	product: name.optional(),
	language: z
		.string()
		.regex(/^[A-Z]{2}$/)
		.optional(),
	purpose: text,
	roles: z.array(z.object({ name, id: name.optional() })).max(BP_LIMITS.roles),
	data: z
		.array(z.object({ what: name, sample: name, details: name.optional() }))
		.max(BP_LIMITS.data),
	procedures: z
		.array(
			z.object({
				number: z.number().int().min(1).max(BP_LIMITS.procedures),
				name,
				intro: text,
				steps: z.array(z.object({ name, instruction: text, expected: text })).max(BP_LIMITS.steps)
			})
		)
		.min(1)
		.max(BP_LIMITS.procedures)
});

/** The folders a test can be imported into, and the procedures imported before, by their key. */
export const getBestPracticesSetup = query(() => ({
	folders: importFolders(),
	imported: Object.fromEntries(importedProcedures())
}));

export const importBestPracticesScript = command(
	z.object({
		script,
		numbers: z.array(z.number().int().min(1)).min(1).max(BP_LIMITS.procedures),
		folder: z.string().min(1).max(200),
		replacePlans: z.boolean()
	}),
	async (input) => {
		// A plan is what an admin reads before the generator works from it: only an admin puts
		// another text in its place. Importing procedures that are new is open to every member.
		if (input.replacePlans) requireAdmin();
		let results;
		try {
			results = importBestPractices(input);
		} catch (e) {
			if (e instanceof BestPracticesError) error(409, e.message);
			throw e;
		}
		const keys = results.map((r) => r.key).join(', ');
		await recordActivity({
			key: 'bestPracticesImported',
			scopeItem: input.script.scopeItem,
			procedures: keys
		});
		const replaced = results.filter((r) => r.plan.outcome === 'replaced').map((r) => r.plan.file);
		if (replaced.length > 0)
			await recordActivity({ key: 'bestPracticesPlansReplaced', files: replaced.join(', ') });
		await commitSaved(importedFiles(results), `Import from SAP Best Practices: ${keys}`);
		await getSpecs().refresh();
		await getBestPracticesSetup().refresh();
		return results;
	}
);
