// The pull requests of saved changes, in the app's database (db/changes-schema.ts).
import { eq, inArray } from 'drizzle-orm';
import { database } from './db/database.js';
import { testProposal } from './db/schema.js';

export type Proposal = typeof testProposal.$inferSelect;

/** The pull requests of these branches, by branch. */
export function proposalsOf(branches: readonly string[]): Map<string, Proposal> {
	if (branches.length === 0) return new Map();
	const rows = database()
		.select()
		.from(testProposal)
		.where(inArray(testProposal.branch, [...branches]))
		.all();
	return new Map(rows.map((row) => [row.branch, row]));
}

/** Keeps the pull request opened for a branch; a branch proposed again keeps the newer one. */
export function saveProposal(proposal: Proposal): void {
	database()
		.insert(testProposal)
		.values(proposal)
		.onConflictDoUpdate({ target: testProposal.branch, set: proposal })
		.run();
}

/** The state of a pull request as just read from GitHub. */
export function updateProposalState(branch: string, state: Proposal['state'], at: Date): void {
	database()
		.update(testProposal)
		.set({ state, checkedAt: at })
		.where(eq(testProposal.branch, branch))
		.run();
}
