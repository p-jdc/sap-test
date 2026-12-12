import path from 'node:path';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

// oxlint (.oxlintrc.json) does all the linting, including the Svelte rules (@rsvelte/oxlint-plugin).
// ESLint runs one rule oxlint cannot: svelte/no-navigation-without-resolve, which needs SvelteKit's
// route types. Unused variables in .svelte files, which oxlint does not see, are found by
// svelte-check (noUnusedLocals in tsconfig.json).
export default defineConfig(
	includeIgnoreFile(gitignorePath),
	// sap-tests/ is the SAP test project: oxlint covers it (sap-tests/.oxlintrc.json), it has no Svelte.
	{
		ignores: [
			'.data/',
			'.data-e2e/',
			'playwright-report/',
			'test-results/',
			'sap-tests/',
			// Third-party oxlint rules, kept as they came; oxlint loads them, it does not lint them.
			'tools/oxlint/anti-slop/',
			'.claude/'
		]
	},
	// The Svelte parser for .svelte and .svelte.ts files; turns on no checking rule.
	svelte.configs.base,
	{
		files: ['**/*.{js,mjs,cjs,ts,mts,cts}'],
		ignores: ['**/*.svelte.{js,ts}'],
		languageOptions: { parser: ts.parser }
	},
	{
		files: ['**/*.{js,mjs,cjs,ts,mts,cts}', '**/*.svelte'],
		linterOptions: { reportUnusedDisableDirectives: 'error' },
		languageOptions: {
			// The rule reads types to accept the ResolvedPathname helpers in src/lib/client/links.ts,
			// in .ts files (goto) as well as .svelte files.
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		},
		rules: {
			'svelte/no-navigation-without-resolve': 'error'
		}
	}
);
