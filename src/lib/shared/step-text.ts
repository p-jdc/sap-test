import { texts } from './i18n/catalogue.js';
import { targetDe, targetEn, type Target, type Value } from './i18n/grammar.js';
import type { Lang } from './i18n/lang.js';
import type { LocatorInfo, StepWords } from './types';

/** `GenericTile`, `reviewsTile`, `SAP_USERNAME` → `generic tile`, `reviews tile`, `sap username`. */
function words(name: string): string {
	return name
		.replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replaceAll(/[_.-]+/g, ' ')
		.trim()
		.toLowerCase();
}

function sentence(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A step's value: a saved setting (`$SAP_URL`) by its name, everything else as text. */
function valueOf(value: string | undefined): Value {
	if (value === undefined) return { none: true };
	const saved = /^\$([A-Z0-9_]+)$/.exec(value);
	if (saved) return { setting: saved[1] ?? '' };
	return { text: value };
}

const STRING = String.raw`(?<q>['"\`])(?<text>(?:\\.|(?!\k<q>).)*?)\k<q>`;
const FIRST_ARG = new RegExp(String.raw`^(\w+)\(\s*(?:${STRING})?`);
const PROPERTY = new RegExp(String.raw`\b\w+\s*:\s*${STRING}`, 'g');
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Helper functions whose name says what kind of control they find. */
const HELPER_NOUN: Record<string, string> = { button: 'button', input: 'field', field: 'field' };

/** `sap.m.Button` → `button`. */
const typeNoun = (controlType: string | undefined) =>
	controlType ? words(controlType.slice(controlType.lastIndexOf('.') + 1)) : 'element';

const CONTROL_SELECTOR = /(?:locateUI5Control|ui5ControlSelector)\((?<selector>.*)/s;
const quoted = (key: string) => new RegExp(String.raw`\b${key}\s*:\s*${STRING}`);
const inObject = (key: string, inner: string) =>
	new RegExp(String.raw`\b${key}\s*:\s*\{[^}]*?\b${inner}\s*:\s*${STRING}`);

/**
 * A UI5 control selector (locateUI5Control, as the recorder writes it) as a target. The control is
 * named by what a person sees of it where the selector says so (its label, a text), otherwise by
 * its text key, the record it shows or its ID. What it sits in (`ancestor`) is left out.
 */
function controlTarget(selector: string): Target {
	const own = selector.split(/\b(?:ancestor|sibling|descendant)\s*:/)[0] ?? selector;
	const text = (pattern: RegExp) => pattern.exec(own)?.groups?.text?.replaceAll(/\\(.)/g, '$1');
	const noun = typeNoun(text(quoted('controlType')));

	const label = text(inObject('labelFor', 'text'));
	if (label) return { noun, name: label };
	const properties = /\bproperties\s*:\s*\{(?<body>.*)/s.exec(own)?.groups?.body ?? '';
	const shown = [...properties.matchAll(PROPERTY)].map((m) => m.groups?.text).find(Boolean);
	if (shown) return { noun, name: shown };
	const key = text(inObject('i18NText', 'key'));
	if (key) return { noun, name: words(key) };
	const record = text(inObject('bindingPath', 'path'));
	if (record) return { noun, of: record };
	const id = text(quoted('id'));
	// `container-cart---checkoutView--creditCardNumber` → the credit card number
	if (id) return { words: words(id.slice(id.lastIndexOf('--') + 2)) };
	return { noun };
}

/**
 * What the recorder noted the person saw (`the "Go" button`), as a target where it has the form
 * the recorder writes, so that every language words it; else as it is.
 */
function shownTarget(shown: string): Target {
	const named = /^the "([^"]*)" ([a-z][a-z ]*)$/.exec(shown);
	if (named) return { noun: named[2] ?? 'element', name: named[1] ?? '' };
	const bare = /^"([^"]*)"$/.exec(shown);
	if (bare) return { quoted: bare[1] ?? '' };
	const plain = /^the ([a-z][a-z ]*)$/.exec(shown);
	if (plain) return { noun: plain[1] ?? 'element' };
	return { said: shown.replaceAll(/"([^"]*)"/g, '“$1”') };
}

/**
 * What a locator points at: a control by its kind and name, a text, a name from the code.
 * Undefined when only code identifies the element (CSS, XPath, an SAP screen path, a test id).
 */
export function targetOf(locator: LocatorInfo | undefined): Target | undefined {
	if (!locator) return undefined;
	// What the recording person saw, as the recorder noted it: `the "Go" button`.
	if (locator.shown) return shownTarget(locator.shown);
	const { kind, display } = locator;
	if (
		kind === 'css' ||
		kind === 'xpath' ||
		kind === 'ui5-xpath' ||
		kind === 'sid-path' ||
		kind === 'testid'
	) {
		return undefined;
	}
	// A variable that holds a locator: `reviewsTile` → the reviews tile.
	if (IDENTIFIER.test(display)) return { words: words(display) };

	const control = CONTROL_SELECTOR.exec(display)?.groups?.selector;
	if (control) return controlTarget(control);

	const call = FIRST_ARG.exec(display);
	if (!call) return undefined;
	const method = call[1] ?? '';
	const first = call.groups?.text;

	if (method === 'getByRole' || method === 'getByRoleUI5' || method === 'getByRoleSID') {
		// The first non-empty text property names the control: { name: 'Save' }, { text: 'Save' }.
		const name = [...display.matchAll(PROPERTY)].map((m) => m.groups?.text).find(Boolean);
		const role = first ? words(first) : 'element';
		return name ? { noun: role, name } : { noun: role };
	}
	if (!first) return undefined;
	const noun = locator.helper ? HELPER_NOUN[locator.helper] : undefined;
	return noun ? { noun, name: first } : { quoted: first };
}

/**
 * What a locator points at, in words: `the “Save” button`, `“Material”`, `the table`; in German
 * as the subject of a sentence. Undefined when only code identifies the element.
 */
export function targetText(
	locator: LocatorInfo | undefined,
	lang: Lang = 'en'
): string | undefined {
	const target = targetOf(locator);
	if (!target) return undefined;
	return lang === 'en' ? targetEn(target) : targetDe(target, 'nom');
}

const ELEMENT: Target = { some: 'element' };

function navigateText(step: StepWords, lang: Lang): string {
	const t = texts(lang).step;
	switch (step.action) {
		case 'setContent':
			return t.demoPage;
		case 'reload':
			return t.reload;
		case 'goBack':
			return t.back;
		case 'goForward':
			return t.forward;
		default: {
			const { value } = step;
			if (!value) return t.openAny;
			try {
				return t.openHost(new URL(value).host);
			} catch {
				// Not a full address: a saved setting ($SAP_URL) or a path inside the system.
				return t.openValue(valueOf(value));
			}
		}
	}
}

function waitText(step: StepWords, lang: Lang): string {
	const t = texts(lang).step;
	const ms = Number(step.value);
	if (step.action === 'waitForTimeout' && Number.isFinite(ms) && ms > 0)
		return t.waitSeconds(ms / 1000);
	return t.waitReady;
}

function actionText(step: StepWords, lang: Lang): string {
	const t = texts(lang).step;
	const target = targetOf(step.locator) ?? ELEMENT;
	const value = valueOf(step.value);
	switch (step.action) {
		case 'click':
		case 'tap':
			return t.click(target);
		case 'dblclick':
			return t.dblclick(target);
		case 'fill':
		case 'fillSecret':
		case 'type':
		case 'pressSequentially':
			return step.value === '' ? t.clear(target) : t.fill(value, target);
		case 'clear':
			return t.clear(target);
		case 'check':
			return t.check(target);
		case 'uncheck':
			return t.uncheck(target);
		case 'selectOption':
			return t.choose(value, target);
		case 'hover':
			return t.hover(target);
		case 'focus':
			return t.focus(target);
		case 'blur':
			return t.blur(target);
		case 'setInputFiles':
			return t.upload(target);
		case 'dragTo':
			return t.drag(target);
		case 'press':
		case 'keyboard.press':
			return t.press(step.value ?? '');
		case 'keyboard.type':
			return t.type(value);
		default:
			return t.action(words(step.action), target);
	}
}

const PROPERTY_PATH = /^([A-Za-z_$][\w$]*)(?:\.[A-Za-z_$][\w$]*)*$/;

/** A checked value: `products.length` → the products; an expression → a result. */
function valueSubject(display: string): Target {
	const name = PROPERTY_PATH.exec(display)?.[1];
	return name ? { words: words(name) } : { some: 'result' };
}

function assertText(step: StepWords, lang: Lang): string {
	const t = texts(lang).step;
	const negated = step.action.startsWith('not.');
	const matcher = negated ? step.action.slice(4) : step.action;
	const target = targetOf(step.locator) ?? ELEMENT;

	if (matcher === 'toHaveURL') return t.url(negated);
	if (matcher === 'toHaveTitle') return t.pageTitle(valueOf(step.value), negated);
	if (matcher === 'toHaveValue' && step.value === '') {
		const [empty = '', notEmpty = ''] = t.states.toBeEmpty ?? [];
		return t.state(target, negated ? notEmpty : empty);
	}
	const states = t.states[matcher];
	if (states) return t.state(target, states[negated ? 1 : 0]);
	if (matcher === 'toHaveText') return t.says(target, valueOf(step.value), negated);
	if (matcher === 'toContainText') return t.contains(target, valueOf(step.value), negated);
	if (matcher === 'toHaveValue') return t.hasValue(target, valueOf(step.value), negated);
	if (matcher === 'toHaveCount') return t.count(target, step.value ?? '', negated);
	// Any other matcher on something that is not a locator checks a value the test read or computed.
	if (step.locator?.kind === 'other') {
		return t.checkThis(targetOf(step.locator) ?? valueSubject(step.locator.display));
	}
	return t.checkThis(target);
}

function otherText(step: StepWords, lang: Lang): string {
	const t = texts(lang).step;
	const call = t.service[step.action];
	if (call) return step.value ? t.serviceOn(call, words(step.value)) : call;
	switch (step.action) {
		case 'ui5BoundData':
			return t.boundData(targetOf(step.locator) ?? { some: 'list' });
		case 'ui5ModelProperty':
			return t.modelProperty(targetOf(step.locator) ?? ELEMENT);
		case 'ui5HasPendingChanges':
			return t.pendingChanges;
		case 'for':
		case 'while':
		case 'do':
			return t.repeat;
		case 'if':
		case 'switch':
			return t.depending;
		case 'try':
			return t.tryNext;
		default:
			return sentence(words(step.action)) || t.other;
	}
}

const TEXT: Record<StepWords['kind'], (step: StepWords, lang: Lang) => string> = {
	navigate: navigateText,
	login: (_, lang) => texts(lang).step.login,
	wait: waitText,
	action: actionText,
	assert: assertText,
	// What the people who wrote the test called the group or the helper stays as they wrote it.
	group: (step, lang) => step.value ?? texts(lang).step.group,
	helper: (step) => sentence(words(step.action)) + (step.value ? `: ${step.value}` : ''),
	other: otherText
};

/** One test step as a sentence a person who does not read code can follow. */
export function describeStep(step: StepWords, lang: Lang = 'en'): string {
	// oxlint-disable-next-line secure-coding/detect-object-injection -- step.kind is one of the step kinds this file lists
	return TEXT[step.kind](step, lang);
}
