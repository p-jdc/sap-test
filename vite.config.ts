import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { playwright } from '@vitest/browser-playwright';
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Lets the browser tests use an already installed Chromium where `playwright install` cannot download.
const executablePath = process.env.CHROMIUM_PATH || undefined;

// HTTPS for dev and preview when `bun run setup:cert` has created cert/ (mkcert). The point is HTTP/2:
// live run and flow views each hold a streaming request open, and HTTP/1.1 allows only six
// connections per host, so a few open tabs stall the app. Without cert/, or with DEV_HTTP=1
// (e2e, CI), it stays plain HTTP.
const certFile = 'cert/cert.pem';
const keyFile = 'cert/key.pem';
const https =
	!process.env.DEV_HTTP && existsSync(certFile) && existsSync(keyFile)
		? { cert: readFileSync(certFile), key: readFileSync(keyFile) }
		: undefined;

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
				experimental: { async: true },
				// UI5 elements are focusable custom elements with their own keyboard handling, so these two
				// checks (written for native non-interactive elements like <div>) are noise for them.
				warningFilter: (w) =>
					!(
						w.message.includes('`<ui5-') &&
						/^a11y_(click_events_have_key_events|no_static_element_interactions)$/.test(w.code)
					)
			},

			// Brotli and gzip copies of the client files, made at build time and served when the
			// browser accepts them: the first page load is 1.3 MB of JavaScript otherwise.
			// hostname: without HOST the built server listens on this computer only. Bun's own default is
			// every interface, and the app takes an unset HOST as local (auth/policy.ts).
			adapter: adapter({ precompress: true, serverOptions: { hostname: '127.0.0.1' } }),
			// Scripts only from the app itself (SvelteKit adds the nonce of its own inline script), no
			// plugins, no framing, no form sent elsewhere. Styles may be inline: UI5 web components and
			// Svelte's style directives set them. UI5 loads its "72" font from jsDelivr (a font cannot run
			// code; without it the app falls back to a system font). The other headers are set in
			// hooks.server.ts.
			csp: {
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'data:', 'blob:'],
					'font-src': ['self', 'data:', 'https://cdn.jsdelivr.net'],
					'connect-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'form-action': ['self'],
					'frame-ancestors': ['none']
				}
			},
			experimental: { remoteFunctions: true }
		})
	],
	// Own ports instead of Vite's 5173/4173, so this app and other Vite apps (e.g. the reference app)
	// can run side by side. strictPort: fail loudly instead of silently moving to the next free port.
	server: { https, port: Number(process.env.DEV_PORT ?? 5180), strictPort: true },
	preview: { https, port: Number(process.env.PREVIEW_PORT ?? 4180), strictPort: true },
	test: {
		expect: { requireAssertions: true },
		// `bun run test:coverage`. v8 covers both projects (Chromium's built-in coverage in the
		// browser project). Reported only; no thresholds yet.
		coverage: {
			provider: 'v8',
			include: ['src/lib/**/*.{ts,svelte}'],
			exclude: ['src/**/*.{test,spec}.ts', 'src/test/**', 'src/**/*Harness.svelte'],
			reporter: ['text-summary', 'html']
		},
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					// Components render in a real Chromium, like the app (UI5 needs a real DOM).
					name: 'client',
					browser: {
						enabled: true,
						provider: playwright({ launchOptions: { executablePath } }),
						instances: [{ browser: 'chromium', headless: true }]
					},
					// The browser server on one address, not "localhost", and free to move on: on macOS a
					// second run at the same time bound the same port on the other of 127.0.0.1 and ::1
					// without noticing, its browser opened localhost, reached the first run's server and
					// waited there 60 s for a session it never got ("Failed to connect to the browser
					// session"). strictPort comes from `server` above and would stop the second run instead.
					// A first port of its own for each run, not Vitest's 23315 for all: the pages of a run
					// that was ended abruptly reconnect to whatever binds their server's port next, and a
					// run of another checkout that got that port failed with "Unknown session id" while
					// all its tests passed. Below 32768, where Linux hands out ports to anyone.
					api: { host: '127.0.0.1', port: 23316 + (process.pid % 9000), strictPort: false },
					include: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			},
			{
				extends: './vite.config.ts',
				test: {
					// On Bun, like the app (`bun run test`): the database is Bun's built-in SQLite. Threads,
					// since Bun cannot run Vitest's forked workers.
					name: 'server',
					environment: 'node',
					pool: 'threads',
					setupFiles: ['src/test/server-setup.ts'],
					// 30 s, not Vitest's 5 s. On a computer where other test runs go on at the same time,
					// tests that load modules anew, start a child process or call the formatter took over
					// 5 s now and then, which take well under a second alone. On GitHub none came close.
					// A test that hangs is still reported, only later.
					testTimeout: 30_000,
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
