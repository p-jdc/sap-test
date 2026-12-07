import type { LocatorKind, Recorder, Surface } from './types';

export function duration(ms: number | undefined): string {
	if (ms === undefined) return '–';
	if (ms < 1000) return `${Math.round(ms)} ms`;
	const s = ms / 1000;
	return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

/**
 * True for the sign-out after a system's tests, which Playwright runs as a test like the sign-in
 * (`setup`) and which is told apart by its title: sap-tests/setup/sign-out.setup.ts names it
 * "sign out of <system>". Its result says nothing about signing in or about the tests.
 */
export function isSignOut(test: { setup?: boolean; title: string }): boolean {
	return test.setup === true && test.title.startsWith('sign out of ');
}

export function when(iso: string | undefined): string {
	return iso ? new Date(iso).toLocaleString() : '–';
}

/** Keyed by TestStatus | RunStatus | StepStatus values. */
const DESIGNS = new Map<string, string>([
	['passed', 'Positive'],
	['failed', 'Negative'],
	['timedOut', 'Negative'],
	['error', 'Negative'],
	['interrupted', 'Critical'],
	['running', 'Information']
]);

const STATUS_LABELS = new Map<string, string>([
	['passed', 'Passed'],
	['failed', 'Failed'],
	['timedOut', 'Took too long'],
	['error', 'Could not run'],
	['interrupted', 'Stopped'],
	['running', 'Running'],
	['skipped', 'Skipped'],
	['pending', 'Waiting']
]);

/** A status in words for people; a missing status means the test has never been run. */
export function statusLabel(status: string | undefined): string {
	return status ? (STATUS_LABELS.get(status) ?? status) : 'Not run yet';
}

/** `fiori/create-order.spec.ts` → `Create order`: a spec file's name without path and code suffixes. */
export function specName(file: string): string {
	const base = (file.split('/').at(-1) ?? file).replace(/\.(spec|test)\.[cm]?[jt]s$/, '');
	const text = base.replaceAll(/[._-]+/g, ' ').trim();
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a run covered, in words. Its files are spec paths, optionally `:line` for one test, or folders. */
export function scopeLabel(files: string[]): string {
	if (files.length === 0) return 'All tests';
	// Single tests of one file are named together: "3 tests in Order", not three times "One test".
	const single = new Map<string, number>();
	const parts: { path: string; whole: boolean }[] = [];
	for (const f of files) {
		const [, path = f, line] = /^(.*?)(?::(\d+))?$/.exec(f) ?? [];
		const whole = line === undefined || !/\.[cm]?[jt]s$/.test(path);
		if (whole) parts.push({ path, whole });
		else {
			if (!single.has(path)) parts.push({ path, whole });
			single.set(path, (single.get(path) ?? 0) + 1);
		}
	}
	return parts
		.map(({ path, whole }) => {
			if (!/\.[cm]?[jt]s$/.test(path)) return `${specName(path)} tests`;
			if (whole) return specName(path);
			const count = single.get(path) ?? 1;
			return `${count === 1 ? 'One test' : `${count} tests`} in ${specName(path)}`;
		})
		.join(', ');
}

/** UI5 Tag design for a status; anything else (pending, skipped, not run) is Neutral. */
export function statusDesign(status: string | undefined): string {
	return DESIGNS.get(status ?? '') ?? 'Neutral';
}

export const SURFACE_LABEL: Record<Surface, string> = {
	fiori: 'Fiori / UI5',
	webgui: 'SAP WebGUI',
	api: 'SAP services (API)',
	demo: 'Demo',
	other: 'Other'
};

/**
 * What a test is about: Fiori, WebGUI, API or demo; any other test by the system it signs in to
 * (its title from systems.json), else "Other".
 */
export function kindLabel(surface: Surface, systemTitle?: string): string {
	return surface === 'other' && systemTitle ? systemTitle : SURFACE_LABEL[surface];
}

/** What the recorder records: the app's kind of page. */
export const RECORDER_LABEL: Record<Recorder, string> = {
	ui5: 'Fiori / UI5',
	webgui: 'WebGUI',
	web: 'Web pages'
};

export const LOCATOR_LABEL: Record<LocatorKind, string> = {
	ui5: 'UI5',
	'ui5-xpath': 'UI5 XPath',
	sid: 'SID',
	'sid-path': 'SID path',
	role: 'Role',
	label: 'Label',
	text: 'Text',
	testid: 'Test ID',
	placeholder: 'Placeholder',
	css: 'CSS',
	xpath: 'XPath',
	other: 'Other'
};

/** SAP locators good, standard OK, CSS/XPath bad – mirrors the guide's locator order. */
export function locatorColor(kind: LocatorKind | undefined): string {
	if (kind === 'ui5' || kind === 'sid' || kind === 'sid-path') return '6';
	if (kind === 'css' || kind === 'xpath') return '2';
	return '9';
}
