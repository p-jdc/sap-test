// The test data a plan needs, as the app tells it: per key of the test data catalog whether the
// catalog has it and whether the values file of the SAP system under test has it. The values
// themselves are company master data: they never leave the file, in no direction.

/**
 * `none`: no file chosen (SAP_TEST_DATA not set). `unreadable`: chosen, but not there or not JSON.
 * `invalid`: read, but a run refuses it as a whole: a key the catalog does not know, or an entry
 * of the wrong shape, also one the plan does not name.
 */
type TestDataFile = 'ok' | 'none' | 'unreadable' | 'invalid';

export type TestDataNeed = {
	key: string;
	/** Whether the catalog has the key; a key it has not is one the plan proposes. */
	known: boolean;
	/** What the data must be in SAP: the catalog's words, or the plan's for a proposed key. */
	description?: string;
	/**
	 * Whether the values file has the entry, in the shape the catalog asks for. `lookup`: it has
	 * not, and a run looks the data up in SAP instead (test-data/lookups.ts); the app cannot say
	 * whether SAP has such data.
	 */
	values: 'there' | 'missing' | 'wrong' | 'unknown' | 'lookup';
};

export type PlanTestData = {
	file: TestDataFile;
	/** The file is the one the workflow's system names as its own, not the one of SAP_TEST_DATA. */
	own?: boolean;
	/**
	 * Nothing can be said of any key. `broken`: the catalog (sap-tests/test-data/catalog.ts) cannot
	 * be loaded as it is on disk, and a run that asks for test data fails too. `unavailable`: the
	 * app could not run its check (sap-tests/sap-plugin/test-data-report.ts); the catalog may be
	 * fine, and the app's log says why.
	 */
	catalog?: 'broken' | 'unavailable';
	needs: TestDataNeed[];
	/**
	 * Every key is in the catalog and has its values, or is looked up in SAP: tests can be written
	 * and run.
	 */
	ready: boolean;
};

const KEY = '[a-z0-9]+(?:-[a-z0-9]+)*';
/**
 * A key the plan proposes: in backticks, followed by "(new)" and what the data must be. A planner
 * does not always write it to the letter: emphasis around the key and another case are taken too.
 */
const PROPOSED = new RegExp(
	`\`(${KEY})\`[*_ \\t]*\\(new\\)[*_ \\t]*(?:[:–—-][ \\t]*([^\\n]*))?`,
	'gi'
);

/**
 * The catalog keys a plan names, in the order of the catalog, then the keys it proposes. A key
 * counts where it stands as a word of its own: `material-no-stock`, not a part of a longer name.
 */
export function testDataNamed(
	plan: string,
	known: readonly string[]
): { key: string; proposal?: string }[] {
	const named: { key: string; proposal?: string }[] = known
		.filter((key) => new RegExp(`(?<![a-z0-9-])${key}(?![a-z0-9-])`).test(plan))
		.map((key) => ({ key }));
	const proposed = new Map<string, string | undefined>();
	for (const [, key, said] of plan.matchAll(PROPOSED)) {
		if (!key || known.includes(key) || proposed.has(key)) continue;
		proposed.set(key, said?.trim() || undefined);
	}
	for (const [key, proposal] of proposed) named.push(proposal ? { key, proposal } : { key });
	return named;
}
