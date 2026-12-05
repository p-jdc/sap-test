/**
 * How the time of `work` grows with its input, for tests that must show work is linear. A limit
 * in milliseconds on the clock fails on a busy machine. The ratio of the processor time of two
 * runs does not: it is the same on a slow machine, and waiting for the processor is not counted.
 */

/**
 * A sample is this much processor time at least. On Linux the thread's processor time moves in
 * steps (1 ms on GitHub's runner; almost every reading in between shows no change): a shorter
 * sample reads as nothing, or as one whole step.
 */
const SAMPLE_MS = 40;
const MAX_REPEATS = 1_000_000;
/** Of at most this many samples the fastest counts: the one least disturbed by whatever else is running. */
const SAMPLES = 5;
/** Slow work gets fewer samples (two at least): about this much processor time after the first. */
const BUDGET_MS = 600;
/** Measuring that takes longer than this on the clock has gone wrong: it stops with what it read. */
const GIVE_UP_MS = 30_000;

/**
 * Processor time this thread has used, in milliseconds. Unlike the clock on the wall it stands
 * still while other processes, or the test files running beside this one, have the processor.
 */
function used(): number {
	const { user, system } = process.threadCpuUsage();
	return (user + system) / 1000;
}

/**
 * How many times longer `work` takes on an input of four times the size: about 4 when the work is
 * linear, about 16 when it is quadratic. `make` builds the input and is not timed. Throws when
 * the work on the small input is too fast to be measured even when repeated `maxRepeats` times,
 * and when measuring takes far longer than it should.
 */
export function growth<T>(
	size: number,
	make: (size: number) => T,
	work: (input: T) => unknown,
	{ maxRepeats = MAX_REPEATS } = {}
) {
	const small = make(size);
	const large = make(size * 4);
	const began = performance.now();
	const readings: string[] = [];
	function sample(input: T, repeats: number): number {
		const start = used();
		for (let i = 0; i < repeats; i++) work(input);
		const took = used() - start;
		readings.push(`${input === small ? 'n' : '4n'}×${repeats}: ${took.toFixed(1)} ms`);
		const clock = performance.now() - began;
		if (clock > GIVE_UP_MS)
			throw new Error(
				`growth: measuring took ${Math.round(clock)} ms on the clock and was stopped. Processor time read: ${readings.join(', ')}`
			);
		return took;
	}

	// Warm up first: the first runs are slow for reasons that have nothing to do with the input.
	sample(large, 1);
	// How often to repeat is first estimated on the clock on the wall, which has no steps: a
	// single short run can read as no processor time at all, and dividing by that asks for far
	// too many repeats.
	let runs = 0;
	const start = performance.now();
	do {
		work(small);
		runs++;
	} while (performance.now() - start < 5 && runs < maxRepeats);
	const each = (performance.now() - start) / runs;
	let repeats = Math.min(maxRepeats, Math.max(1, Math.ceil(SAMPLE_MS / each)));
	// The machine may have been busy during the estimate: double until the sample is long enough.
	let base = sample(small, repeats);
	while (base < SAMPLE_MS / 2) {
		if (repeats >= maxRepeats)
			throw new Error(
				`growth: the input is too small to measure (${repeats} runs took ${base.toFixed(3)} ms). Use a larger size.`
			);
		repeats = Math.min(maxRepeats, repeats * 2);
		base = sample(small, repeats);
	}
	let grown = sample(large, repeats);
	// In turns, so that a busy moment of the machine hits both sizes alike. Fewer turns for slow work.
	const more = Math.min(SAMPLES - 1, Math.max(1, Math.floor(BUDGET_MS / (base + grown))));
	for (let i = 0; i < more; i++) {
		base = Math.min(base, sample(small, repeats));
		grown = Math.min(grown, sample(large, repeats));
	}
	return grown / base;
}

/** Below this the work counts as linear: far from the 16 of quadratic work, with room for noise. */
export const LINEAR = 10;
