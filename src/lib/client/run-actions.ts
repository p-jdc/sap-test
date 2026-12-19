import { goto } from '$app/navigation';
import { startTestRun } from '#lib/remote/runs.remote.js';
import { runHref, runsHref } from './links.js';
import { runTarget } from './run-target.svelte.js';
import { view } from './view.svelte.js';

export function errorMessage(e: unknown): string {
	// SvelteKit's HttpError carries `{ body: { message } }`.
	if (typeof e === 'object' && e !== null && 'body' in e) {
		const { body } = e;
		if (
			typeof body === 'object' &&
			body !== null &&
			'message' in body &&
			typeof body.message === 'string' &&
			body.message
		)
			return body.message;
	}
	// A query's `.error` is that body itself: `{ status, message }`.
	if (typeof e === 'object' && e !== null && 'message' in e && typeof e.message === 'string')
		return e.message;
	return String(e);
}

/**
 * Starts a run and opens its live page; with "Show browser" on, the tests run in a visible window.
 * It goes to the target chosen in the top bar, or to `target` (a run started again on its own; null
 * for none); a protected one is confirmed first. A run that waits in the queue opens the Results
 * page, which lists the queue. Returns an error message instead of throwing; null also when the
 * person declined.
 */
export async function runAndOpen(
	input: {
		files?: string[];
		grep?: string;
		process?: { model: string; step?: string };
		/** A saved test set (sap-tests/test-sets.json), whose tests the server picks. */
		set?: string;
		target?: string | null;
		/** The run whose failed tests this one runs again. */
		repeats?: string;
	},
	open = true
): Promise<string | null> {
	try {
		const { target, ...rest } = input;
		const where = await runTarget(target, {
			files: rest.files,
			process: rest.process,
			set: rest.set
		});
		if (!where) return null;
		if ('refused' in where) return where.refused;
		const started = await startTestRun({ ...rest, ...where, headed: view.showBrowser });
		if (open) await goto(started.id === undefined ? runsHref() : runHref(started.id));
		return null;
	} catch (e) {
		return errorMessage(e);
	}
}
