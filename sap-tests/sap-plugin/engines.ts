// Bundles the selector engines in entries/ into standalone scripts that stock Playwright accepts
// in selectors.register(). They are built on the vendored Playwright-SAP code (vendor/playwright-sap,
// Apache-2.0), whose files are unmodified; their `@sap/…`, `@injected/…` and `@isomorphic/…` imports
// are resolved by alias. The SID engine is the fork's as it is. The two UI5 engines search as the
// fork does, but choose the element for a control themselves (entries/element.ts).
import { buildSync } from 'esbuild';
import { resolve } from 'node:path';

const VENDOR = resolve(import.meta.dirname, 'vendor/playwright-sap');

/**
 * Engine names as registered with Playwright. Stock Playwright allows no colon in a custom engine
 * name, so the fork's `ui5:role` / `ui5:xpath` become `ui5role` / `ui5xpath`. None of them is
 * plain `ui5`, which Praman registers.
 */
export const ENGINES = { ui5role: 'ui5role', ui5xpath: 'ui5xpath', sid: 'sid' } as const;

export const ENGINE_NAMES = ['ui5role', 'ui5xpath', 'sid'] as const;

/** Source of one engine: an expression that evaluates to `{ queryAll }` inside the page. */
export function engineSource(name: keyof typeof ENGINES): string {
	const result = buildSync({
		entryPoints: [resolve(import.meta.dirname, 'entries', name + '.ts')],
		bundle: true,
		write: false,
		format: 'iife',
		globalName: '__sapEngine',
		platform: 'browser',
		target: 'es2022',
		logLevel: 'silent',
		alias: {
			'@sap': resolve(VENDOR, 'sap'),
			'@injected/sap': resolve(VENDOR, 'injected/sap'),
			'@isomorphic': resolve(VENDOR, 'isomorphic')
		}
	});
	return `(() => { ${result.outputFiles[0].text}; return __sapEngine.engine; })()`;
}
