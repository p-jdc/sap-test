/**
 * Markdown to HTML for text the app shows but did not write: plans come from the planner, which
 * reads web pages and SAP screens, and from people who correct them. The page puts the result in
 * with `{@html}`, so nothing in it may run code.
 *
 * Bun's renderer does the markdown, with raw HTML switched off: `<img onerror=…>` or `<script>`
 * in the text comes out as text, and the text and attribute values come out escaped. What is left
 * is the address of a link or image, which markdown passes on as written (`[x](javascript:…)`).
 * Those are checked here against a short list of schemes; any other is dropped. The page's
 * Content Security Policy (no inline scripts, images only from the app) stands behind this.
 */

/** The options of Bun's renderer used here. */
type Options = { noHtmlBlocks: boolean; noHtmlSpans: boolean; autolinks: boolean };
type Render = (text: string, options: Options) => string;

/** Bun's markdown renderer, or null where the app does not run on Bun. */
function bunMarkdown(): Render | null {
	// `Bun` is not in the app's type roots.
	const bun: unknown = 'Bun' in globalThis ? globalThis.Bun : undefined;
	if (typeof bun !== 'object' || bun === null || !('markdown' in bun)) return null;
	const markdown = bun.markdown;
	if (typeof markdown !== 'object' || markdown === null || !('html' in markdown)) return null;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun's API, typed above
	return typeof markdown.html === 'function' ? (markdown.html as Render) : null;
}

/**
 * Without raw HTML spans Bun also leaves angle-bracket autolinks (`<https://…>`) as text, brackets
 * and all. That is accepted: bare addresses (`https://…`, `www.…`, e-mail) still become links, and
 * rewriting `<…>` in the text before rendering would also change it inside code.
 */
const OPTIONS: Options = { noHtmlBlocks: true, noHtmlSpans: true, autolinks: true };

/** What a relative address is read against: only to tell it from one that leaves the app. */
const HERE = 'https://app.invalid/';

/** Undoes the escaping of an attribute value, so that the check sees what the browser follows. */
function unescape(value: string): string {
	return value.replaceAll(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
		const lower = name.toLowerCase();
		if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
		if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)));
		return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? whole;
	});
}

/**
 * Where a link may lead: a web page (`away`, opened in a new tab), an e-mail or a place in the app
 * (`here`). Null for any other scheme.
 */
function linkTarget(value: string): 'away' | 'here' | null {
	let url: URL;
	try {
		// Read as a browser reads it: spaces, tabs and line breaks in the scheme do not hide it.
		url = new URL(unescape(value), HERE);
	} catch {
		return null;
	}
	if (url.protocol === 'mailto:') return 'here';
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	return url.origin === new URL(HERE).origin ? 'here' : 'away';
}

/** An image may come from the app itself or be a picture written into the text. */
function imageAllowed(value: string): boolean {
	let url: URL;
	try {
		url = new URL(unescape(value), HERE);
	} catch {
		return false;
	}
	if (url.protocol === 'data:') return /^image\/(png|gif|jpeg|webp)[;,]/i.test(url.pathname);
	return url.origin === new URL(HERE).origin;
}

/** The value of one attribute in a tag Bun wrote, still escaped; null when it has none. */
function attribute(attributes: string, name: string): string | null {
	return new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1] ?? null;
}

/**
 * Checks the addresses in Bun's output. Raw HTML is off, so every `<a` and `<img` in it is a tag
 * Bun wrote, in its own form; a `<` in the text is `&lt;`.
 */
function checkAddresses(html: string): string {
	return html.replaceAll(/<(a|img)\s([^>]*)>/g, (tag, name: string, attributes: string) => {
		if (name === 'img') {
			const src = attribute(attributes, 'src');
			// A picture that may not be shown leaves its description, already escaped.
			return src !== null && imageAllowed(src) ? tag : (attribute(attributes, 'alt') ?? '');
		}
		const href = attribute(attributes, 'href');
		const target = href === null ? null : linkTarget(href);
		const title = attribute(attributes, 'title');
		const titled = title === null ? '' : ` title="${title}"`;
		// A link that may not be followed stays as its text.
		if (href === null || target === null) return `<a${titled}>`;
		const away = target === 'away' ? ' target="_blank" rel="noopener noreferrer"' : '';
		return `<a href="${href}"${titled}${away}>`;
	});
}

/** The markdown as safe HTML, or null where it cannot be rendered (not running on Bun). */
export function markdownHtml(text: string, render: Render | null = bunMarkdown()): string | null {
	return render === null ? null : checkAddresses(render(text, OPTIONS));
}
