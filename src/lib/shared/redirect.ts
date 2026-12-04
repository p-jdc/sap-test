/**
 * Only a path on this app, so a sign-in link cannot send the browser elsewhere afterwards. The
 * target is resolved the way a browser does it, not judged by its first characters: a browser
 * drops tabs and line breaks, so "/\\t/evil.example" is "//evil.example", another site.
 */
export function safeRedirect(target: string | null, origin = 'http://localhost'): string {
	if (!target?.startsWith('/')) return '/';
	let url: URL;
	try {
		url = new URL(target, origin);
	} catch {
		return '/';
	}
	return url.origin === new URL(origin).origin ? url.pathname + url.search + url.hash : '/';
}

/** What is read of a link: a URL, or SvelteKit's read-only `page.url`. */
type Link = {
	search: string;
	hash: string;
	searchParams: Pick<URLSearchParams, 'get'>;
};

/** The one-time tokens a sign-in link can carry. */
export type SignInTokens = { setup: string | null; invite: string | null; recover: string | null };

/**
 * The tokens of a sign-in link. They belong in the fragment (`/signin#invite=…`), which a browser
 * never sends to a server, so opening the link leaves no token in an access log. The query string
 * is read as well, for links made before that. Registering the passkey still sends the token in a
 * query string: Better Auth's passkey client puts `context` into the address of
 * `/api/auth/passkey/generate-register-options`.
 */
export function signInTokens(url: Link): SignInTokens {
	const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
	const read = (name: string) => fragment.get(name) ?? url.searchParams.get(name);
	return { setup: read('setup'), invite: read('invite'), recover: read('recover') };
}

/**
 * A sign-in link the app hands out, with its token in the fragment. `base` is the app's address
 * without a slash at the end.
 */
export function signInLink(base: string, kind: keyof SignInTokens, token: string): string {
	return `${base}/signin#${kind}=${encodeURIComponent(token)}`;
}

/** What follows the path of the same link with its tokens in the fragment, none in the query. */
export function tokensInFragment(url: Link): string {
	const tokens = signInTokens(url);
	const query = new URLSearchParams(url.search);
	const fragment = new URLSearchParams();
	for (const [name, value] of Object.entries(tokens)) {
		query.delete(name);
		if (value) fragment.set(name, value);
	}
	const search = query.toString();
	const hash = fragment.toString();
	return (search ? `?${search}` : '') + (hash ? `#${hash}` : '');
}
