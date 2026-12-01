import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity, requireAdmin } from '#lib/server/auth/access.js';
import { checkAi } from '#lib/server/ai/check.js';
import { aiStatus } from '#lib/server/ai/settings.js';
import { aiSwitch, setAiSwitch } from '#lib/server/ai/switches.js';
import { activeHealing, stopHealing } from '#lib/server/healer.js';
import { activePlanning, stopPlanning } from '#lib/server/planner.js';
import { getHealer } from './healer.remote.js';
import { getPlanner } from './planner.remote.js';

/** Which provider the app uses and what it still needs. Names only, never a value. */
export const getAiStatus = query(() => aiStatus());

/** One short request to the provider. Admins only: every call is billed. */
export const checkAiConnection = command(async () => {
	requireAdmin();
	const result = await checkAi();
	await recordActivity('Checked the AI connection', result.ok ? 'answered' : 'failed');
	return result;
});

/** Whether the planner and the healer are on, and whether that is fixed where the app is started. */
export const getAiSwitches = query(() => ({
	planner: aiSwitch('planner'),
	generator: aiSwitch('generator'),
	healer: aiSwitch('healer')
}));

/**
 * Admins only, with sign-in on: an assistant that is on sends what the SAP screens show to the AI
 * provider. Turning one off also stops the session it is working on.
 */
export const switchAi = command(
	z.object({ name: z.enum(['planner', 'generator', 'healer']), on: z.boolean() }),
	async ({ name, on }) => {
		requireAdmin();
		const problem = setAiSwitch(name, on);
		if (problem) error(409, problem);
		// Off means off now: a session that is working stops, and no longer sends screens.
		let stopped = false;
		if (!on && name !== 'healer') {
			// The planner and the generator share one kind of session.
			const session = activePlanning();
			stopped =
				session !== null &&
				session.kind === (name === 'planner' ? 'plan' : 'write') &&
				stopPlanning(session.id);
		} else if (!on) {
			const healing = activeHealing();
			stopped = healing !== null && stopHealing(healing.runId, healing.testId);
		}
		await recordActivity(
			`Turned the ${name} ${on ? 'on' : 'off'}`,
			stopped ? 'and stopped its session' : undefined
		);
		await Promise.all([getAiSwitches().refresh(), getPlanner().refresh(), getHealer().refresh()]);
	}
);
