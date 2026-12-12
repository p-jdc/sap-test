import { AsyncLocalStorage } from 'node:async_hooks';
import { isLang, type Lang } from '#lib/shared/i18n/lang.js';

// Kept here, not read from SvelteKit's request event: the benchmark scripts load the healer, the
// planner and the runner with plain Bun, where `$app/server` does not resolve.
const current = new AsyncLocalStorage<Lang>();

/** Runs a request in the language its page sent (hooks.server.ts); an unknown one is English. */
export function withRequestLang<T>(value: string | undefined, run: () => T): T {
	return current.run(isLang(value) ? value : 'en', run);
}

/**
 * The language of the person asking, for what the server words: the page sends the language it
 * shows in a cookie with every request (client/view.svelte.ts). English outside a request (the
 * app's start, a timer, the unit tests) and for anything the cookie does not name.
 *
 * Only for text that goes back to that person. Text the app keeps (plans, test files, the activity
 * list) is read later by others and stays English.
 */
export function requestLang(): Lang {
	return current.getStore() ?? 'en';
}
