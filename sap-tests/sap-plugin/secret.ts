// Typing a password without writing it into the test's records.
import { randomBytes } from 'node:crypto';
import type { Frame, Locator } from '@playwright/test';
import { isInsecureHttp } from './secure-url';

/**
 * Types `secret` into a password field (`<input type="password">`) without it showing up in the
 * step titles. `locator.fill(password)` puts the value into its title (`Fill "…"`), and so into
 * the HTML report of every run and the Test-App's run data.
 *
 * Here the value reaches the page through a binding with a random name that answers once and is
 * removed right after; the step list shows only "Evaluate". Only password fields are accepted:
 * they show dots in screenshots and videos, where any other field would show the value.
 *
 * A trace still holds the password, like any trace of a browser login: the page snapshots of later
 * steps record the field's value, and the network log records the login request.
 *
 * Like `fill`, it waits for the field to be visible and replaces what is in it. It refuses a page
 * loaded over http:// from another computer, a frame inside such a page, and a form that sends to
 * one: the password would cross the network unencrypted.
 */
export async function fillSecret(field: Locator, secret: string): Promise<void> {
	await field.waitFor();
	const handle = await field.elementHandle();
	const frame = await handle?.ownerFrame();
	if (!handle || !frame) throw new Error('fillSecret: the password field is gone');
	// The field's own document and every document around it: a login form can sit in a frame, and a
	// frame without an address of its own (srcdoc, about:blank, blob:) is as safe as the page it is in.
	for (let around: Frame | null = frame; around; around = around.parentFrame())
		refuseInsecure(around.url());
	// Where the form sends the password, when that is another address than the page's.
	// The attribute, not `form.action`: a field named "action" would stand in for that property.
	const action = await handle.evaluate((input) => {
		const target = input instanceof HTMLInputElement ? input.form?.getAttribute('action') : null;
		if (!target) return '';
		return URL.canParse(target, input.baseURI) ? new URL(target, input.baseURI).href : target;
	});
	if (action) refuseInsecure(action);
	const name = `__sapSecret_${randomBytes(12).toString('hex')}`;
	let handedOver = false;
	let askedFromOutside = false;
	// A binding is a function in every frame of the page. Only the field's own frame gets the value:
	// a frame of another origin (a widget, an advertisement) could otherwise ask first.
	const binding = await field.page().exposeBinding(name, (source) => {
		if (source.frame !== frame) {
			askedFromOutside = true;
			throw new Error('fillSecret: not for this frame');
		}
		// A second call means something else on the page asked for it.
		if (handedOver) throw new Error('fillSecret: the value was already handed over');
		handedOver = true;
		return secret;
	});
	try {
		await field.evaluate(async (element, bindingName) => {
			if (!(element instanceof HTMLInputElement) || element.type !== 'password') {
				throw new Error(
					'fillSecret: only for password fields (<input type="password">). Other fields show their value in screenshots and videos.'
				);
			}
			if (element.disabled || element.readOnly) {
				throw new Error('fillSecret: the password field is not editable');
			}
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-reflect-get -- the binding exposed above, a global whose name is made up at run time
			const read = Reflect.get(window, bindingName) as () => Promise<string>;
			const value = await read();
			element.focus();
			element.select();
			// Like typing: UI5 and other frameworks see the usual beforeinput and input events.
			if (!document.execCommand('insertText', false, value) || element.value !== value) {
				Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
					element,
					value
				);
				element.dispatchEvent(new Event('input', { bubbles: true }));
				element.dispatchEvent(new Event('change', { bubbles: true }));
			}
		}, name);
	} finally {
		await binding.dispose();
	}
	if (askedFromOutside)
		throw new Error(
			'fillSecret: another frame of the login page asked for the password. It did not get it, but a page that does this is not one to sign in on.'
		);
}

function refuseInsecure(address: string) {
	if (!isInsecureHttp(address)) return;
	const where = URL.canParse(address) ? new URL(address).origin : `"${address}"`;
	throw new Error(
		`fillSecret: ${where} is not https://, so the password would cross the network unencrypted. Use the system's https:// address.`
	);
}

/**
 * Types a value that is no secret but does not belong in the report either, such as a user name:
 * `locator.fill(value)` writes the value into its step title (`Fill "…"`); here the step is
 * "Evaluate". Like `fill`, it waits for the field and replaces what is in it.
 */
export async function typeQuietly(field: Locator, value: string): Promise<void> {
	await field.waitFor();
	await field.evaluate((element, text) => {
		if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement))
			throw new Error('typeQuietly: only for input fields');
		if (element.disabled || element.readOnly)
			throw new Error('typeQuietly: the field is not editable');
		element.focus();
		element.select();
		if (!document.execCommand('insertText', false, text) || element.value !== text) {
			const prototype =
				element instanceof HTMLInputElement
					? HTMLInputElement.prototype
					: HTMLTextAreaElement.prototype;
			Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, text);
			element.dispatchEvent(new Event('input', { bubbles: true }));
			element.dispatchEvent(new Event('change', { bubbles: true }));
		}
	}, value);
}
