import type { TestSteps } from './types.js';

/** A sentence with its full stop, for another one to follow. */
const ended = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * What a change did to a test's steps, as sentences for a person who does not read code: the step
 * sentences (step-text.ts) of the test before and after, lined up so that a step both share stays
 * out of it. Numbers are those of the test after the change.
 */
export function stepChanges(before: readonly string[], after: readonly string[]): string[] {
	// The longest run of steps both share, in order (a table of common lengths from the end).
	const common = Array.from({ length: before.length + 1 }, () =>
		Array.from<number>({ length: after.length + 1 }).fill(0)
	);
	for (let i = before.length - 1; i >= 0; i--)
		for (let j = after.length - 1; j >= 0; j--)
			common[i]![j] =
				before[i] === after[j]
					? common[i + 1]![j + 1]! + 1
					: Math.max(common[i + 1]![j]!, common[i]![j + 1]!);

	const out: string[] = [];
	let removed: string[] = [];
	let added: { n: number; text: string }[] = [];
	const flush = () => {
		// A step taken out where another came in: that step changed.
		const pairs = Math.min(removed.length, added.length);
		for (let k = 0; k < pairs; k++)
			out.push(`Step ${added[k]!.n} now: ${ended(added[k]!.text)} It was: ${removed[k]!}`);
		for (const text of removed.slice(pairs)) out.push(`Step removed: ${text}`);
		for (const { n, text } of added.slice(pairs)) out.push(`New step ${n}: ${text}`);
		removed = [];
		added = [];
	};
	let i = 0;
	let j = 0;
	while (i < before.length || j < after.length) {
		if (i < before.length && j < after.length && before[i] === after[j]) {
			flush();
			i++;
			j++;
		} else if (
			j < after.length &&
			(i >= before.length || common[i]![j + 1]! >= common[i + 1]![j]!)
		) {
			added.push({ n: j + 1, text: after[j]! });
			j++;
		} else {
			removed.push(before[i]!);
			i++;
		}
	}
	flush();
	return out;
}

/**
 * The test with this title among a file's tests, or the file's only test when no title matches
 * (the change renamed it). Undefined when it cannot be told.
 */
export function findTest(tests: readonly TestSteps[], title: string): TestSteps | undefined {
	return tests.find((t) => t.title === title) ?? (tests.length === 1 ? tests[0] : undefined);
}
