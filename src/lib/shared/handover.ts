// A run's result, worded for the people it is handed to: its title, durations that mean something
// to them, and the text of "Report a problem".
import { duration, isSignOut, statusLabel, when } from './format.js';
import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';
import type { RunMeta, RunTest } from './types.js';

/** What a run is called: the name a person gave it, else when it started. */
export function runTitle(run: Pick<RunMeta, 'name' | 'startedAt'>, lang: Lang = 'en'): string {
	return run.name ?? texts(lang).handover.runFrom(when(run.startedAt, lang));
}

/** A test that did not do what it should: it failed, or its time ran out. */
export const didFail = (test: Pick<RunTest, 'status'>): boolean =>
	test.status === 'failed' || test.status === 'timedOut';

/**
 * The tests a summary for people outside the app lists. A sign-in is no flow of its own, so it is
 * listed only when it did not succeed: then the tests that needed it did not run, and the summary
 * has to say why. A sign-out says nothing about the tests either way.
 */
export function summaryTests<T extends Pick<RunTest, 'setup' | 'status' | 'title'>>(
	tests: T[]
): T[] {
	return tests.filter((t) => !t.setup || (didFail(t) && !isSignOut(t)));
}

/**
 * A duration for the plain view: under a second it says nothing to a person who tests a process,
 * so it is left out (`short`, by default nothing). With technical details every duration shows.
 */
export function plainDuration(
	ms: number | undefined,
	technical: boolean,
	short = '',
	lang: Lang = 'en'
): string {
	if (technical || ms === undefined || ms >= 1000) return duration(ms, lang);
	return short;
}

// SGR colour codes Playwright puts into its error messages.
// oxlint-disable-next-line no-control-regex -- the escape character is what is matched
const ANSI = /\u001B\[[0-9;]*m/g;

/** The most of Playwright's error message a report carries: its first lines say what failed. */
const ERROR_LINES = 12;

export interface ProblemInput {
	run: Pick<RunMeta, 'name' | 'startedAt'>;
	test: Pick<RunTest, 'title' | 'status' | 'file' | 'line' | 'error'>;
	/** What was expected and what happened, in one sentence. */
	why?: string;
	/** The step it stopped at, as a sentence. */
	step?: string;
	/** What the test drives: the system's title, or the kind of test. */
	system?: string;
	/** The address of the run's page. */
	link: string;
}

/**
 * The text "Report a problem" copies: first what a person saw, then what a developer needs to find
 * the test and the error without opening the app.
 */
export function problemReport(input: ProblemInput, lang: Lang = 'en'): string {
	const { run, test } = input;
	const t = texts(lang).handover;
	const error = (test.error?.message ?? '').replaceAll(ANSI, '').trim().split('\n');
	const shown = error.slice(0, ERROR_LINES).map((line) => `  ${line}`);
	if (error.length > ERROR_LINES) shown.push('  …');
	return [
		t.problem(test.title),
		'',
		`${t.result}: ${statusLabel(test.status, lang)}`,
		...(input.why ? [`${t.what}: ${input.why}`] : []),
		...(input.step ? [`${t.step}: ${input.step}`] : []),
		...(input.system ? [`${t.system}: ${input.system}`] : []),
		`${t.when}: ${when(run.startedAt, lang)}`,
		...(run.name ? [`${t.run}: ${run.name}`] : []),
		`${t.page}: ${input.link}`,
		'',
		t.developer,
		`${t.test}: ${test.file}:${test.line}`,
		...(test.error?.message ? [`${t.error}:`, ...shown] : [])
	].join('\n');
}
