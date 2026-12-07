// An import (Octane, UFT) names the files it wrote relative to sap-tests: `tests/<folder>/<name>.spec.ts`
// and `specs/<name>.plan.md`. The app knows a test by its path under tests, a plan by its name in specs.

const under = (folder: string, file: string) =>
	file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : file;

/** The test file as the list of tests names it. */
export const specFile = (file: string) => under('tests', file);

/** The plan as the generator's form names it. */
export const planName = (file: string) => under('specs', file);
