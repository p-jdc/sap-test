import { describe, expect, test } from 'vitest';
import { markdownHtml } from './markdown.js';

/** The tests run on Bun (`bunx --bun vitest`): the renderer is there. */
function html(text: string): string {
	const out = markdownHtml(text);
	if (out === null) throw new Error('Bun.markdown is not available');
	return out;
}

/** Every tag in the output, with its attributes as the browser would read them. */
function tags(out: string): { name: string; attributes: Map<string, string> }[] {
	const found = [];
	for (const [, name = '', rest = ''] of out.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
		const attributes = new Map<string, string>();
		for (const [, key = '', value = ''] of rest.matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)) {
			const decoded = value
				.replaceAll(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
					String.fromCodePoint(parseInt(hex, 16))
				)
				.replaceAll(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
				.replaceAll('&quot;', '"')
				.replaceAll('&lt;', '<')
				.replaceAll('&gt;', '>')
				.replaceAll('&amp;', '&');
			attributes.set(key.toLowerCase(), decoded);
		}
		found.push({ name: name.toLowerCase(), attributes });
	}
	return found;
}

/** The scheme a browser would follow, or null for an address relative to the page. */
function scheme(address: string): string | null {
	const url = new URL(address, 'https://app.invalid/');
	return url.origin === 'https://app.invalid' ? null : url.protocol;
}

const FORBIDDEN_TAGS = new Set([
	'script',
	'iframe',
	'object',
	'embed',
	'style',
	'svg',
	'math',
	'form'
]);
const FORBIDDEN_ATTRIBUTES = new Set(['style', 'srcset', 'formaction', 'action']);
const LINK_SCHEMES = new Set([null, 'http:', 'https:', 'mailto:']);

/** What in the output could run code or load from elsewhere; empty when nothing. */
function problems(out: string): string[] {
	const found: string[] = [];
	for (const { name, attributes } of tags(out)) {
		if (FORBIDDEN_TAGS.has(name)) found.push(`<${name}>`);
		for (const [key, value] of attributes) {
			if (key.startsWith('on')) found.push(`<${name} ${key}>`);
			if (FORBIDDEN_ATTRIBUTES.has(key)) found.push(`<${name} ${key}>`);
			if (key === 'href' && !LINK_SCHEMES.has(scheme(value))) found.push(`href="${value}"`);
			const picture = /^data:image\/(png|gif|jpeg|webp)[;,]/i.test(value);
			if (key === 'src' && scheme(value) !== null && !picture) found.push(`src="${value}"`);
		}
	}
	return found;
}

describe('markdownHtml', () => {
	test('renders a plan: headings, lists, emphasis, code and tables', () => {
		const out = html(
			'# Browse Orders\n\n**Address**: see `seed.spec.ts`\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |'
		);
		expect(out).toContain('<h1>Browse Orders</h1>');
		expect(out).toContain('<strong>Address</strong>');
		expect(out).toContain('<code>seed.spec.ts</code>');
		expect(out).toContain('<li>one</li>');
		expect(out).toContain('<td>1</td>');
	});

	test('keeps web links, opened in a new tab, and e-mail and in-app links in place', () => {
		const out = html(
			'[UI5](https://ui5.sap.com/x?a=1&b=2) www.example.com [mail](mailto:a@b.ch) [top](#top) [other](./other.plan.md)'
		);
		expect(out).toContain(
			'<a href="https://ui5.sap.com/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">UI5</a>'
		);
		expect(out).toContain('<a href="http://www.example.com" target="_blank"');
		expect(out).toContain('<a href="mailto:a@b.ch">mail</a>');
		expect(out).toContain('<a href="#top">top</a>');
		expect(out).toContain('<a href="./other.plan.md">other</a>');
		expect(problems(out)).toEqual([]);
	});

	test('keeps a link title', () => {
		expect(html('[x](https://e.ch "the title")')).toContain('title="the title"');
	});

	// Each of these would run code or reach outside if it got through.
	const attacks: [string, string][] = [
		['javascript link', '[x](javascript:alert(1))'],
		['mixed case', '[x](JaVaScRiPt:alert(1))'],
		['vbscript', '[x](vbscript:msgbox(1))'],
		['data: HTML', '[x](data:text/html,<script>alert(1)</script>)'],
		['data: HTML in base64', '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)'],
		['entity for a letter', '[x](&#106;avascript:alert(1))'],
		['hex entity', '[x](&#x6A;avascript:alert(1))'],
		['tab in the scheme', '[x](java&#x09;script:alert(1))'],
		['newline in the scheme', '[x](java&#10;script:alert(1))'],
		['leading space', '[x](<  javascript:alert(1)>)'],
		['leading control character', '[x](&#x01;javascript:alert(1))'],
		['angle-bracket address', '[x](<javascript:alert(1)>)'],
		['reference link', '[x]\n\n[x]: javascript:alert(1)'],
		['file scheme', '[x](file:///etc/passwd)'],
		['image with script', '![x](javascript:alert(1))'],
		['image from elsewhere', '![x](https://evil.example/pixel.png)'],
		['image from elsewhere, no scheme', '![x](//evil.example/pixel.png)'],
		['svg image as data', '![x](data:image/svg+xml,<svg onload=alert(1)>)'],
		['raw script', '<script>alert(1)</script>'],
		['raw image handler', '<img src=x onerror=alert(1)>'],
		['raw link', '<a href="javascript:alert(1)">x</a>'],
		['raw iframe', '<iframe src="https://evil.example"></iframe>'],
		['raw svg', '<svg><script>alert(1)</script></svg>'],
		['raw style', '<style>body{display:none}</style>'],
		['raw html inside a list', '- <img src=x onerror=alert(1)>'],
		['attribute break-out in the address', '[x](https://e.ch/"onmouseover="alert(1))'],
		['attribute break-out in the title', '[x](https://e.ch "a\\" onmouseover=\\"alert(1)")'],
		['attribute break-out in alt', '![a" onerror="alert(1)](https://evil.example/x.png)'],
		['autolink with javascript', '<javascript:alert(1)>'],
		['html comment', '<!-- --><script>alert(1)</script>']
	];
	test.each(attacks)('%s is harmless', (_, text) => {
		expect(problems(html(text))).toEqual([]);
	});

	test('a link that may not be followed keeps its text and loses the address', () => {
		expect(html('[click me](javascript:alert(1))')).toBe('<p><a>click me</a></p>\n');
	});

	test('a picture that may not be shown leaves its description', () => {
		expect(html('![the logo](https://evil.example/x.png)')).toBe('<p>the logo</p>\n');
	});

	test('a picture written into the text is shown', () => {
		const out = html('![dot](data:image/png;base64,iVBORw0KGgo=)');
		expect(out).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="dot"');
	});

	test('raw HTML comes out as text', () => {
		expect(html('<b>bold</b>')).toBe('<p>&lt;b&gt;bold&lt;/b&gt;</p>\n');
	});

	test('an address in angle brackets stays text; a bare one becomes a link', () => {
		expect(html('<https://e.ch>')).toBe('<p>&lt;https://e.ch&gt;</p>\n');
		expect(html('see https://e.ch')).toContain('<a href="https://e.ch"');
	});

	test('is null where Bun is not there', () => {
		expect(markdownHtml('# x', null)).toBeNull();
	});
});
