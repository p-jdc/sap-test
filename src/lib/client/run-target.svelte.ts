// The landscape a run goes to (systems.json, `targets`) and the question a protected one asks
// first. The question is answered in the dialog the layout shows (RunTargetConfirm.svelte).
import { getLandscapes } from '#lib/remote/runs.remote.js';
import type { LandscapeInfo } from '#lib/shared/types.js';
import { view } from './view.svelte.js';

/** The protected landscape a run waits to be confirmed for, and how the answer gets back. */
export const confirming = $state<{
	asked: { title: string; answer: (ok: boolean) => void } | null;
}>({ asked: null });

function confirmRun(title: string): Promise<boolean> {
	// A question still open (a second start meanwhile) counts as declined.
	confirming.asked?.answer(false);
	return new Promise((resolve) => {
		confirming.asked = {
			title,
			answer: (ok) => {
				confirming.asked = null;
				resolve(ok);
			}
		};
	});
}

/**
 * The landscape chosen in the top bar, as long as the systems still have it; else the first one,
 * or none when no system has targets.
 */
export const chosenLandscape = (all: readonly LandscapeInfo[]): LandscapeInfo | undefined =>
	all.find((l) => l.id === view.target) ?? all[0];

/**
 * What a start sends about its target: `target` the run's own (a run started again), null for
 * none, undefined for the one chosen in the top bar. Null when the person declined a run on a
 * protected target.
 */
export async function runTarget(
	target?: string | null
): Promise<{ target?: string; confirmed?: boolean } | null> {
	if (target === null) return {};
	const all = await getLandscapes();
	const landscape = target === undefined ? chosenLandscape(all) : all.find((l) => l.id === target);
	// A run's own target that systems.json no longer has: sent as it is, so the server says so
	// instead of the run going elsewhere.
	if (!landscape) return target === undefined ? {} : { target };
	if (!landscape.protected) return { target: landscape.id };
	return (await confirmRun(landscape.title)) ? { target: landscape.id, confirmed: true } : null;
}
