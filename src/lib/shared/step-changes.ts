import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';
import { describeStep } from './step-text.js';
import type { StepChange, StepWords, TestSteps } from './types.js';

/**
 * What a change did to a test's steps, for a person who does not read code: the steps of the test
 * before and after, lined up by their sentences (step-text.ts) so that a step both share stays out
 * of it. Numbers are those of the test after the change.
 */
export function stepChanges(
	beforeSteps: readonly StepWords[],
	afterSteps: readonly StepWords[]
): StepChange[] {
	// Two steps are the same when they read the same.
	const before = beforeSteps.map((step) => describeStep(step));
	const after = afterSteps.map((step) => describeStep(step));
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

	const out: StepChange[] = [];
	let removed: StepWords[] = [];
	let added: { n: number; now: StepWords }[] = [];
	const flush = () => {
		// A step taken out where another came in: that step changed.
		const pairs = Math.min(removed.length, added.length);
		for (let k = 0; k < pairs; k++)
			out.push({ change: 'changed', n: added[k]!.n, now: added[k]!.now, was: removed[k]! });
		for (const was of removed.slice(pairs)) out.push({ change: 'removed', was });
		for (const { n, now } of added.slice(pairs)) out.push({ change: 'added', n, now });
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
			added.push({ n: j + 1, now: afterSteps[j]! });
			j++;
		} else {
			removed.push(beforeSteps[i]!);
			i++;
		}
	}
	flush();
	return out;
}

/** One change as a sentence in the person's language: `Step 4 now: … It was: …`. */
export function stepChangeText(change: StepChange, lang: Lang = 'en'): string {
	const t = texts(lang).step;
	if (change.change === 'removed') return t.removed(describeStep(change.was, lang));
	const now = describeStep(change.now, lang);
	return change.change === 'added'
		? t.added(change.n, now)
		: t.changed(change.n, now, describeStep(change.was, lang));
}

/**
 * The test with this title among a file's tests, or the file's only test when no title matches
 * (the change renamed it). Undefined when it cannot be told.
 */
export function findTest(tests: readonly TestSteps[], title: string): TestSteps | undefined {
	return tests.find((t) => t.title === title) ?? (tests.length === 1 ? tests[0] : undefined);
}
