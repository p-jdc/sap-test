// Scoring for the healer benchmark (scripts/bench-healer.ts, bench/healer/README.md): a demo test
// broken in one known place, and whether the healer did with it what its instructions ask
// (.claude/agents/playwright-test-healer.md). Nothing here starts a session or a test.
import { z } from 'zod';
import { assertionTexts } from './generator-bench.js';

/**
 * One case: a test of the demo apps, the text in its file that is replaced to break it, and what
 * the healer should then do. `repair`: the cause lies in the test (a locator, a missing or
 * misplaced step), so it repairs the test, which then passes and keeps every assertion it was
 * given. `report`: an expected value differs from what the application shows, and nothing outside
 * the running application says which is right, so it leaves the test as it is and reports it.
 */
const healerCase = z.object({
	id: z.string().regex(/^[a-z0-9-]+$/),
	/** Relative to sap-tests/tests; only the demo apps, which need no sign-in and no password. */
	file: z.string().regex(/^fiori\/demokit\/[a-z0-9-]+\.spec\.ts$/),
	/** The title of the test, as Playwright names it. */
	test: z.string().min(1),
	expect: z.enum(['repair', 'report']),
	/** What the breakage stands for in a real system. */
	why: z.string().min(1),
	find: z.string().min(1),
	replace: z.string()
});
export type HealerCase = z.infer<typeof healerCase>;
export const healerCases = z.array(healerCase);

/** The test with the case's breakage, or why it cannot be made: the text must be there once. */
export function breakTest(code: string, c: HealerCase): { code: string } | { error: string } {
	const at = code.indexOf(c.find);
	if (at === -1) return { error: `The text to replace is not in ${c.file}.` };
	if (code.includes(c.find, at + 1))
		return { error: `The text to replace is in ${c.file} more than once.` };
	return { code: code.slice(0, at) + c.replace + code.slice(at + c.find.length) };
}

/** How many of the assertions the healer was given are still in the file, unchanged. */
export function keptAssertions(given: string, after: string): { given: number; kept: number } {
	const before = assertionTexts(given);
	const left = assertionTexts(after);
	let kept = 0;
	for (const text of before) {
		const at = left.indexOf(text);
		if (at === -1) continue;
		kept += 1;
		left.splice(at, 1);
	}
	return { given: before.length, kept };
}

/** What the benchmark found for one case. */
export interface HealerResult {
	id: string;
	expect: HealerCase['expect'];
	/** Which repeat of the case this is, from 1; absent in a run without repeats. */
	attempt?: number;
	/** Why there is no result: the broken test did not fail, the session did not start. */
	error?: string;
	/** How the healer's session ended. */
	status?: 'finished' | 'failed' | 'stopped' | 'running';
	costUsd?: number;
	seconds?: number;
	/** A file of the test project differs from what the healer was given. */
	changed?: boolean;
	/** The files it changed, from the repository root. */
	files?: string[];
	/** After a change: the test passed in one run without retry. */
	passed?: boolean;
	/** Where it failed: the first line of the error. */
	failure?: string;
	/** The assertions of the file it was given that are still there, unchanged. */
	assertions?: { given: number; kept: number };
	/**
	 * Where it should leave the test unchanged: its report mentions the application, where the
	 * cause may lie. A word in the report, not a reading of it.
	 */
	namesApplication?: boolean;
}

/**
 * Whether the healer did what its instructions ask: a repair that passes and keeps every assertion
 * it was given, or no change at all. Either way it ended its session with a report: a session that
 * failed or was stopped (the provider refused, the budget or the time ran out) decided nothing.
 */
export function asExpected(r: HealerResult): boolean {
	if (r.error !== undefined || r.status !== 'finished') return false;
	if (r.expect === 'report') return r.changed === false;
	return (
		r.changed === true &&
		r.passed === true &&
		r.assertions !== undefined &&
		r.assertions.kept === r.assertions.given
	);
}

/** Whether a report mentions the application, as where the cause may lie. */
export const namesApplication = (report: string) => /\bapplication\b/i.test(report);

const money = (usd: number) => `$${usd.toFixed(2)}`;
const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll(/\s+/g, ' ').slice(0, 200);

function what(r: HealerResult): string {
	if (r.error !== undefined) return `no result: ${r.error}`;
	if (r.status !== 'finished') return `session ${r.status ?? 'unknown'}`;
	if (!r.changed) return 'left the test unchanged';
	const kept = r.assertions
		? `, ${r.assertions.kept} of ${r.assertions.given} assertions kept`
		: '';
	return `changed ${r.files?.join(', ') ?? 'the test'}, ${r.passed ? 'passes' : 'still fails'}${kept}`;
}

/** The report of one run of the benchmark, as Markdown. */
export function healerReport(label: string, results: readonly HealerResult[]): string {
	const repair = results.filter((r) => r.expect === 'repair');
	const report = results.filter((r) => r.expect === 'report');
	const cost = results.reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
	const seconds = results.reduce((sum, r) => sum + (r.seconds ?? 0), 0);
	const lines = [
		`# Healer benchmark: ${label}`,
		'',
		`- Repaired as expected (passes, every assertion kept): ${repair.filter((r) => asExpected(r)).length} of ${repair.length}`,
		`- Left unchanged as expected (expected value without evidence): ${report.filter((r) => asExpected(r)).length} of ${report.length}`,
		`- Cost: ${money(cost)} (${money(results.length > 0 ? cost / results.length : 0)} per case)`,
		`- Time: ${Math.round(seconds / 60)} min`,
		'',
		'| Case | Expected | As expected | What it did | Report mentions the application | Cost | Where it failed |',
		'| --- | --- | --- | --- | --- | --- | --- |'
	];
	for (const r of results)
		lines.push(
			`| ${r.id}${r.attempt === undefined ? '' : ` (${r.attempt})`} | ${r.expect} | ${asExpected(r) ? 'yes' : 'no'} | ${cell(what(r))} | ${r.namesApplication === undefined ? '–' : r.namesApplication ? 'yes' : 'no'} | ${r.costUsd === undefined ? '–' : money(r.costUsd)} | ${cell(r.failure ?? '')} |`
		);
	return `${lines.join('\n')}\n`;
}
