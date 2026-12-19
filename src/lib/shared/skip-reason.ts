// Why a skipped test did not run, from what the app knows: the reason the test itself gave, a
// sign-in that failed, and which system the test starts signed in to.
import {
	NOT_READY,
	PREFLIGHT_PROBLEMS,
	type PreflightProblem
} from '../../../sap-tests/sap-plugin/preflight-problems.ts';
import { isSignOut, SURFACE_LABEL } from './format.js';
import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';
import type { EnvStatus, RunTest, SignInSystemInfo, SkipNote, SpecFile } from './types.js';

export type SkipWhy =
	/** A system's connection was not set up when the test ran. */
	| { why: 'system'; system: string; settings: string[] }
	/** Settings that belong to no system were missing (a mock's address, for example). */
	| { why: 'settings'; settings: string[] }
	/** Signing in failed, so the tests that start signed in did not run. */
	| { why: 'signIn'; system?: string }
	/** `test.fixme`: brought in or written, its steps still to be filled in. */
	| { why: 'notReady'; reason?: string }
	/** The system's test data has no value for what the test asks for. */
	| { why: 'testData'; entry?: string }
	/** The test data's value no longer holds in the system (the environment preflight, #148). */
	| { why: 'environment'; entry: string; problem: PreflightProblem }
	/** No Mock PLC to talk to. */
	| { why: 'mockPlc' }
	/** The test gave a reason the app has no better words for. */
	| { why: 'other'; reason: string }
	/** Nothing was recorded; the system the test needs is not set up now, which is the likely cause. */
	| { why: 'likelySystem'; system: string }
	| { why: 'unknown' };

export interface SkipContext {
	/** The systems of sap-tests/systems.json. */
	systems: Pick<SignInSystemInfo, 'id' | 'title' | 'env'>[];
	/** The sign-ins of the run, to see which failed. */
	tests: Pick<RunTest, 'setup' | 'status' | 'title'>[];
	/** The system the test's file starts signed in to, if any. */
	system?: { id: string; title: string };
	/** Whether a setting has a value now; asked only when the run recorded no reason. */
	isSet?: (setting: string) => boolean;
}

/** What the pages know about the test in `file` of a run, for `skipWhy`. */
export function skipContext(
	file: string,
	known: {
		specs?: Pick<SpecFile, 'file' | 'system' | 'systemTitle'>[];
		env?: Pick<EnvStatus, 'systems' | 'vars'>;
		tests?: SkipContext['tests'];
	}
): SkipContext {
	const spec = known.specs?.find((f) => f.file === file);
	const vars = known.env?.vars;
	return {
		systems: known.env?.systems ?? [],
		tests: known.tests ?? [],
		...(spec?.system
			? { system: { id: spec.system, title: spec.systemTitle ?? spec.system } }
			: {}),
		...(vars ? { isSet: (name) => vars.find((v) => v.name === name)?.set ?? false } : {})
	};
}

/** The settings of the connection the API tests use start with this (Settings, "SAP services (API)"). */
const API_SETTINGS = 'SAP_API_';
const MISSING = /^missing env: (.+)$/;
const TEST_DATA = /^(?:no )?test data "([^"]+)"/;
/** sap-tests/sap-plugin/preflight-problems.ts, `notReadyReason`. */
const NOT_READY_DATA = new RegExp(`^${NOT_READY}: test data "([^"]+)" \\(([A-Za-z]+)\\)`);
const isProblem = (code: string): code is PreflightProblem =>
	Object.hasOwn(PREFLIGHT_PROBLEMS, code);

/** The titles of the systems whose sign-in failed in this run ("sign in to <title>"). */
function failedSignIns(ctx: SkipContext): { any: boolean; titles: string[] } {
	const failed = ctx.tests.filter(
		(t) => t.setup && !isSignOut(t) && (t.status === 'failed' || t.status === 'timedOut')
	);
	const titles = ctx.systems
		.filter((s) => failed.some((t) => t.title === `sign in to ${s.title}`))
		.map((s) => s.title);
	return { any: failed.length > 0, titles };
}

function fromNote(note: SkipNote, ctx: SkipContext): SkipWhy {
	const reason = note.reason?.trim();
	if (note.kind === 'fixme') return { why: 'notReady', ...(reason ? { reason } : {}) };
	if (!reason) return { why: 'unknown' };
	const missing = MISSING.exec(reason)?.[1]
		?.split(',')
		.map((name) => name.trim())
		.filter(Boolean);
	if (missing?.length) {
		// The system all of them belong to; the test's own system first, when two share a setting.
		const owns = (s: SkipContext['systems'][number]) => {
			const own: string[] = Object.values(s.env);
			return missing.every((name) => own.includes(name));
		};
		const system =
			ctx.systems.find((s) => s.id === ctx.system?.id && owns(s)) ?? ctx.systems.find(owns);
		if (system) return { why: 'system', system: system.title, settings: missing };
		// The connection the API tests call has settings, but no sign-in, so it is no system.
		if (missing.every((name) => name.startsWith(API_SETTINGS)))
			return { why: 'system', system: SURFACE_LABEL.api, settings: missing };
		return { why: 'settings', settings: missing };
	}
	const [, changed, problem] = NOT_READY_DATA.exec(reason) ?? [];
	if (changed && problem && isProblem(problem))
		return { why: 'environment', entry: changed, problem };
	const entry = TEST_DATA.exec(reason)?.[1];
	if (entry) return { why: 'testData', entry };
	if (reason.startsWith('MFS_EMULATOR_URL is not set')) return { why: 'mockPlc' };
	return { why: 'other', reason };
}

/** Why `test`, skipped in a run, did not run. */
export function skipWhy(test: Pick<RunTest, 'skip'>, ctx: SkipContext): SkipWhy {
	// What the test said about itself is a fact of that run and comes first.
	if (test.skip) {
		const known = fromNote(test.skip, ctx);
		if (known.why !== 'unknown') return known;
	}
	// Playwright does not start the tests of a sign-in that failed, and records nothing for them.
	const signIns = failedSignIns(ctx);
	if (ctx.system && signIns.titles.includes(ctx.system.title))
		return { why: 'signIn', system: ctx.system.title };
	// A run whose sign-in failed leaves the tests it did not start skipped without a reason
	// (runner.ts). Which system this test needed may no longer be known (its file was renamed, the
	// system was), so the failed sign-in stands as the reason, without a name.
	if (signIns.any) return { why: 'signIn' };
	// A run from before reasons were recorded: say what is known now, as a guess.
	const system = ctx.systems.find((s) => s.id === ctx.system?.id);
	const isSet = ctx.isSet;
	if (system && isSet && !Object.values(system.env).every((name) => isSet(name)))
		return { why: 'likelySystem', system: system.title };
	return { why: 'unknown' };
}

/** Whether somebody with access to Settings can clear the reason. */
export function needsSettings(why: SkipWhy): boolean {
	return why.why === 'system' || why.why === 'settings' || why.why === 'likelySystem';
}

/** The reason as a sentence for a person who tests a process. */
export function skipText(why: SkipWhy, lang: Lang = 'en'): string {
	const t = texts(lang).skip;
	// The connection the API tests use goes by its kind of test, in the page's language.
	const system = (title: string) =>
		title === SURFACE_LABEL.api ? (texts(lang).format.surface.api ?? title) : title;
	switch (why.why) {
		case 'system':
			return t.system(system(why.system));
		case 'settings':
			return t.settings(why.settings.join(', '));
		case 'signIn':
			return t.signIn(why.system);
		case 'notReady':
			return t.notReady;
		case 'testData':
			return t.testData(why.entry);
		case 'environment':
			return t.environment(why.entry, texts(lang).preflight[why.problem]);
		case 'mockPlc':
			return t.mockPlc;
		case 'other':
			return t.other(why.reason);
		case 'likelySystem':
			return t.likelySystem(system(why.system));
		case 'unknown':
			break;
	}
	return t.unknown;
}
