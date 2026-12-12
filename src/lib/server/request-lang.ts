import { getRequestEvent } from '$app/server';
import { isLang, LANGUAGE_COOKIE, type Lang } from '#lib/shared/i18n/lang.js';

/**
 * The language of the person asking, for what the server words: the page sends the language it
 * shows in a cookie with every request (client/view.svelte.ts). English outside a request (the
 * app's start, a timer, the unit tests) and for anything the cookie does not name.
 *
 * Only for text that goes back to that person. Text the app keeps (plans, test files, the activity
 * list) is read later by others and stays English.
 */
export function requestLang(): Lang {
	try {
		const value = getRequestEvent().cookies.get(LANGUAGE_COOKIE);
		return isLang(value) ? value : 'en';
	} catch {
		return 'en';
	}
}
