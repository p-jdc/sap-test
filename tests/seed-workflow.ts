// Puts workflows into the database of the app under test, or takes them out again: the e2e tests
// cannot start the planner or the generator, so a workflow that has got as far as its tests is
// written here. Run with Bun, like the app, with TEST_APP_DATA_DIR set to the app's data folder:
//   bun tests/seed-workflow.ts '<JSON: { put?: row[], remove?: id[] }>'
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '#lib/server/db/database.js';
import { appWorkflow } from '#lib/server/db/schema.js';

const seeded = z.object({
	id: z.string(),
	plan: z.string(),
	/** The SHA-256 of the plan's text: the approval. */
	hash: z.string(),
	address: z.string(),
	/** The generator session that wrote its tests, if the generator did. */
	write: z.string().optional(),
	/** Whether its generator waits in the queue for its turn. */
	queued: z.boolean().optional()
});
/** A workflow whose plan is approved, as the e2e tests describe it. */
export type SeededWorkflow = z.infer<typeof seeded>;

const { put, remove } = z
	.object({ put: z.array(seeded).default([]), remove: z.array(z.string()).default([]) })
	.parse(JSON.parse(process.argv[2] ?? '{}'));
const db = database();
for (const id of [...remove, ...put.map((one) => one.id)])
	db.delete(appWorkflow).where(eq(appWorkflow.id, id)).run();
const at = new Date();
for (const one of put)
	db.insert(appWorkflow)
		.values({
			id: one.id,
			source: 'plan',
			address: one.address,
			goal: '',
			plan: one.plan,
			rounds: [],
			approvedHash: one.hash,
			approvedAt: at,
			createdAt: at,
			...(one.write
				? { way: 'generator', writes: [{ at: at.toISOString(), session: one.write }] }
				: {}),
			...(one.queued ? { queued: { at: at.toISOString(), kind: 'write' } } : {})
		})
		.run();
