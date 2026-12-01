// The run the healer is working on, for the retention rules: they leave its files alone until the
// session ends. A module of its own, since the healer itself depends on the run store.
let current: string | null = null;

export function setHealingRun(runId: string | null) {
	current = runId;
}

export const healingRun = () => current;

// The flow the planner is exploring (planner.ts), for the healer and the runs: one AI session at a
// time, and none beside a run. Here for the same reason: the planner depends on the healer.
// The generator (writing tests from a plan) is a session of the same kind and holds the same lock.
let plan: { flow: string; writing: boolean } | null = null;

export function setPlanning(flow: string | null, writing = false) {
	plan = flow === null ? null : { flow, writing };
}

/** Why nothing else may use the browser now, if the planner or the generator is working. */
export const planningBlock = () =>
	plan === null
		? undefined
		: plan.writing
			? 'The generator is writing tests in an application. Wait or stop it first.'
			: 'The planner is exploring an application. Wait or stop it first.';
