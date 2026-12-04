/**
 * How the time of `work` grows with its input, for tests that must show work is linear. A limit
 * in milliseconds on the clock fails on a busy machine. The ratio of the processor time of two
 * runs does not: it is the same on a slow machine, and waiting for the processor is not counted.
 */

/** Fast work is repeated until one sample takes about this long, so the clock can tell them apart. */
const SAMPLE_MS = 20;
const MAX_REPEATS = 2000;
/** Of this many samples the fastest counts: the one least disturbed by whatever else is running. */
const SAMPLES = 5;

/**
 * Processor time this thread has used, in milliseconds. Unlike the clock on the wall it stands
 * still while other processes, or the test files running beside this one, have the processor.
 */
function used(): number {
	const { user, system } = process.threadCpuUsage();
	return (user + system) / 1000;
}

function sample(work: () => unknown, repeats: number): number {
	const start = used();
	for (let i = 0; i < repeats; i++) work();
	return used() - start;
}

/**
 * How many times longer `work` takes on an input of four times the size: about 4 when the work is
 * linear, about 16 when it is quadratic. `make` builds the input and is not timed.
 */
export function growth<T>(size: number, make: (size: number) => T, work: (input: T) => unknown) {
	const small = make(size);
	const large = make(size * 4);
	// Warm up first: the first runs are slow for reasons that have nothing to do with the input.
	sample(() => work(large), 1);
	const warm = Math.min(...[1, 2, 3].map(() => sample(() => work(small), 1)));
	const repeats = Math.min(MAX_REPEATS, Math.max(1, Math.ceil(SAMPLE_MS / Math.max(warm, 0.01))));
	let base = Infinity;
	let grown = Infinity;
	// In turns, so that a busy moment of the machine hits both sizes alike.
	for (let i = 0; i < SAMPLES; i++) {
		base = Math.min(
			base,
			sample(() => work(small), repeats)
		);
		grown = Math.min(
			grown,
			sample(() => work(large), repeats)
		);
	}
	return grown / base;
}

/** Below this the work counts as linear: far from the 16 of quadratic work, with room for noise. */
export const LINEAR = 10;
