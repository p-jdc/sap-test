// The app speaks plain language by default. People who write the tests switch on "Technical
// details" in the top bar to also see file names, code, locators and logs. With sign-in on the
// choice is kept with the person (and starts by their role), so another browser shows it too;
// without sign-in it is kept in this browser. The browser's copy is what a page starts with.
//
// "Show browser" opens a browser window for every test run started from this browser, so a person
// can watch the test work. Without it tests run unseen. It is offered with sign-in off only, and
// kept in the browser.
import { getMe, setMyTechnical } from '#lib/remote/people.remote.js';

const TECHNICAL = 'sap-test-lab.technical';
const SHOW_BROWSER = 'sap-test-lab.show-browser';

function stored(key: string): boolean {
	try {
		return localStorage.getItem(key) === '1';
	} catch {
		// Storage can be blocked (private window); the switch then lasts for this page only.
		return false;
	}
}

function store(key: string, on: boolean) {
	try {
		localStorage.setItem(key, on ? '1' : '0');
	} catch {
		// See stored().
	}
}

export const view = $state({
	technical: stored(TECHNICAL),
	showBrowser: stored(SHOW_BROWSER)
});

/** Whether the choice is also kept with the signed-in person. */
let personal = false;

/**
 * Takes over the signed-in person's choice, once when the app loads. Signed out, or with sign-in
 * off, the browser's own choice stays.
 */
export async function loadPersonView() {
	try {
		const me = await getMe();
		if (me.technical === null) return;
		personal = true;
		view.technical = me.technical;
		store(TECHNICAL, me.technical);
	} catch {
		// Signed out (401): the sign-in page shows, and the app loads again after it.
	}
}

export function setTechnical(on: boolean) {
	view.technical = on;
	store(TECHNICAL, on);
	// A choice that could not be saved still holds in this browser.
	if (personal) void setMyTechnical(on).catch(() => null);
}

export function setShowBrowser(on: boolean) {
	view.showBrowser = on;
	store(SHOW_BROWSER, on);
}
