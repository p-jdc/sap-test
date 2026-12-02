// The engine behind page.locateUI5: controls by an XPath over the UI5 control tree. The search is
// the fork's (vendor/playwright-sap, Apache-2.0, Copyright Arpit Sureka); which element stands for
// a control, and the locator's scope, are in ./element.ts.
import { checkSAPUI5 } from '@sap/common';
import { buildUI5XmlTree } from '@sap/src/UI5XML';
import { findElementsUsingXpath } from '@sap/src/UI5Xpath';
import { elementsOf } from './element';

export const engine = {
	queryAll(scope: Element | Document, selector: string): Element[] {
		const document = scope.ownerDocument || scope;
		const window = document?.defaultView;
		if (!window) throw new Error(`Window missing error UI5 Selector Engine`);
		if (!checkSAPUI5(window)) throw new Error(`SAP UI5 not found in page.`);
		const roots: Element[] = [];
		for (const node of findElementsUsingXpath(buildUI5XmlTree(document, window), selector)) {
			// The node belongs to the tree built above, not to the page.
			const element = document.getElementById(node.id);
			if (element) roots.push(element);
		}
		return elementsOf(roots, scope, window);
	}
};
