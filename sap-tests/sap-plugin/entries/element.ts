// Which element of the page stands for a UI5 control that a locator matched, and which matches
// lie inside the locator's scope. Our own code, in place of the fork's
// getUniqueInteractableHTMLElements: that one took the first button, input or link anywhere inside
// the control, so a table row became its navigation button, a table the search field of its
// toolbar and a dialog its first button. Such a locator clicks the wrong thing and has none of
// the control's text.
import { isElementVisible } from '@injected/sap/domUtils';

/** What the fork looks for inside a control: the part of it a user acts on. */
const INTERACTABLE = 'button,select,input,[role=button],[role=checkbox],[role=radio],a,[role=link]';

/** Elements that take typing or a choice themselves. */
const TYPING = new Set(['INPUT', 'SELECT']);

interface Ui5Control {
	getMetadata(): { hasProperty(name: string): boolean; getName(): string };
	isA?(type: string): boolean;
	getDomRef?(): Element | null;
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

/**
 * A control a user puts a value into. UI5 marks these with the interface for form content (Input,
 * Select, CheckBox, SmartField, the fields and filter fields of sap.ui.mdc); older ones are known
 * by their `value` property. A table, a row, a dialog or a page is none.
 */
function isField(control: Ui5Control): boolean {
	try {
		return (
			control.isA?.('sap.ui.core.IFormContent') === true ||
			control.getMetadata().hasProperty('value')
		);
	} catch {
		return false;
	}
}

/**
 * Whether one of the elements belongs to another control of the same type: the control holds
 * controls of its own kind, as a side navigation entry holds its sub-entries.
 */
function holdsItsOwnKind(control: Ui5Control, inner: Element[], win: Window): boolean {
	try {
		const type = control.getMetadata().getName();
		return inner.some((element) => {
			const other = controlAt(element, win);
			return other !== undefined && other !== control && other.getMetadata().getName() === type;
		});
	} catch {
		return false;
	}
}

/**
 * The element for a matched control, given the control's root element:
 * - for a field, the element that takes the typing or the click: the one the control renders
 *   itself (the <input> of an Input), else the one of the control it wraps (SmartField, the
 *   filter field of a filter bar), as the fork does: `fill` needs that element;
 * - an <input> or <select> the control renders itself, whatever the control is;
 * - for a control that holds controls of its own kind (a side navigation entry with sub-entries),
 *   the part it renders itself (the entry's link): the middle of its root lies on a sub-entry,
 *   so a click on the root would open that one;
 * - otherwise the control's root. A row, a list, a table, a dialog or a page is not one of the
 *   buttons or check boxes in it, also not one it renders itself (the select-all cell of a grid
 *   table): its root has the control's text and its place on the screen.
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
	if (isField(control)) return own ?? candidates[0];
	if (own && TYPING.has(own.tagName)) return own;
	return own && holdsItsOwnKind(control, candidates, win) ? own : root;
}

/**
 * Where a chained search looks: inside the whole control when the scope is the element a UI5
 * locator resolved it to. An entry with sub-entries resolves to its link, and its sub-entries lie
 * beside that link, inside the entry's root. Any other scope stays as it is.
 */
function searchArea(scope: Node, win: Window): Node {
	if (scope.nodeType !== 1 /* an element */) return scope;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked above: an element
	const element = scope as Element;
	const root = controlAt(element, win)?.getDomRef?.();
	return root && root !== element && elementOf(root, win) === element ? root : scope;
}

/**
 * The elements of the matched controls, each once, and only those inside the scope: a locator
 * chained on another one (`row.getByRoleUI5(...)`) finds what is in that row. The fork searched
 * the whole page for any scope.
 */
export function elementsOf(roots: Element[], scope: Node, win: Window): Element[] {
	const area = searchArea(scope, win);
	const inScope = (element: Element) =>
		area.nodeType === 9 /* a document */ || area === element || area.contains(element);
	const found = new Set<Element>();
	for (const root of roots) if (inScope(root)) found.add(elementOf(root, win));
	return [...found];
}
