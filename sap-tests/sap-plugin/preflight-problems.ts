// What the environment preflight (preflight.ts) can find wrong with a test system, as codes. The
// test project says them in English (a skipped test's reason, the report program's log); the test
// app has its own words for each, in each of its languages. A code never carries a value of the
// system: which customer or material it is are company master data, and the catalog key names
// the entry instead.

export const PREFLIGHT_PROBLEMS = {
	// A service or a sign-in.
	refused: 'the user was refused: wrong password, locked, or its password expired',
	refusedBefore:
		'the user was refused at an earlier check and its settings have not changed since, so it is not tried again for half an hour (each try counts towards a lock)',
	forbidden: 'the user signed in but may not use it',
	inactive: 'it is not there: the service is not active (/IWFND/MAINT_SERVICE)',
	answered: 'it answered with an unexpected status',
	redirected:
		'it sends the sign-in on to another page (single sign-on), which this check cannot follow',
	noAnswer: 'no answer: the system is not reachable from here, or took too long',
	unexpected:
		'the check failed on something it did not expect: an answer it cannot read, or a fault of the check itself',
	notAllowed:
		'its address is not one systems.json allows for this system (target), so nothing was sent',
	insecure:
		'its address starts with http://, so the password would cross the network unencrypted; nothing was sent',
	mockOtherFile:
		'the API calls the OData mock, which knows only the values of odata/mock/test-data.json, not those of this file',
	// The order the sales order tests copy their codes from (helpers/sales-order.ts).
	noOrderToCopy:
		'there is no unblocked standard sales order with a material that a test did not create, to copy the codes from',
	templateNoStock:
		'the material of the order the tests copy their codes from has no unrestricted-use stock in its plant',
	// A value of the test data catalog (test-data/checks.ts).
	valuesFile:
		'the values file cannot be read or does not match test-data/catalog.ts, so no value was checked',
	customerMissing:
		'the customer is not in its sales area, or is marked for deletion there or as a whole',
	customerBlocked: 'the customer has an order block, in its sales area or as a whole',
	customerNotBlocked: 'the customer no longer has an order block in its sales area',
	materialMissing: 'the material does not exist, is blocked as a whole, or is marked for deletion',
	materialNotSold:
		'the material is not sold in the sales area, or is blocked or marked for deletion there',
	materialNotInPlant: 'the material has no plant data in its plant',
	materialInPlant: 'the material now has plant data in the plant',
	materialHasStock: 'the material now has unrestricted-use stock in its plant',
	materialLowStock:
		'the material has less unrestricted-use stock than the test orders in any of its plants'
} as const;

export type PreflightProblem = keyof typeof PREFLIGHT_PROBLEMS;

/** What one check looked at, and what was wrong with it, if anything. */
export type PreflightCheck = {
	kind: 'service' | 'user' | 'order' | 'testData';
	/** The service, the test user's id, the catalog key; for `order`, "sales-order". */
	name: string;
	problem?: PreflightProblem;
	/** The HTTP status, for `answered`. */
	status?: number;
	/**
	 * For a refused sign-in: the mark of its settings (preflight.ts, `fingerprint`), which the test
	 * app hands back to the next check so that it is not tried again. The app keeps it to itself.
	 */
	fingerprint?: string;
};

/**
 * The id of the group of the system the OData clients call (its services, the order to copy, the
 * test data). No system of systems.json can have it: their ids start with a letter.
 */
export const API_GROUP = '@api';

/**
 * The checks of one system: a system of systems.json by its id (its test users), or `API_GROUP`.
 */
export type PreflightGroup = { id: string; checks: PreflightCheck[] };

export type PreflightReport = { checkedAt: string; groups: PreflightGroup[] };

/**
 * The values file of the OData mock the API calls, when it stands in for the SAP system (the test
 * app's Mock OData page, `bun run test:api:mock`): the preflight checks those values, and the
 * testData fixture checks no value of another file against the mock, which does not have them.
 */
export const MOCK_VALUES_SETTING = 'SAP_API_MOCK_VALUES';

/**
 * The directory global-setup.ts makes for a run, where its workers leave whether the API user
 * could sign in (preflight.ts, `apiSignIn`).
 */
export const RUN_DIR_SETTING = 'SAP_PREFLIGHT_RUN_DIR';

/**
 * What the report program (preflight-report.ts) writes before its answer, on a line of its own:
 * the SAP Cloud SDK logs to the same output, and the test app reads only what follows the last one.
 */
export const REPORT_MARKER = 'SAP-PREFLIGHT-REPORT ';

/**
 * The start of the reason a test is skipped with when its test data no longer holds in the system:
 * `system not ready: test data "customer-blocked" (customerNotBlocked): …`. The test app reads the
 * key and the code from it (src/lib/shared/skip-reason.ts).
 */
export const NOT_READY = 'system not ready';

export const notReadyReason = (key: string, problem: PreflightProblem) =>
	`${NOT_READY}: test data "${key}" (${problem}): ${PREFLIGHT_PROBLEMS[problem]}`;
