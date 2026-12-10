import { command, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { recordActivity } from '#lib/server/auth/access.js';
import { NewFaultRuleSchema } from '#lib/shared/mfs.js';
import {
	changeFaultRules,
	clearFaultRules as clearRules,
	listScenarios,
	listSetups,
	mfsAction,
	mfsStatus,
	SETUP_NAME,
	startEmulator,
	stopEmulator,
	watchMfs
} from '#lib/server/mfs.js';

const huNumber = z
	.string()
	.regex(/^[A-Za-z0-9-]{1,20}$/, 'HU numbers have up to 20 letters, digits or dashes');
/** A PLC, device or point id. */
const objectId = z.string().regex(/^[A-Za-z0-9-]{1,20}$/);

/**
 * Runs an action against the Mock PLC and notes it in the activity log; its refusal (unknown HU, wrong state,
 * …) reaches the page as a 409. Everyone who is signed in may, also on a Mock PLC that runs elsewhere
 * (MFS_EMULATOR_URL) or in mode `ewm`, connected to a real EWM: that is what it is tested with. The log says who.
 */
async function act(what: string, path: string, body: unknown) {
	try {
		await mfsAction(path, body);
	} catch (e) {
		error(409, e instanceof Error ? e.message : String(e));
	}
	await recordActivity(`Mock PLC: ${what}`, JSON.stringify(body).slice(0, 300));
}

export const getMfsSetups = query(() => listSetups());

export const getMfsScenarios = query(() => listScenarios());

export const watchMfsLive = query.live(() => watchMfs());

export const startMfs = command(
	z.object({
		setup: z.string().regex(SETUP_NAME),
		mode: z.enum(['ewm', 'demo']),
		speed: z.number().min(0.1).max(100),
		scenario: z.string().regex(SETUP_NAME).optional()
	}),
	async (input) => {
		const before = mfsStatus().startedAt;
		try {
			await startEmulator(input);
		} catch (e) {
			// Running all the same when only its scenario did not start: the start is noted either way.
			const now = mfsStatus();
			if (now.running && !now.external && now.startedAt !== before)
				await recordActivity('Mock PLC: started', `${input.setup}, ${input.mode}`);
			error(409, e instanceof Error ? e.message : String(e));
		}
		await recordActivity('Mock PLC: started', `${input.setup}, ${input.mode}`);
	}
);

export const stopMfs = command(async () => {
	const stopped = stopEmulator();
	if (stopped) await recordActivity('Mock PLC: stopped');
	return { stopped };
});

export const enterHu = command(
	z.object({
		hu: huNumber,
		idPoint: z.enum(['OK', 'NORD', 'CONT', 'WGHT']),
		binOccupied: z.boolean()
	}),
	({ hu, idPoint, binOccupied }) =>
		act('entered an HU', '/hus', {
			hu,
			script: { idPoint, ...(binOccupied ? { binOccupied } : {}) }
		})
);

export const setDeviceStatus = command(
	z.object({ id: objectId, status: z.enum(['UP', 'DOWN']) }),
	({ id, status }) =>
		act(`set device ${id}`, `/devices/${encodeURIComponent(id)}/status`, { status })
);

export const setPlcFaults = command(
	z.object({
		plc: objectId,
		dropAcks: z.number().int().min(0).max(10).optional(),
		stopLife: z.boolean().optional(),
		disconnect: z.boolean().optional()
	}),
	({ plc, ...faults }) =>
		act(`set faults of PLC ${plc}`, `/plcs/${encodeURIComponent(plc)}/faults`, faults)
);

/** Changes the fault rules of a PLC and notes it; the Mock PLC's refusal reaches the page as a 409. */
async function changeRules(
	what: string,
	plc: string,
	detail: unknown,
	change: () => Promise<void>
) {
	try {
		await change();
	} catch (e) {
		error(409, e instanceof Error ? e.message : String(e));
	}
	await recordActivity(`Mock PLC: ${what} of PLC ${plc}`, JSON.stringify(detail).slice(0, 300));
}

/** Adds a rule for the telegrams a PLC sends: drop, delay, send twice or change the next one(s) of a type. */
export const addFaultRule = command(
	z.object({ plc: objectId, rule: NewFaultRuleSchema }),
	// The Mock PLC gives the rule its id; one sent along is not taken over.
	({ plc, rule: { id: _, ...rule } }) =>
		changeRules('added a fault rule', plc, rule, () =>
			changeFaultRules(plc, (rules) => [...rules, rule])
		)
);

/** Takes back the rule with this id, as the Mock PLC named it. Used up already is fine. */
export const removeFaultRule = command(
	z.object({ plc: objectId, id: z.number().int().positive() }),
	({ plc, id }) =>
		changeRules('removed a fault rule', plc, { id }, () =>
			changeFaultRules(plc, (rules) => rules.filter((rule) => rule.id !== id))
		)
);

export const clearFaultRules = command(z.object({ plc: objectId }), ({ plc }) =>
	changeRules('removed all fault rules', plc, {}, () => clearRules(plc))
);

/** Demo only: what a warehouse clerk would trigger in EWM. */
export const ewmRetrieve = command(z.object({ hu: huNumber, to: objectId }), ({ hu, to }) =>
	act(`simulated EWM retrieves HU ${hu}`, `/ewm/hus/${encodeURIComponent(hu)}/retrieve`, { to })
);

/** Demo only: picking at the pick point is done. */
export const ewmPicked = command(z.object({ hu: huNumber }), ({ hu }) =>
	act(`simulated EWM picked HU ${hu}`, `/ewm/hus/${encodeURIComponent(hu)}/picked`, {})
);

/**
 * Starts a scenario on the running Mock PLC. `hus` gives its HUs their numbers: needed against a real EWM, which
 * must know an HU before it arrives.
 */
export const startScenario = command(
	z.object({
		name: z.string().regex(SETUP_NAME),
		hus: z.record(z.string().regex(/^[A-Z][A-Z0-9]{0,3}$/), huNumber).optional()
	}),
	({ name, hus }) => act('started a scenario', '/scenario/start', { name, ...(hus ? { hus } : {}) })
);

export const pauseScenario = command(() => act('paused the scenario', '/scenario/pause', {}));
export const resumeScenario = command(() => act('resumed the scenario', '/scenario/resume', {}));
export const stopScenario = command(() => act('stopped the scenario', '/scenario/stop', {}));
/** Stops a scenario this app did not start (or lost the run token of): the Mock PLC's way out. */
export const forceStopScenario = command(() =>
	act('stopped a scenario it did not start', '/scenario/stop', { force: true })
);
