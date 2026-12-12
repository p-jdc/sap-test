import { describe, expect, test } from 'vitest';
import { FAKE_KEY, fakeOctane } from '../../test/fake-octane.js';
import { aiStatus } from './ai/settings.js';
import { inviteRefusal } from './auth/rules.js';
import { octaneConfig, withOctane } from './octane.js';
import { sessionTarget } from './planner-rules.js';
import { startAddressRefusal } from './recorder.js';
import { processOutline } from './signavio-bpmn.js';
import { uftNoteText } from './uft-tests.js';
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

describe('errors in German', () => {
	test('of the recorder', () => {
		expect(
			withRequestLang('de', () =>
				startAddressRefusal(true, 'https://x.example', undefined, 'S4_URL', 'S/4')
			)
		).toBe(
			'S4_URL ist nicht gesetzt, und nur ein Admin kann auf einer Adresse aufzeichnen, die nicht die von S/4 ist.'
		);
	});

	test('from Octane', async () => {
		const octane = fakeOctane([]);
		const config = {
			url: 'https://octane.example.com',
			sharedSpace: '1001',
			workspace: '1002',
			...FAKE_KEY,
			clientSecret: 'wrong'
		};
		await expect(
			withRequestLang('de', () => withOctane(config, (s) => s.search(''), octane.fetch))
		).rejects.toThrow(/^Anmeldung bei Octane: Octane hat den API-Zugriffsschlüssel/);
	});

	test('from a diagram of Signavio', () => {
		expect(() => inGerman(() => processOutline('<!DOCTYPE x>'))).toThrow(
			'Das Diagramm deklariert einen Dokumenttyp, den die App nicht liest.'
		);
	});

	test('for the address of an AI session and for sign-in', () => {
		expect(inGerman(() => sessionTarget({ address: 'ftp://x' }))).toMatch(
			/^Die Adresse muss mit http/
		);
		expect(inGerman(() => inviteRefusal('admin', null))).toBe(
			'Melde dich erneut an, um einen Admin einzuladen.'
		);
	});

	test('notes of a UFT import: German on the page, English in the plan', () => {
		const note = { kind: 'iterations', action: 'Login', rows: '1-3' } as const;
		expect(uftNoteText(note, 'de')).toMatch(/^UFT führt die Action „Login“/);
		expect(uftNoteText(note, 'en')).toMatch(/^UFT runs the action "Login"/);
	});
});
