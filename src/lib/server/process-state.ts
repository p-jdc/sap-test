// State that belongs to the server process, not to one evaluation of a module.
//
// The dev server evaluates a server module again when a file it imports changes (an edit, a
// `git pull` in the checkout it serves). Module-level state then starts empty, while what it
// described goes on: a planner session or a run keeps working in the module's earlier copy. With
// its state gone, the app took a running session for one the app had stopped, let a second one
// start beside it, and showed a running run as interrupted. The built app evaluates each module
// once, so there this changes nothing.

/** Where the values are kept: one property of the process's global object, written only here. */
const HOLDER = '__sapTestLabProcessState';
type Holder = { [HOLDER]?: Map<string, object> };

function kept(): Map<string, object> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this module writes the property
	const holder = globalThis as Holder;
	holder[HOLDER] ??= new Map();
	return holder[HOLDER];
}

/**
 * The value kept under `key` for this process: made by `initial` the first time, the same value
 * for every later evaluation of the module that asks. Keep it an object or a collection and change
 * it in place: a variable assigned anew would again belong to one evaluation only.
 */
export function processState<T extends object>(key: string, initial: () => T): T {
	const values = kept();
	const found = values.get(key);
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each key belongs to one module, whose `initial` made it
	if (found) return found as T;
	const made = initial();
	values.set(key, made);
	return made;
}

/**
 * Forgets everything kept here. For the unit tests, which evaluate modules anew to start empty
 * (src/test/server-setup.ts does this before each test); the app never calls it.
 */
export function forgetProcessState() {
	kept().clear();
}
