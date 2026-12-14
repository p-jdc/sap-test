// The app speaks plain language by default. People who write the tests switch on "Technical
// details" in the top bar to also see file names, code, locators and logs. With sign-in on the
// choice is kept with the person (and starts by their role), so another browser shows it too;
// without sign-in it is kept in this browser. The browser's copy is what a page starts with.
//
// The language works the same way: kept with the person with sign-in on, else in the browser. A
// person who never chose gets English; the browser's own language does not decide while only part
// of the app speaks German (#169).
//
// The target a run goes to (systems.json, `targets`: DEV, QA, pre-production) is kept like the
// language: with the person with sign-in on, else in the browser.
//
// "Show browser" opens a browser window for every test run started from this browser, so a person
// can watch the test work. Without it tests run unseen. It is offered with sign-in off only, and
// kept in the browser.
import { setLanguage as setUi5Language } from '@ui5/webcomponents-base/dist/config/Language.js';
import { refreshAll } from '$app/navigation';
import { getMe, setMyLanguage, setMyTarget, setMyTechnical } from '#lib/remote/people.remote.js';
import { texts, type Catalogue } from '#lib/shared/i18n/catalogue.js';
import { isLang, LANGUAGE_COOKIE, type Lang } from '#lib/shared/i18n/lang.js';

const TECHNICAL = 'sap-test-lab.technical';
const SHOW_BROWSER = 'sap-test-lab.show-browser';
const LANGUAGE = 'sap-test-lab.language';
const TARGET = 'sap-test-lab.target';

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		// Storage can be blocked (private window); the switch then lasts for this page only.
		return null;
	}
}

function store(key: string, value: string) {
	try {
		localStorage.setItem(key, value);
	} catch {
		// See read().
	}
}

const storedLanguage = read(LANGUAGE);

export const view = $state({
	technical: read(TECHNICAL) === '1',
	showBrowser: read(SHOW_BROWSER) === '1',
	language: isLang(storedLanguage) ? storedLanguage : 'en',
	/** The landscape runs go to, by its id; null for the first one the systems have. */
	target: read(TARGET)
});

/** The texts of the language chosen now; a page that reads them follows a change at once. */
export const t = (): Catalogue => texts(view.language);

/** The language chosen now, for the shared helpers that word dates, durations and sentences. */
export const lang = (): Lang => view.language;

/**
 * UI5's own texts (dates in pickers, "No data") and the page's language follow the choice, and so
 * does the server: the cookie goes with every request, and what the server words (why a run cannot
 * start, a setup problem) comes in the same language.
 */
function applyLanguage(language: Lang) {
	document.documentElement.lang = language;
	document.cookie = `${LANGUAGE_COOKIE}=${language}; path=/; max-age=31536000; samesite=lax`;
	void setUi5Language(language);
}
applyLanguage(view.language);

/** After a change: the server's texts already on the page are fetched again in the new language. */
function refetchServerTexts() {
	void refreshAll().catch(() => null);
}

// The cookie is one for the whole browser: a language chosen in another tab is taken over here too,
// or this tab would show the server's texts in a language its page does not speak.
window.addEventListener('storage', (event) => {
	if (event.key !== LANGUAGE || !isLang(event.newValue) || event.newValue === view.language) return;
	view.language = event.newValue;
	applyLanguage(event.newValue);
	refetchServerTexts();
});

/** Whether the choice is also kept with the signed-in person. */
let personal = false;
/** Whether the person has used a switch since the app loaded. */
const touched = { technical: false, language: false, target: false };

/**
 * Takes over the signed-in person's choices, once when the app loads. Signed out, or with sign-in
 * off, the browser's own choices stay.
 */
export async function loadPersonView() {
	try {
		const me = await getMe();
		if (me.technical === null) return;
		personal = true;
		// A choice made while this was loading is the newer one: it is kept and saved.
		if (touched.technical) void setMyTechnical(view.technical).catch(() => null);
		else {
			view.technical = me.technical;
			store(TECHNICAL, me.technical ? '1' : '0');
		}
		if (touched.language) void setMyLanguage(view.language).catch(() => null);
		else if (isLang(me.language)) {
			const changed = view.language !== me.language;
			view.language = me.language;
			store(LANGUAGE, me.language);
			applyLanguage(me.language);
			if (changed) refetchServerTexts();
		}
		if (touched.target && view.target !== null) void setMyTarget(view.target).catch(() => null);
		else if (!touched.target && me.target !== null) {
			view.target = me.target;
			store(TARGET, me.target);
		}
	} catch {
		// Signed out (401): the sign-in page shows, and the app loads again after it.
	}
}

export function setTechnical(on: boolean) {
	touched.technical = true;
	view.technical = on;
	store(TECHNICAL, on ? '1' : '0');
	// A choice that could not be saved still holds in this browser.
	if (personal) void setMyTechnical(on).catch(() => null);
}

export function setLanguage(language: Lang) {
	touched.language = true;
	view.language = language;
	store(LANGUAGE, language);
	applyLanguage(language);
	refetchServerTexts();
	if (personal) void setMyLanguage(language).catch(() => null);
}

export function setTarget(target: string) {
	touched.target = true;
	view.target = target;
	store(TARGET, target);
	if (personal) void setMyTarget(target).catch(() => null);
}

export function setShowBrowser(on: boolean) {
	view.showBrowser = on;
	store(SHOW_BROWSER, on ? '1' : '0');
}
