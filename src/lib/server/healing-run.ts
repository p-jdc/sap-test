// The run the healer is working on, for the retention rules: they leave its files alone until the
// session ends. A module of its own, since the healer itself depends on the run store.
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { processState } from './process-state.js';

// Kept for the process (process-state.ts), like the sessions they describe.
const held = processState(
	'healing-run',
	(): { run: string | null; plan: { flow: string; writing: boolean } | null } => ({
		run: null,
		plan: null
	})
);

export function setHealingRun(runId: string | null) {
	held.run = runId;
}

export const healingRun = () => held.run;

// The flow the planner is exploring (planner.ts), for the healer and the runs: one AI session at a
// time, and none beside a run. Here for the same reason: the planner depends on the healer.
// The generator (writing tests from a plan) is a session of the same kind and holds the same lock.
export function setPlanning(flow: string | null, writing = false) {
	held.plan = flow === null ? null : { flow, writing };
}

/** Why nothing else may use the browser now, if the planner or the generator is working. */
export const planningBlock = () =>
	held.plan === null
		? undefined
		: held.plan.writing
			? texts(requestLang()).server.assistant.generatorBusy
			: texts(requestLang()).server.assistant.plannerBusy;
