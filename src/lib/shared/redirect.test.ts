import { describe, expect, test } from 'vitest';
import { safeRedirect, signInLink, signInTokens, tokensInFragment } from './redirect.js';

describe('safeRedirect', () => {
	test('a path on this app is kept, with its query and fragment', () => {
		expect(safeRedirect('/runs/1?x=2#steps')).toBe('/runs/1?x=2#steps');
	});

	test.each([
		null,
		'',
		'https://evil.example',
		'//evil.example',
		'/\\evil.example',
		'/\t/evil.example/login',
		'/\n/evil.example',
		'/\r\\evil.example',
		'/\t\\evil.example'
	])('%j leads to the start page, not to another site', (target) => {
		expect(safeRedirect(target, 'https://lab.example.com')).toBe('/');
	});
});

describe('sign-in tokens', () => {
	test('are read from the fragment, and from the query string of an older link', () => {
		expect(signInTokens(new URL('http://localhost/signin#invite=abc'))).toEqual({
			setup: null,
			invite: 'abc',
			recover: null
		});
		expect(signInTokens(new URL('http://localhost/signin?setup=old')).setup).toBe('old');
	});

	test('are put in the fragment of the links the app hands out', () => {
		const link = signInLink('https://lab.example.com', 'invite', 'a-b_c');
		expect(link).toBe('https://lab.example.com/signin#invite=a-b_c');
		expect(new URL(link).search).toBe('');
		expect(signInTokens(new URL(link)).invite).toBe('a-b_c');
		expect(signInTokens(new URL(signInLink('', 'setup', 'a+b c'), 'http://localhost')).setup).toBe(
			'a+b c'
		);
	});

	test('move out of the query string and leave the rest of it alone', () => {
		expect(tokensInFragment(new URL('http://localhost/signin?redirect=%2Fruns&recover=r1'))).toBe(
			'?redirect=%2Fruns#recover=r1'
		);
		expect(tokensInFragment(new URL('http://localhost/signin'))).toBe('');
	});
});
