import { describe, expect, test } from 'vitest';
import { extraTexts, missingTexts, segments, texts, withEnglish } from './catalogue.js';
import { de } from './de.js';
import { prepDe, targetDe, valueDe } from './grammar.js';
import { isLang, locale } from './lang.js';

describe('the catalogue', () => {
	// A text German lacks would show in English: this check finds it before a person does.
	test('German has every text English has, and no other', () => {
		expect(missingTexts(de)).toEqual([]);
		expect(extraTexts(de)).toEqual([]);
	});

	test('a text a language lacks falls back to English', () => {
		expect(missingTexts({ home: { title: 'Start' } })).toContain('home.runAll');
		const partial = withEnglish({ home: { title: 'Start' } });
		expect(partial.home.title).toBe('Start');
		expect(partial.home.runAll).toBe(texts('en').home.runAll);
		expect(partial.nav.runs).toBe('Results');
		expect(texts('de').home.title).toBe('Start');
		expect(texts('en').home.title).toBe('Home');
	});

	test('splits a text at the places for links', () => {
		expect(segments('Check it in {settings}; then {again}.')).toEqual([
			{ text: 'Check it in ' },
			{ slot: 'settings' },
			{ text: '; then ' },
			{ slot: 'again' },
			{ text: '.' }
		]);
		expect(segments('No link')).toEqual([{ text: 'No link' }]);
		expect(segments('Plans go to `sap-tests/specs`.')).toEqual([
			{ text: 'Plans go to ' },
			{ code: 'sap-tests/specs' },
			{ text: '.' }
		]);
	});

	test('knows its languages and their formats', () => {
		expect(isLang('de')).toBe(true);
		expect(isLang('fr')).toBe(false);
		expect(locale('en')).toBeUndefined();
		expect(locale('de')).toMatch(/^de-/);
	});
});

describe('German noun phrases', () => {
	test('take the article of their gender and case', () => {
		const save = { noun: 'button', name: 'Sichern' };
		expect(targetDe(save, 'nom')).toBe('die Schaltfläche „Sichern“');
		expect(targetDe({ noun: 'link', name: 'Weiter' }, 'acc')).toBe('den Link „Weiter“');
		expect(targetDe({ noun: 'field', name: 'Material' }, 'dat')).toBe('dem Feld „Material“');
		expect(targetDe({ noun: 'table', of: '/Products(1)' }, 'nom')).toBe(
			'die Tabelle zu „/Products(1)“'
		);
		expect(targetDe({ some: 'element' }, 'acc')).toBe('ein Element auf dem Bildschirm');
		expect(targetDe({ quoted: 'Material' }, 'dat')).toBe('„Material“');
	});

	test('keep a kind German has no word for, by its name in the code', () => {
		expect(targetDe({ noun: 'object number', name: '42' }, 'acc')).toBe('„42“ (object number)');
		expect(targetDe({ noun: 'object number' }, 'nom')).toBe('das Element „object number“');
	});

	test('join a preposition and its article', () => {
		expect(prepDe('in', { noun: 'field', name: 'Material' }, 'acc')).toBe('ins Feld „Material“');
		expect(prepDe('in', { noun: 'list' }, 'dat')).toBe('in der Liste');
		expect(prepDe('zu', { noun: 'field', name: 'A' }, 'dat')).toBe('zum Feld „A“');
		expect(prepDe('in', { quoted: 'Material' }, 'acc')).toBe('in „Material“');
	});

	test('name saved settings by what they are', () => {
		expect(valueDe({ setting: 'SAP_USERNAME' }, 'acc')).toBe('den SAP-Benutzer');
		expect(valueDe({ setting: 'SAP_CLIENT' }, 'acc')).toBe('den SAP-Mandanten');
		expect(valueDe({ setting: 'OTHER' }, 'acc')).toBe('einen gespeicherten Wert');
		expect(valueDe({ none: true }, 'acc')).toBe('einen Wert');
		expect(valueDe({ text: 'abc' }, 'nom')).toBe('„abc“');
	});
});
