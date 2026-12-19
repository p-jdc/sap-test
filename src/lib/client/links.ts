import { resolve } from '$app/paths';

// Every in-app URL goes through resolve() so a configured base path is respected; the return type
// (ResolvedPathname) is what svelte/no-navigation-without-resolve accepts for href and goto.

export const homeHref = () => resolve('/');
/** The Tests page; `show` narrows it to a group (a system or a kind of test), `q` to a search. */
export function testsHref(view: { show?: string | null; q?: string | null } = {}) {
	const params = new URLSearchParams();
	if (view.show) params.set('show', view.show);
	if (view.q) params.set('q', view.q);
	const query = params.toString();
	return resolve(query ? `/tests?${query}` : '/tests');
}
/** The Results page; `set` narrows it to the runs of one saved test set. */
export const runsHref = (set?: string) =>
	resolve(set ? `/runs?set=${encodeURIComponent(set)}` : '/runs');
/** The saved test sets (sap-tests/test-sets.json), one of them, and the editor of a new or one. */
export const setsHref = () => resolve('/sets');
export const setHref = (id: string) => resolve('/sets/[id]', { id });
export const newSetHref = () => resolve('/sets/new');
export const editSetHref = (id: string) => resolve('/sets/[id]/edit', { id });
/**
 * The page for a new test; `way` 'plan' opens it on the AI planner, 'write' on the generator,
 * there with `plan` (a file name in sap-tests/specs) chosen, or showing the session `session`.
 */
export function recorderHref(way?: 'plan' | 'write' | null, plan?: string, session?: string) {
	if (!way) return resolve('/recorder');
	const params = new URLSearchParams({ way });
	if (plan) params.set('plan', plan);
	if (session) params.set('session', session);
	return resolve(`/recorder?${params.toString()}`);
}
export const settingsHref = () => resolve('/settings');
export const signavioHref = () => resolve('/signavio');
/** The Processes page, opened on one imported process when `model` is given. */
export const processesHref = (model?: string) =>
	resolve(model ? `/processes?process=${encodeURIComponent(model)}` : '/processes');
export const idocHref = () => resolve('/idoc');
/** The IDoc editor; `sample` opens it on that sample. */
export const idocSamplesHref = (sample?: string) =>
	resolve(sample ? `/idoc/samples?sample=${encodeURIComponent(sample)}` : '/idoc/samples');

export const runHref = (id: string) => resolve('/runs/[id]', { id });
/** A run's result for people outside the app, to print or save as PDF. */
export const runSummaryHref = (id: string) => resolve('/runs/[id]/summary', { id });

export const flowHref = (key: string, run?: string | null) =>
	resolve(`/flow?key=${encodeURIComponent(key)}${run ? `&run=${encodeURIComponent(run)}` : ''}`);

/** A file inside a run directory (report, screenshot, video, trace), served by routes/runs/[id]/files. */
export const runFileHref = (id: string, path: string) =>
	resolve('/runs/[id]/files/[...path]', { id, path });

/** Playwright's HTML report of a run, opened on one test case when `testId` is given. */
export function reportHref(id: string, testId?: string) {
	if (!testId) return runFileHref(id, 'report/index.html');
	const hash = `?testId=${encodeURIComponent(testId)}`;
	return resolve(`/runs/[id]/files/[...path]#${hash}`, { id, path: 'report/index.html' });
}

/** The HTML report's trace viewer, pointed at one trace.zip of the run. */
export const traceHref = (id: string, tracePath: string) =>
	resolve(
		`/runs/[id]/files/[...path]?trace=${encodeURIComponent(`${location.origin}${runFileHref(id, tracePath)}`)}`,
		{ id, path: 'report/trace/index.html' }
	);

export const octaneHref = () => resolve('/octane');
export const uftHref = () => resolve('/uft');
export const workflowsHref = () => resolve('/workflows');
/** One workflow, with its steps and its approvals. */
export const workflowHref = (id: string) => resolve('/workflows/[id]', { id });
