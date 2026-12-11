// What a step or a failure is about, as data, and how each language says it. The step and failure
// sentences (step-text.ts, failure-text.ts) find the control and the value in the code; the
// catalogue of each language puts them into its own sentences, with its own articles and cases.

/**
 * A control on the screen.
 * - `noun`: a kind of control in English words from the code (`button`, `generic tile`), with what
 *   the person sees on it (`name`) or the record it shows (`of`).
 * - `quoted`: a text on the screen, no kind known (`“Material”`).
 * - `words`: a name from the code in English words (`reviews tile`).
 * - `some`: something unnamed (`an element on the screen`).
 * - `said`: as the recorder wrote it, which no language rewrites.
 */
/** A sentence with its full stop, for another one to follow. */
export const ended = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

export type Target =
	| { noun: string; name?: string; of?: string }
	| { quoted: string }
	| { words: string }
	| { some: 'element' | 'list' | 'result' }
	| { said: string };

/** A value a step enters or checks: a text, a saved setting by its name, or none known. */
export type Value = { text: string } | { setting: string } | { none: true };

/** `“text”` in English. */
const quoteEn = (text: string) => `“${text}”`;
/** `„text“` in German. */
export const quoteDe = (text: string) => `„${text}“`;

/** The first letter in upper case: a sentence that starts with a target. */
export const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// --- English -------------------------------------------------------------------------------------

const SOME_EN: Record<'element' | 'list' | 'result', string> = {
	element: 'an element on the screen',
	list: 'a list',
	result: 'a result'
};

/** A target in English: `the “Save” button`, `“Material”`, `the table`. */
export function targetEn(t: Target): string {
	if ('said' in t) return t.said;
	if ('quoted' in t) return quoteEn(t.quoted);
	if ('words' in t) return `the ${t.words}`;
	if ('some' in t) return SOME_EN[t.some];
	if (t.name !== undefined) return `the ${quoteEn(t.name)} ${t.noun}`;
	if (t.of !== undefined) return `the ${t.noun} of ${quoteEn(t.of)}`;
	return `the ${t.noun}`;
}

/** Settings the tests read at run time, as the parser shows them (`$SAP_URL`). */
const SETTINGS_EN: Record<string, string> = {
	SAP_URL: 'the SAP address',
	SAP_USERNAME: 'the SAP user',
	SAP_PASSWORD: 'the SAP password',
	ARIBA_URL: 'the Ariba address',
	ARIBA_USER: 'the Ariba user',
	ARIBA_PASS: 'the Ariba password',
	SAP_API_URL: 'the SAP services address',
	SAP_API_USERNAME: 'the SAP services user',
	SAP_API_PASSWORD: 'the SAP services password',
	SAP_CLIENT: 'the SAP client'
};

/** A value in English: saved settings by what they are, everything else quoted. */
export function valueEn(v: Value): string {
	if ('text' in v) return quoteEn(v.text);
	if ('setting' in v) return SETTINGS_EN[v.setting] ?? 'a saved value';
	return 'a value';
}

// --- German --------------------------------------------------------------------------------------

export type Case = 'nom' | 'acc' | 'dat';
type Gender = 'm' | 'f' | 'n';
/** A German noun with its gender; `oblique` for a noun that changes in the other cases. */
type Noun = { g: Gender; word: string; oblique?: string };

const DEFINITE: Record<Gender, Record<Case, string>> = {
	m: { nom: 'der', acc: 'den', dat: 'dem' },
	f: { nom: 'die', acc: 'die', dat: 'der' },
	n: { nom: 'das', acc: 'das', dat: 'dem' }
};
const INDEFINITE: Record<Gender, Record<Case, string>> = {
	m: { nom: 'ein', acc: 'einen', dat: 'einem' },
	f: { nom: 'eine', acc: 'eine', dat: 'einer' },
	n: { nom: 'ein', acc: 'ein', dat: 'einem' }
};

/**
 * Kinds of controls by the English words the code names them with (ARIA roles, UI5 control types,
 * helper names). A kind not listed keeps its English name.
 */
const NOUNS_DE: Record<string, Noun> = {
	button: { g: 'f', word: 'Schaltfläche' },
	field: { g: 'n', word: 'Feld' },
	element: { g: 'n', word: 'Element' },
	link: { g: 'm', word: 'Link' },
	textbox: { g: 'n', word: 'Textfeld' },
	input: { g: 'n', word: 'Eingabefeld' },
	'smart field': { g: 'n', word: 'Feld' },
	'search field': { g: 'n', word: 'Suchfeld' },
	searchbox: { g: 'n', word: 'Suchfeld' },
	'text area': { g: 'n', word: 'Textfeld' },
	checkbox: { g: 'n', word: 'Kontrollkästchen' },
	'check box': { g: 'n', word: 'Kontrollkästchen' },
	combobox: { g: 'n', word: 'Auswahlfeld' },
	'combo box': { g: 'n', word: 'Auswahlfeld' },
	select: { g: 'n', word: 'Auswahlfeld' },
	radio: { g: 'n', word: 'Optionsfeld' },
	'radio button': { g: 'n', word: 'Optionsfeld' },
	option: { g: 'f', word: 'Option' },
	switch: { g: 'm', word: 'Schalter' },
	heading: { g: 'f', word: 'Überschrift' },
	title: { g: 'm', word: 'Titel' },
	text: { g: 'm', word: 'Text' },
	label: { g: 'f', word: 'Beschriftung' },
	tab: { g: 'f', word: 'Registerkarte' },
	'icon tab filter': { g: 'f', word: 'Registerkarte' },
	table: { g: 'f', word: 'Tabelle' },
	grid: { g: 'f', word: 'Tabelle' },
	row: { g: 'f', word: 'Zeile' },
	'column list item': { g: 'f', word: 'Tabellenzeile' },
	cell: { g: 'f', word: 'Zelle' },
	gridcell: { g: 'f', word: 'Zelle' },
	list: { g: 'f', word: 'Liste' },
	listitem: { g: 'm', word: 'Listeneintrag' },
	'standard list item': { g: 'm', word: 'Listeneintrag' },
	menu: { g: 'n', word: 'Menü' },
	menuitem: { g: 'm', word: 'Menüeintrag' },
	dialog: { g: 'm', word: 'Dialog' },
	img: { g: 'n', word: 'Bild' },
	image: { g: 'n', word: 'Bild' },
	tile: { g: 'f', word: 'Kachel' },
	'generic tile': { g: 'f', word: 'Kachel' },
	slider: { g: 'm', word: 'Schieberegler' },
	spinbutton: { g: 'n', word: 'Zahlenfeld' },
	navigation: { g: 'f', word: 'Navigation' },
	group: { g: 'f', word: 'Gruppe' },
	paragraph: { g: 'm', word: 'Absatz' },
	status: { g: 'f', word: 'Statusanzeige' },
	message: { g: 'f', word: 'Meldung' }
};

const SOME_DE: Record<'element' | 'list' | 'result', Noun & { after?: string }> = {
	element: { g: 'n', word: 'Element', after: ' auf dem Bildschirm' },
	list: { g: 'f', word: 'Liste' },
	result: { g: 'n', word: 'Ergebnis' }
};

const form = (noun: Noun, c: Case) => (c === 'nom' ? noun.word : (noun.oblique ?? noun.word));

/**
 * A target in German, in the case the sentence needs: `die Schaltfläche „Sichern“` (nom),
 * `den Link „Weiter“` (acc), `dem Feld „Material“` (dat). A text alone needs no article.
 */
export function targetDe(t: Target, c: Case): string {
	if ('said' in t) return t.said;
	if ('quoted' in t) return quoteDe(t.quoted);
	if ('words' in t) return quoteDe(t.words);
	if ('some' in t) {
		const noun = SOME_DE[t.some];
		return `${INDEFINITE[noun.g][c]} ${form(noun, c)}${noun.after ?? ''}`;
	}
	const noun = NOUNS_DE[t.noun];
	if (!noun) {
		// A kind German has no word for here: the name it shows, with the kind as the code says it.
		if (t.name !== undefined) return `${quoteDe(t.name)} (${t.noun})`;
		return `${DEFINITE.n[c]} Element ${quoteDe(t.of ?? t.noun)}`;
	}
	const head = `${DEFINITE[noun.g][c]} ${form(noun, c)}`;
	if (t.name !== undefined) return `${head} ${quoteDe(t.name)}`;
	if (t.of !== undefined) return `${head} zu ${quoteDe(t.of)}`;
	return head;
}

/** Preposition and article as German joins them: `in dem` → `im`, `zu der` → `zur`. */
const JOINED: Record<string, string> = {
	'in dem': 'im',
	'in das': 'ins',
	'an dem': 'am',
	'bei dem': 'beim',
	'von dem': 'vom',
	'zu dem': 'zum',
	'zu der': 'zur'
};

/** A preposition with a target in its case: `prep('in', t, 'dat')` → `im Feld „Material“`. */
export function prepDe(preposition: string, t: Target, c: Case): string {
	const phrase = targetDe(t, c);
	const [article = '', ...rest] = phrase.split(' ');
	const joined = JOINED[`${preposition} ${article}`];
	return joined && rest.length > 0 ? `${joined} ${rest.join(' ')}` : `${preposition} ${phrase}`;
}

const SETTINGS_DE: Record<string, Noun> = {
	SAP_URL: { g: 'f', word: 'SAP-Adresse' },
	SAP_USERNAME: { g: 'm', word: 'SAP-Benutzer' },
	SAP_PASSWORD: { g: 'n', word: 'SAP-Passwort' },
	ARIBA_URL: { g: 'f', word: 'Ariba-Adresse' },
	ARIBA_USER: { g: 'm', word: 'Ariba-Benutzer' },
	ARIBA_PASS: { g: 'n', word: 'Ariba-Passwort' },
	SAP_API_URL: { g: 'f', word: 'Adresse der SAP-Services' },
	SAP_API_USERNAME: { g: 'm', word: 'Benutzer der SAP-Services' },
	SAP_API_PASSWORD: { g: 'n', word: 'Passwort der SAP-Services' },
	SAP_CLIENT: { g: 'm', word: 'SAP-Mandant', oblique: 'SAP-Mandanten' }
};

/** A value in German, in the case the sentence needs. */
export function valueDe(v: Value, c: Case): string {
	if ('text' in v) return quoteDe(v.text);
	if ('setting' in v) {
		const noun = SETTINGS_DE[v.setting];
		if (noun) return `${DEFINITE[noun.g][c]} ${form(noun, c)}`;
		return {
			nom: 'ein gespeicherter Wert',
			acc: 'einen gespeicherten Wert',
			dat: 'einem gespeicherten Wert'
		}[c];
	}
	return `${INDEFINITE.m[c]} Wert`;
}
