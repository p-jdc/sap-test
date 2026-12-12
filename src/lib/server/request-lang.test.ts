import { describe, expect, test } from 'vitest';
import { aiStatus } from './ai/settings.js';
import { octaneConfig } from './octane.js';
import { requestLang, withRequestLang } from './request-lang.js';
import { gitUrlProblem } from './uft-source.js';

// The browser's language reaches the server in a cookie, which hooks.server.ts hands to
// withRequestLang; outside a request (a run in the background, a test) the server words in English.
const inGerman = <T>(run: () => T): T => withRequestLang('de', run);

describe('requestLang', () => {
	test('is the language the request was run in', async () => {
		expect(withRequestLang('de', requestLang)).toBe('de');
		expect(withRequestLang('en', requestLang)).toBe('en');
		// Also after an await inside the request.
		expect(
			await withRequestLang('de', async () => {
				await Promise.resolve();
				return requestLang();
			})
		).toBe('de');
	});

	test('is English without the cookie, with an unknown language or outside a request', () => {
		expect(withRequestLang(undefined, requestLang)).toBe('en');
		expect(withRequestLang('fr', requestLang)).toBe('en');
		expect(requestLang()).toBe('en');
	});
});

describe('server messages in German', () => {
	test('setup problems', () => {
		const octane = {
			OCTANE_URL: 'octane.example.com',
			OCTANE_SHARED_SPACE: '1001',
			OCTANE_WORKSPACE: '1002',
			OCTANE_CLIENT_ID: 'importer',
			OCTANE_CLIENT_SECRET: 's3cret'
		};
		expect(inGerman(() => octaneConfig(octane).problem)).toBe(
			'OCTANE_URL ist keine Webadresse wie https://octane.example.com.'
		);
		expect(inGerman(() => gitUrlProblem('http://git.example.com/uft.git'))).toMatch(
			/^UFT_GIT_URL muss mit https/
		);
		expect(gitUrlProblem('http://git.example.com/uft.git')).toMatch(/^UFT_GIT_URL must start/);
	});

	test('the AI status line', () => {
		expect(inGerman(() => aiStatus({ TEST_APP_AI: 'chatgpt' }).problem)).toMatch(
			/^TEST_APP_AI muss off/
		);
		const vertex = inGerman(() =>
			aiStatus({
				TEST_APP_AI: 'vertex',
				GOOGLE_VERTEX_PROJECT: 'p1',
				GOOGLE_VERTEX_LOCATION: 'europe-west1'
			})
		);
		expect(vertex.where).toBe('Vertex AI, Projekt p1, Region europe-west1');
	});
});
