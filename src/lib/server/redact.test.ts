import { describe, expect, test } from 'vitest';
import { redactor } from './redact.js';

describe('redactor', () => {
	test('masks every secret in strings, arrays and objects, but not in keys', () => {
		const redact = redactor(['pw', 'pw-long']);
		expect(redact('Fill "pw-long" then "pw"')).toBe('Fill "***" then "***"');
		expect(
			redact({ pw: ['a pw', { title: 'pw-long' }], count: 2, none: null, flag: true })
		).toEqual({ pw: ['a ***', { title: '***' }], count: 2, none: null, flag: true });
	});

	test('leaves values alone without secrets, and ignores empty ones', () => {
		const value = { title: 'Fill "x"' };
		expect(redactor([])(value)).toBe(value);
		expect(redactor([''])('text')).toBe('text');
	});

	test('masks a secret as a URL, a form, JSON and HTML write it', () => {
		const secret = 'p&w "Q"/+ä<';
		const redact = redactor([secret]);
		const shapes = [
			`https://sap.example/?pw=${encodeURIComponent(secret)}`,
			`user=u&${new URLSearchParams({ password: secret }).toString()}`,
			JSON.stringify({ body: secret }),
			'<input value="p&amp;w &quot;Q&quot;/+ä&lt;">'
		];
		for (const shape of shapes) {
			const out = redact(shape);
			expect(out).toContain('***');
			expect(out).not.toContain('Q');
		}
	});

	test('masks a secret in base64, and a login as its Basic header', () => {
		const redact = redactor(['s3cret-pw!'], [{ user: 'API_USER', password: 's3cret-pw!' }]);
		const alone = Buffer.from('s3cret-pw!').toString('base64');
		const basic = Buffer.from('API_USER:s3cret-pw!').toString('base64');
		expect(redact(`token ${alone}`)).toBe('token ***');
		expect(redact(`{"authorization":"Basic ${basic}"}`)).toBe('{"authorization":"Basic ***"}');
		// A login with no password adds nothing to mask.
		expect(redactor([], [{ user: 'u', password: '' }])('u:')).toBe('u:');
	});

	test('masks a base64 secret with the base64 text it stands in, and keeps the path before it', () => {
		const redact = redactor(['S3cret!Pass']);
		// `us:` is three bytes, so the secret's base64 text stands whole inside the longer one.
		const longer = Buffer.from('us:S3cret!Pass and more').toString('base64');
		expect(redact(`/path/${longer}`)).toBe('/path/***');
		expect(redact(`x_auth_${longer} next`)).toBe('x_auth_*** next');
		const url = Buffer.from('us:S3cret!Pass and more').toString('base64url');
		expect(redact(`?next=/sso/${url}&a=1`)).toBe('?next=/sso/***&a=1');
		// A secret whose base64 text is short is masked where it stands: words keep their rest.
		expect(redactor(['ab'])('PLAYWIxyz')).toBe('PLA***xyz');
	});
});
