// The quality check in words: what it is, and for each level of a finding what a person who runs
// the tests should do with it.
import type { Issue } from './types.js';

type Level = Issue['severity'];

export const QUALITY_INTRO =
	'The app reads how each test is written and looks for habits that make tests break or prove little. It says nothing about SAP, and nothing about whether the test passed.';

export const QUALITY_LEVELS: { level: Level; label: string; design: string; what: string }[] = [
	{
		level: 'error',
		label: 'Problem',
		design: 'Negative',
		what: 'The test is likely to break, or may pass without proving anything. Pass it on to whoever maintains the test before you rely on its result.'
	},
	{
		level: 'warning',
		label: 'Warning',
		design: 'Critical',
		what: 'The test works, but something in it tends to cause trouble later. You can run it; mention it to whoever maintains the test.'
	},
	{
		level: 'info',
		label: 'Tip',
		design: 'Information',
		what: 'A suggestion that would make the test sturdier. You can ignore it.'
	}
];

export const QUALITY_NONE = 'The check found nothing to improve.';

const LEAD: Record<Level, string> = {
	error: 'Problem to pass on to whoever maintains this test',
	warning: 'Warning for whoever maintains this test; you can still run it',
	info: 'Tip for whoever maintains this test; you can ignore it'
};

/** What stands before a finding's message for a person who does not maintain the test. */
export const qualityLead = (level: Level): string => LEAD[level];

/** What a level means, as the tooltip of its tag. */
export const qualityHint = (level: Level): string =>
	QUALITY_LEVELS.find((l) => l.level === level)?.what ?? '';

const WORD: Record<Level, string> = { error: 'problem', warning: 'warning', info: 'tip' };

/**
 * A test's findings counted by level, most serious first ("1 problem, 2 tips"), with the most
 * serious level and what it asks of the person.
 */
export function qualitySummary(
	issues: Pick<Issue, 'severity'>[]
): { counts: string; worst: Level; what: string } | undefined {
	const found = QUALITY_LEVELS.flatMap((l) => {
		const n = issues.filter((i) => i.severity === l.level).length;
		return n ? [{ ...l, n }] : [];
	});
	const worst = found[0];
	if (!worst) return undefined;
	return {
		counts: found.map((l) => `${l.n} ${WORD[l.level]}${l.n === 1 ? '' : 's'}`).join(', '),
		worst: worst.level,
		what: worst.what
	};
}
