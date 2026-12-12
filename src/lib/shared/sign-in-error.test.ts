import { describe, expect, test } from 'vitest';
import { signInErrorText } from './sign-in-error.js';

describe('why a passkey did not work', () => {
	test('is worded in the language of the person by its code', () => {
		// What the passkey client gives when the browser's dialog is closed: the browser's own text.
		const closed = {
			code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY',
			message: 'The operation either timed out or was not allowed.'
		};
		expect(signInErrorText(closed, 'de')).toBe(
			'Der Passkey-Dialog wurde geschlossen oder ist abgelaufen. Versuche es noch einmal.'
		);
		expect(signInErrorText(closed, 'en')).toBe(
			'The passkey dialog was closed or ran out of time. Try again.'
		);
		expect(signInErrorText({ code: 'PASSKEY_NOT_FOUND', message: 'Passkey not found' }, 'de')).toBe(
			'Diese App kennt den Passkey nicht. Melde dich mit einem an, den du hier erstellt hast, oder bitte einen Admin um einen Einladungslink.'
		);
		expect(signInErrorText({ code: 'BANNED_USER', message: 'You have been banned' }, 'de')).toBe(
			'Dein Zugang ist gesperrt. Wende dich an einen Admin von SAP Test Lab.'
		);
	});

	test('keeps the message of a code it does not know, which the app worded already or a library did', () => {
		// The app's own refusals come worded in the language of the request (auth.ts).
		const ours = { code: 'FORBIDDEN', message: 'Dieser Einladungslink gilt nicht mehr.' };
		expect(signInErrorText(ours, 'de')).toBe('Dieser Einladungslink gilt nicht mehr.');
		expect(signInErrorText({}, 'de')).toBe('Das hat nicht geklappt.');
	});
});
