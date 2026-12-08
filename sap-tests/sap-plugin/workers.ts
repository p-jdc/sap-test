// How many tests run at the same time against the systems under test (playwright.config.ts).
//
// One unless SAP_TEST_WORKERS says otherwise: tests running side by side share the SAP system's
// stock, its locks, the saved session and the IDoc receiver's replies (README, "Running tests in
// parallel"). The mock suites (`bun run test:plugin` and the others) set their own number on the
// command line, which takes precedence over this one.

export const WORKERS_SETTING = 'SAP_TEST_WORKERS';

/** The `workers` of the configuration: a number of workers, or a share of the CPU cores (`50%`). */
export function testWorkers(setting: string | undefined): number | string {
	const value = setting?.trim();
	if (!value) return 1;
	if (/^[1-9]\d*$/.test(value)) return Number(value);
	const share = /^([1-9]\d*)%$/.exec(value);
	if (share && Number(share[1]) <= 100) return value;
	throw new Error(
		`${WORKERS_SETTING} must be a number of tests run at the same time (2) or a share of the CPU cores (50%), not "${value}".`
	);
}
