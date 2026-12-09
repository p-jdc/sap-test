// The quality check in words: what it is, and for each level of a finding what a person who runs
// the tests should do with it. The words are in the catalogue (i18n/en.ts, `quality`).
import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';
import type { Issue } from './types.js';

type Level = Issue['severity'];

const LEVELS: { level: Level; design: string }[] = [
	{ level: 'error', design: 'Negative' },
	{ level: 'warning', design: 'Critical' },
	{ level: 'info', design: 'Information' }
];

/** The levels, most serious first, with their tag's design, name and what each asks of a person. */
export function qualityLevels(
	lang: Lang = 'en'
): { level: Level; label: string; design: string; what: string }[] {
	const t = texts(lang).quality;
	return LEVELS.map(({ level, design }) => ({
		level,
		design,
		label: t.label[level] ?? level,
		what: t.what[level] ?? ''
	}));
}

export const QUALITY_LEVELS = qualityLevels();

/** What stands before a finding's message for a person who does not maintain the test. */
export const qualityLead = (level: Level, lang: Lang = 'en'): string =>
	texts(lang).quality.lead[level] ?? level;

/** What a level means, as the tooltip of its tag. */
export const qualityHint = (level: Level, lang: Lang = 'en'): string =>
	texts(lang).quality.what[level] ?? '';

/**
 * A test's findings counted by level, most serious first ("1 problem, 2 tips"), with the most
 * serious level and what it asks of the person.
 */
export function qualitySummary(
	issues: Pick<Issue, 'severity'>[],
	lang: Lang = 'en'
): { counts: string; worst: Level; what: string } | undefined {
	const found = qualityLevels(lang).flatMap((l) => {
		const n = issues.filter((i) => i.severity === l.level).length;
		return n ? [{ ...l, n }] : [];
	});
	const worst = found[0];
	if (!worst) return undefined;
	return {
		counts: found.map((l) => texts(lang).quality.count(l.level, l.n)).join(', '),
		worst: worst.level,
		what: worst.what
	};
}
