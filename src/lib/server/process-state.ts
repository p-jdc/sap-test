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
 * Whether a kept value has the shape a new one has: the same kind of object, with every property
 * the new one starts with. A value made by an older version of the module (the checkout was
 * updated while the app ran) may lack a property the new code reads; it is not handed on.
 */
function sameShape(found: object, made: object): boolean {
	return (
		Object.getPrototypeOf(found) === Object.getPrototypeOf(made) &&
		Object.keys(made).every((name) => Object.hasOwn(found, name))
	);
}

/**
 * The value kept under `key` for this process: made by `initial` the first time, the same value
 * for every later evaluation of the module that asks. Keep it an object or a collection and change
 * it in place: a variable assigned anew would again belong to one evaluation only.
 *
 * A kept value of another shape is replaced by a new one, which forgets what the old one held, as
 * before this module existed. The check sees only the value itself: when the shape of what a
 * collection holds changes (the entries of a Map), give the key a new name.
 */
export function processState<T extends object>(key: string, initial: () => T): T {
	const values = kept();
	const found = values.get(key);
	const made = initial();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each key belongs to one module, whose `initial` made it; the shape is checked
	if (found && sameShape(found, made)) return found as T;
	values.set(key, made);
	return made;
}

/**
 * Runs `stop` when the process exits. A module evaluated again replaces its earlier `stop` instead
 * of adding a listener: the listener belongs to the process as well, each evaluation would add one,
 * and Node warns once more than ten wait for the same event.
 */
export function atProcessExit(key: string, stop: () => void) {
	const hook = processState(`exit:${key}`, () => ({ stop, listening: false }));
	hook.stop = stop;
	if (hook.listening) return;
	hook.listening = true;
	process.once('exit', () => {
		hook.stop();
	});
}

/**
 * Forgets everything kept here. For the unit tests, which evaluate modules anew to start empty
 * (src/test/server-setup.ts does this before each test); the app never calls it.
 */
export function forgetProcessState() {
	kept().clear();
}
