// Tests under a folder that starts with an underscore check the project's own tools (the SAP
// plugin, the mocks, the recorder, the agents' seed tests, the reference test), not a business
// flow. The app lists and counts them only with "Technical details" on. The demo tests are the
// exception: they are what a new user runs first.

const DEMO = '_demo';

const top = (file: string) => (file.includes('/') ? (file.split('/')[0] ?? file) : '');

/** Whether a spec file (its path under sap-tests/tests) is a test of the project's own tools. */
export function isInternal(file: string): boolean {
	const folder = top(file);
	return folder.startsWith('_') && folder !== DEMO;
}

/**
 * What "Run all tests" runs for a person who does not write tests: the folders of the business
 * flows, without the internal tests and without the demo, which fails on purpose.
 */
export function businessScope(files: string[]): string[] {
	const scope = files
		.filter((file) => !isInternal(file) && top(file) !== DEMO)
		.map((file) => top(file) || file);
	return [...new Set(scope)];
}

/**
 * Narrows spec files to those a search text finds: a file whose name matches keeps all its tests,
 * any other file the tests whose title matches. `name` is the file as the page shows it.
 */
export function searchSpecs<F extends { tests: { title: string }[] }>(
	files: F[],
	text: string,
	name: (file: F) => string
): F[] {
	const needle = text.trim().toLowerCase();
	if (!needle) return files;
	return files.flatMap((file) => {
		if (name(file).toLowerCase().includes(needle)) return [file];
		const tests = file.tests.filter((t) => t.title.toLowerCase().includes(needle));
		return tests.length > 0 ? [{ ...file, tests }] : [];
	});
}
