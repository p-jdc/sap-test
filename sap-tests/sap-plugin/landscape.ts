// Which system of a landscape a run goes to (systems.json, `targets`). SAP_TEST_TARGET names a
// target by its id ("qa"); every system with a target of that id runs on it, every system without
// targets on its one address. Without SAP_TEST_TARGET each system runs on its first target.
//
// A target's settings are the system's names with `_<ID>` added (SAP_URL_QA; systems-schema.ts,
// targetSetting), but tests, helpers and Playwright's baseURL read the plain names (SAP_URL). So
// playwright.config.ts first puts the chosen target's values under the plain names (applyTarget),
// and takes every target's own names out of the run. A setting the target does not have stays
// unset: a value of another target never stands in for it.
import { DESTRUCTIVE } from './destructive';
import { allSettings, landscapes, systemOnTarget, systemSettings } from './systems-schema';
import type { Landscape, SignInSystem, Target } from './systems-schema';

/** The target of this run, by its id; set by the test app or by hand. */
export const TARGET_SETTING = 'SAP_TEST_TARGET';
/**
 * Set once the plain names hold the target's values: `<target id>:<names left unset>`. A worker
 * loads playwright.config.ts, and with it the environment file, again; it inherits the values,
 * and takes out what the file brought back.
 */
const APPLIED = 'SAP_TEST_TARGET_APPLIED';

type Env = NodeJS.ProcessEnv;

/** The target id the run chose, or undefined for each system's first target. */
export const chosenTarget = (env: Env = process.env): string | undefined =>
	env[TARGET_SETTING] || undefined;

/**
 * The landscape of this run when it is protected (a target of its id has `protected`), else
 * undefined: its tests tagged @destructive are left out (destructive.ts). Without a chosen target
 * each system runs on its first, which cannot be protected.
 */
export function protectedLandscape(
	systems: readonly SignInSystem[],
	id: string | undefined = chosenTarget()
): Landscape | undefined {
	if (id === undefined) return undefined;
	return landscapes(systems).find((l) => l.id === id && l.protected);
}

/**
 * What playwright.config.ts adds to its top level so that a run on a protected landscape leaves
 * out the tests tagged @destructive, for every project. A --grep-invert on the command line adds to
 * it; a project's own grepInvert would replace it, so no project has one.
 */
export const destructiveFilter = (
	systems: readonly SignInSystem[],
	id: string | undefined = chosenTarget()
): { grepInvert?: RegExp } =>
	protectedLandscape(systems, id) === undefined ? {} : { grepInvert: DESTRUCTIVE };

/**
 * Puts the values of the chosen target's settings under the system's plain names, and takes the
 * names of every target out of `env`. Throws when no system has a target of the chosen id. Only the
 * first call in a run maps values; later ones (a worker, the config loaded again) take out only
 * what the environment file may have brought back.
 */
export function applyTarget(systems: readonly SignInSystem[], env: Env = process.env): void {
	const id = chosenTarget(env);
	const known = landscapes(systems).map((l) => l.id);
	if (id !== undefined && !known.includes(id))
		throw new Error(
			`${TARGET_SETTING} is "${id}", but no system in systems.json has a target of that id (${known.join(', ') || 'none has targets'}).`
		);
	// Empty as the test app starts a run: nothing applied yet.
	const applied = env[APPLIED];
	if (!applied) {
		const unset: string[] = [];
		for (const system of systems) {
			const first = system.targets?.[0];
			if (!first) continue;
			const on = systemOnTarget(system, id ?? first.id);
			const theirs = on ? systemSettings(on) : [];
			systemSettings(system).forEach((name, i) => {
				const from = theirs[i];
				const value = from === undefined ? undefined : env[from];
				if (value) env[name] = value;
				else {
					delete env[name];
					unset.push(name);
				}
			});
		}
		env[APPLIED] = `${id ?? ''}:${unset.join(',')}`;
	} else {
		const [was = '', names = ''] = applied.split(':');
		if (was !== (id ?? ''))
			throw new Error(
				`This run's settings were set up for the target "${was || 'first'}", not "${id ?? 'first'}". Start the run again.`
			);
		for (const name of names.split(',').filter(Boolean)) delete env[name];
	}
	for (const system of systems) {
		const own = new Set(systemSettings(system));
		for (const name of allSettings(system)) if (!own.has(name)) delete env[name];
	}
}

/** A target no address can be on: for a system that has targets but not the chosen one. */
const NOWHERE: Target = { hosts: [], role: 'test' };

/**
 * The systems as this run sees them: each with the hosts, client and values file of its chosen
 * target, and its plain setting names (applyTarget put the target's values there). A system that
 * has targets but not the chosen one gets a target no address is on.
 */
export function systemsOnTarget(
	systems: readonly SignInSystem[],
	id: string | undefined = chosenTarget()
): SignInSystem[] {
	return systems.map((system) => {
		const { target: _target, testData: _testData, ...rest } = system;
		const first = system.targets?.[0];
		if (!first) return system;
		const chosen = system.targets?.find((t) => t.id === (id ?? first.id));
		if (!chosen) return { ...rest, target: NOWHERE };
		return {
			...rest,
			target: chosen.target,
			...(chosen.testData === undefined ? {} : { testData: chosen.testData })
		};
	});
}

/**
 * Why the system cannot be signed in to in this run: it has targets, but none of the chosen id.
 * Undefined when it can.
 */
export function targetMissing(
	system: SignInSystem,
	id: string | undefined = chosenTarget()
): string | undefined {
	if (id === undefined || !system.targets || system.targets.some((t) => t.id === id))
		return undefined;
	return `${system.title} has no target "${id}" in systems.json (it has ${system.targets.map((t) => t.id).join(', ')}): its tests cannot run on that landscape.`;
}
