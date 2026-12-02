// Which element of the page stands for a UI5 control that a locator matched, and which matches
// lie inside the locator's scope. Our own code, in place of the fork's
// getUniqueInteractableHTMLElements: that one took the first button, input or link anywhere inside
// the control, so a table row became its navigation button, a table the search field of its
// toolbar and a dialog its first button. Such a locator clicks the wrong thing and has none of
// the control's text.
import { isElementVisible } from '@injected/sap/domUtils';

/** What the fork looks for inside a control: the part of it a user acts on. */
const INTERACTABLE = 'button,select,input,[role=button],[role=checkbox],[role=radio],a,[role=link]';

interface Ui5Control {
	getMetadata(): { hasProperty(name: string): boolean };
}
interface Ui5Window {
	sap?: {
		ui?: {
			require?: (
				module: string
			) => { closestTo?(element: Element): Ui5Control | undefined } | undefined;
			getCore?: () => { byId(id: string): Ui5Control | undefined };
		};
	};
}

/** The control an element of the page belongs to: the nearest one around it. */
function controlAt(element: Element, win: Window): Ui5Control | undefined {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- UI5's loader is a global of the page
	const ui = (win as unknown as Ui5Window).sap?.ui;
	const closest = ui?.require?.('sap/ui/core/Element')?.closestTo?.(element);
	if (closest) return closest;
	// UI5 before 1.106 has no closestTo: walk up to the first element that is a control's root.
	const core = ui?.getCore?.();
	for (let node: Element | null = element; node; node = node.parentElement) {
		const control = node.id ? core?.byId(node.id) : undefined;
		if (control) return control;
	}
	return undefined;
}

/** A control that holds one value (SmartField, StepInput): its input is another control inside. */
function isField(control: Ui5Control): boolean {
	try {
		return control.getMetadata().hasProperty('value');
	} catch {
		return false;
	}
}

/**
 * The element for a matched control, given the control's root element:
 * - the part a user acts on, when the control renders it itself (the <input> of an Input, the
 *   <button> inside a SearchField): `fill` and `click` need that element;
 * - for a field that wraps another control, that control's input, as the fork does;
 * - otherwise the control's root. A row, a list, a dialog or a page is not one of the buttons in
 *   it: its root has the control's text and its place on the screen.
 */
export function elementOf(root: Element, win: Window): Element {
	const candidates = [...root.querySelectorAll(INTERACTABLE)].filter((inner) =>
		isElementVisible(inner)
	);
	if (candidates.length === 0) return root;
	const control = controlAt(root, win);
	// No control to ask (should not happen for a match): keep what the fork did.
	if (!control) return candidates[0];
	const own = candidates.find((inner) => controlAt(inner, win) === control);
	if (own) return own;
	return isField(control) ? candidates[0] : root;
}

/**
 * The elements of the matched controls, each once, and only those inside the scope: a locator
 * chained on another one (`row.getByRoleUI5(...)`) finds what is in that row. The fork searched
 * the whole page for any scope.
 */
export function elementsOf(roots: Element[], scope: Node, win: Window): Element[] {
	const inScope = (element: Element) =>
		scope.nodeType === 9 /* a document */ || scope === element || scope.contains(element);
	const found = new Set<Element>();
	for (const root of roots) if (inScope(root)) found.add(elementOf(root, win));
	return [...found];
}
