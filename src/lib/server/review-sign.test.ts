import { describe, expect, test } from 'vitest';
import { commentName, signedSource } from './review-sign.js';

describe("the reviewer's name in the comment of an AI-written test", () => {
	test('fills the placeholder or an empty name, and nothing else', () => {
		expect(signedSource('// KI-generiert, geprüft von: <Name>\ntest();', 'Ana')).toBe(
			'// KI-generiert, geprüft von: Ana\ntest();'
		);
		expect(signedSource('import x;\n// KI-generiert, geprüft von:\n', 'Ana')).toBe(
			'import x;\n// KI-generiert, geprüft von: Ana\n'
		);
		// A name is there already, or the file has no such comment.
		expect(signedSource('// KI-generiert, geprüft von: Bo\n', 'Ana')).toBeNull();
		expect(signedSource('test();', 'Ana')).toBeNull();
	});

	test('keeps a name to what a line comment can hold', () => {
		expect(commentName("Zoë  O'Brien-Müller")).toBe("Zoë O'Brien-Müller");
		expect(commentName('Eve\n*/ process.exit(1) //')).toBe('Eve process.exit 1');
		expect(signedSource('// KI-generiert, geprüft von: <Name>\n', '\n\t')).toBeNull();
	});
});
