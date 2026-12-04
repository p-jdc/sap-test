/**
 * How the time of `work` grows with its input, for tests that must show work is linear. A limit
 * in milliseconds on the clock fails on a busy machine. The ratio of the processor time of two
 * runs does not: it is the same on a slow machine, and waiting for the processor is not counted.
 */

/** Fast work is repeated until one sample takes about this long, so the clock can tell them apart. */
const SAMPLE_MS = 10;
/** A sample shorter than this is a few ticks of the processor clock and says nothing. */
const MIN_MS = 1;
const MAX_REPEATS = 1_000_000;
/** Of at most this many samples the fastest counts: the one least disturbed by whatever else is running. */
const SAMPLES = 5;
/** Slow work gets fewer samples (two at least): about this much processor time after the first. */
const BUDGET_MS = 400;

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
 * linear, about 16 when it is quadratic. `make` builds the input and is not timed. Throws when
 * the work on the small input is too fast to be measured even when repeated `maxRepeats` times.
 */
export function growth<T>(
	size: number,
	make: (size: number) => T,
	work: (input: T) => unknown,
	{ maxRepeats = MAX_REPEATS } = {}
) {
	const small = make(size);
	const large = make(size * 4);
	// Warm up first: the first runs are slow for reasons that have nothing to do with the input.
	sample(() => work(large), 1);
	const warm = Math.min(...[1, 2, 3].map(() => sample(() => work(small), 1)));
	let repeats = Math.min(maxRepeats, Math.max(1, Math.ceil(SAMPLE_MS / Math.max(warm, 0.001))));
	// The estimate from one run can be far off for fast work: double until a sample can be measured.
	let base = sample(() => work(small), repeats);
	while (base < MIN_MS) {
		if (repeats >= maxRepeats)
			throw new Error(
				`growth: the input is too small to measure (${repeats} runs took ${base.toFixed(3)} ms). Use a larger size.`
			);
		repeats = Math.min(maxRepeats, repeats * 2);
		base = sample(() => work(small), repeats);
	}
	let grown = sample(() => work(large), repeats);
	// In turns, so that a busy moment of the machine hits both sizes alike. Fewer turns for slow work.
	const more = Math.min(SAMPLES - 1, Math.max(1, Math.floor(BUDGET_MS / (base + grown))));
	for (let i = 0; i < more; i++) {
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
