const MASK = '***';

/** A user and a password that sign in together, as HTTP Basic sends them (`user:password`). */
export type Login = { user: string; password: string };

const base64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

const HTML: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};

/**
 * The shapes a secret turns up in besides itself: in a URL, in a form body, inside a JSON or an
 * HTML text, and base64-encoded (with and without padding, and in the URL-safe alphabet).
 */
function forms(secret: string): string[] {
	const b64 = base64(secret);
	return [
		secret,
		encodeURIComponent(secret),
		new URLSearchParams({ v: secret }).toString().slice(2),
		JSON.stringify(secret).slice(1, -1),
		secret.replaceAll(/[&<>"']/g, (c) => HTML[c] ?? c),
		b64,
		b64.replace(/=+$/, ''),
		b64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
	];
}

/**
 * Returns a function that replaces every secret in a value with `***`: in a string, and in the
 * strings inside arrays and plain objects (not in keys). A secret is also masked in the encoded
 * shapes of `forms`, and each login as the `Authorization: Basic` value it makes. Longer texts go
 * first, so a secret that contains another is masked whole.
 */
export function redactor(
	secrets: readonly string[],
	logins: readonly Login[] = []
): <T>(value: T) => T {
	const basic = logins
		.filter((l) => l.user && l.password)
		.flatMap((l) => {
			const token = base64(`${l.user}:${l.password}`);
			return [token, token.replace(/=+$/, '')];
		});
	const sorted = [...new Set([...secrets.filter(Boolean).flatMap((s) => forms(s)), ...basic])]
		.filter(Boolean)
		.toSorted((a, b) => b.length - a.length);
	const text = (s: string) => sorted.reduce((out, secret) => out.replaceAll(secret, MASK), s);
	const deep = (value: unknown): unknown => {
		if (typeof value === 'string') return text(value);
		if (Array.isArray(value)) return value.map((item) => deep(item));
		if (value !== null && typeof value === 'object') {
			return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, deep(v)]));
		}
		return value;
	};
	// Same shape in and out: only string values change.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion
	return <T>(value: T): T => (sorted.length === 0 ? value : (deep(value) as T));
}
