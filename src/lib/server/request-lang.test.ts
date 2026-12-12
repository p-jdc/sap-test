import { afterEach, describe, expect, test, vi } from 'vitest';
import { LANGUAGE_COOKIE } from '#lib/shared/i18n/lang.js';

// The browser's language reaches the server in a cookie; without a request (a run in the
// background, a test) the server words in English.
let cookie: string | undefined;
let inRequest = true;
vi.mock('$app/server', () => ({
	getRequestEvent: () => {
		if (!inRequest) throw new Error('not in a request');
		return { cookies: { get: (name: string) => (name === LANGUAGE_COOKIE ? cookie : undefined) } };
	}
}));

const { requestLang } = await import('./request-lang.js');
const { octaneConfig } = await import('./octane.js');
const { gitUrlProblem } = await import('./uft-source.js');
const { aiStatus } = await import('./ai/settings.js');

afterEach(() => {
	cookie = undefined;
	inRequest = true;
});

describe('requestLang', () => {
	test('reads the language the browser sends', () => {
		cookie = 'de';
		expect(requestLang()).toBe('de');
		cookie = 'en';
		expect(requestLang()).toBe('en');
	});

	test('is English without the cookie, with an unknown language or outside a request', () => {
		expect(requestLang()).toBe('en');
		cookie = 'fr';
		expect(requestLang()).toBe('en');
		cookie = 'de';
		inRequest = false;
		expect(requestLang()).toBe('en');
	});
});

describe('server messages in German', () => {
	test('setup problems', () => {
		cookie = 'de';
		const octane = {
			OCTANE_URL: 'octane.example.com',
			OCTANE_SHARED_SPACE: '1001',
			OCTANE_WORKSPACE: '1002',
			OCTANE_CLIENT_ID: 'importer',
			OCTANE_CLIENT_SECRET: 's3cret'
		};
		expect(octaneConfig(octane).problem).toBe(
			'OCTANE_URL ist keine Webadresse wie https://octane.example.com.'
		);
		expect(gitUrlProblem('http://git.example.com/uft.git')).toMatch(/^UFT_GIT_URL muss mit https/);
		cookie = undefined;
		expect(gitUrlProblem('http://git.example.com/uft.git')).toMatch(/^UFT_GIT_URL must start/);
	});

	test('the AI status line', () => {
		cookie = 'de';
		expect(aiStatus({ TEST_APP_AI: 'chatgpt' }).problem).toMatch(/^TEST_APP_AI muss off/);
		const vertex = aiStatus({
			TEST_APP_AI: 'vertex',
			GOOGLE_VERTEX_PROJECT: 'p1',
			GOOGLE_VERTEX_LOCATION: 'europe-west1'
		});
		expect(vertex.where).toBe('Vertex AI, Projekt p1, Region europe-west1');
	});
});
