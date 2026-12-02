// The engine behind page.getByRoleUI5: controls by type and property values. The search follows
// the fork's ui5RoleEngine (vendor/playwright-sap/injected/sap/ui5SelectorEngine.ts, Apache-2.0,
// Copyright Arpit Sureka) and uses its tree, its property reader and its value matcher unchanged.
// What differs is in ./element.ts: which element stands for a control, and the locator's scope.
import { createPropertyValueMatcher } from '@injected/sap/common';
import { parseAttributeSelector } from '@isomorphic/selectorParser';
import { checkSAPUI5, getPropertiesUsingControlId } from '@sap/common';
import { buildUI5XmlTree } from '@sap/src/UI5XML';
import { elementsOf } from './element';

export const engine = {
	queryAll(scope: Element | Document, selector: string): Element[] {
		const parsed = parseAttributeSelector(selector, true);
		const role = parsed.name;
		if (!role) throw new Error(`Role must not be empty`);
		const document = scope.ownerDocument || scope;
		const window = document?.defaultView;
		if (!window) throw new Error(`Window missing error UI5 Selector Engine`);
		if (!checkSAPUI5(window)) throw new Error(`SAP UI5 not found in page.`);

		const matches = createPropertyValueMatcher(role, parsed.attributes);
		const roots: Element[] = [];
		const visit = (node: Element) => {
			if (node.nodeName !== '' && node.nodeName.toLowerCase() === role.toLowerCase()) {
				const wanted =
					!parsed.attributes.length ||
					!matches ||
					matches(getPropertiesUsingControlId(node.id, window));
				const element = wanted ? document.getElementById(node.id) : null;
				if (element) roots.push(element);
			}
			for (const child of node.children) visit(child);
		};
		for (const child of buildUI5XmlTree(document, window).children) visit(child);
		return elementsOf(roots, scope, window);
	}
};
