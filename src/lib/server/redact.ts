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

/** The base64 texts of a secret: with and without padding, and in the URL-safe alphabet. */
function base64Forms(secret: string): string[] {
	const b64 = base64(secret);
	return [
		b64,
		b64.replace(/=+$/, ''),
		b64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
	];
}

/**
 * The shapes a secret turns up in besides itself and its base64 text: in a URL, in a form body,
 * inside a JSON or an HTML text.
 */
function forms(secret: string): string[] {
	return [
		secret,
		encodeURIComponent(secret),
		new URLSearchParams({ v: secret }).toString().slice(2),
		JSON.stringify(secret).slice(1, -1),
		secret.replaceAll(/[&<>"']/g, (c) => HTML[c] ?? c)
	];
}

/** Shorter than this, a piece of base64 text is found in ordinary words too (healer-mask.ts). */
const MIN_BASE64_RUN = 8;
/** A letter, a digit or `+`: what a base64 text may go on with to the left. */
const before = (c: number) =>
	(c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 43;
/** To the right also `/`, `_` and `-`, of both base64 alphabets. */
const after = (c: number) => before(c) || c === 47 || c === 95 || c === 45;

/**
 * Masks a base64 text together with the base64 text it stands in. A secret inside something
 * longer that was encoded (`user:password and more`) leaves the neighbours readable otherwise,
 * and the piece left over is no base64 text any more, so nothing after this would know it for
 * one. Backwards it stops at `/`, `_` and `-`, which are a path or a name more often than base64
 * (`/login/…`, `x_auth_…`), as the healer's masker does; forwards it takes up to two `=`.
 *
 * Not covered: `form` is the base64 text of the secret alone, so it is found inside a longer
 * encoded text only where the secret starts on a three-byte boundary and what follows leaves its
 * last characters as they are. At the other two offsets the line stays as it is. The exact Basic
 * value of a known login is always found.
 *
 * Every character is looked at a fixed number of times, however long the line: a pattern with an
 * open start would read the rest of a long word again from each of its letters.
 */
function maskBase64Run(s: string, form: string): string {
	let at = s.indexOf(form);
	if (at === -1) return s;
	let out = '';
	let done = 0;
	while (at !== -1) {
		let start = at;
		while (start > done && before(s.codePointAt(start - 1) ?? 0)) start--;
		let end = at + form.length;
		while (end < s.length && after(s.codePointAt(end) ?? 0)) end++;
		for (let pad = 0; pad < 2 && s[end] === '='; pad++) end++;
		out += s.slice(done, start) + MASK;
		done = end;
		at = s.indexOf(form, end);
	}
	return out + s.slice(done);
}

/**
 * Returns a function that replaces every secret in a value with `***`: in a string, and in the
 * strings inside arrays and plain objects (not in keys). A secret is also masked in the encoded
 * shapes of `forms`, and each login as the `Authorization: Basic` value it makes. A base64 text
 * is masked with the base64 text around it. Longer texts go first, so a secret that contains
 * another is masked whole.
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
	const encoded = new Set([...secrets.filter(Boolean).flatMap((s) => base64Forms(s)), ...basic]);
	const sorted = [...new Set([...secrets.filter(Boolean).flatMap((s) => forms(s)), ...encoded])]
		.filter(Boolean)
		.toSorted((a, b) => b.length - a.length)
		.map((secret) => ({
			secret,
			run: encoded.has(secret) && secret.length >= MIN_BASE64_RUN
		}));
	const text = (s: string) =>
		sorted.reduce<string>(
			(out, { secret, run }) => (run ? maskBase64Run(out, secret) : out.replaceAll(secret, MASK)),
			s
		);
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
