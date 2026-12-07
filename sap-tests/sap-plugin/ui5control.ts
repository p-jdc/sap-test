// SPIKE. A locator that takes a UI5 control selector, the format OPA5 and wdi5 use and that UI5's
// own sap.ui.test.RecordReplay generates. Unlike getByRoleUI5 it can say "the control inside the
// list item bound to /Products('HT-2001')", so it needs no position. UI5 resolves the selector
// itself; nothing here is from the Playwright-SAP fork.

/** A UI5 control selector, as documented for sap.ui.test.RecordReplay and OPA5's waitFor. */
export type UI5ControlSelector = {
	id?: string;
	controlType?: string;
	viewName?: string;
	viewId?: string;
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- the properties of any UI5 control: which ones and of what type is up to the control
	properties?: Record<string, unknown>;
	bindingPath?: { path?: string; propertyPath?: string; modelName?: string };
	i18NText?: { propertyName: string; key: string; modelName?: string };
	labelFor?: { text?: string; key?: string; modelName?: string };
	ancestor?: UI5ControlSelector;
	descendant?: UI5ControlSelector;
	/** A control next to it: its selector, then options such as `{ level: 0 }`. */
	sibling?:
		| UI5ControlSelector
		| [UI5ControlSelector, { level?: number; prev?: boolean; next?: boolean }?];
	/** Which part of the control to act on, e.g. `{ idSuffix: 'inner' }`; 'root' is all of it. */
	interaction?: 'root' | 'focus' | 'press' | 'auto' | { idSuffix?: string };
	searchOpenDialogs?: boolean;
};

export const UI5_CONTROL_ENGINE = 'ui5control';

/** The selector string for page.locator(). The JSON is the engine's whole body. */
export const ui5ControlSelector = (selector: UI5ControlSelector) =>
	`${UI5_CONTROL_ENGINE}=${JSON.stringify(selector)}`;

type ControlFinder = { _findElements(selector: unknown): Element[] };
type AutoWaiter = { hasToWait(): boolean };
type Ui5Control = { getDomRef(): Element | null; getMetadata(): { getName(): string } };
type Ui5Element = { closestTo?(element: Element): Ui5Control | undefined };
/** What the page's `sap` global holds that the engine uses. */
type Ui5Globals = {
	ui?: { require?: Ui5Require; getCore?: () => { byId(id: string): Ui5Control | undefined } };
};
type Ui5Require = {
	(module: 'sap/ui/core/Element'): Ui5Element | undefined;
	(module: 'sap/ui/test/_ControlFinder'): ControlFinder | undefined;
	(module: 'sap/ui/test/autowaiter/_autoWaiter'): AutoWaiter | undefined;
	(modules: string[]): void;
};

/**
 * The engine, for selectors.register(). Runs in the page. Selector engines must answer
 * synchronously, and UI5's public RecordReplay.findAllDOMElementsByControlSelector is async, so
 * this calls the finder behind it (sap/ui/test/_ControlFinder, private API).
 *
 * Like OPA5 it finds nothing while UI5 is busy (open request, timer, rendering) or the modules are
 * still loading. Playwright retries, so a locator waits for the app to come to rest: without that,
 * a step right after page load acts on a control that UI5 is about to render again, and typed
 * text is lost.
 */
export function ui5ControlEngine() {
	/**
	 * The root of the control around the scope when that control holds controls of its own kind
	 * (a side navigation entry with sub-entries); any other scope as it is. Inside the engine,
	 * because Playwright runs the engine from its source, without imports. Finds controls as
	 * entries/element.ts does: with closestTo, or before UI5 1.106 by walking up to a control's root.
	 */
	// oxlint-disable-next-line unicorn/consistent-function-scoping -- the engine runs from its own source in the page: an outer function does not exist there
	function searchArea(scope: Node, ui5: Ui5Globals): Node {
		if (scope.nodeType !== 1 /* an element */) return scope;
		const ui5Element = ui5.ui?.require?.('sap/ui/core/Element');
		const core = ui5.ui?.getCore?.();
		const controlAt = (element: Element): Ui5Control | undefined => {
			if (ui5Element?.closestTo) return ui5Element.closestTo(element);
			for (let node: Element | null = element; node; node = node.parentElement) {
				const control = node.id ? core?.byId(node.id) : undefined;
				if (control) return control;
			}
			return undefined;
		};
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked above: an element
		const element = scope as Element;
		const control = controlAt(element);
		const controlRoot = control?.getDomRef();
		if (!control || !controlRoot || controlRoot === element) return scope;
		const type = control.getMetadata().getName();
		const holdsOwnKind = [...controlRoot.querySelectorAll('[data-sap-ui]')].some((inner) => {
			const other = controlAt(inner);
			return other !== undefined && other !== control && other.getMetadata().getName() === type;
		});
		return holdsOwnKind ? controlRoot : scope;
	}

	return {
		queryAll(root: Node, body: string): Element[] {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- UI5's loader is a global of the page; ui5.ts declares it without these two modules
			const require = (window as unknown as { sap?: { ui?: { require?: Ui5Require } } }).sap?.ui
				?.require;
			if (!require) throw new Error('SAP UI5 not found in page');
			const finder = require('sap/ui/test/_ControlFinder');
			const autoWaiter = require('sap/ui/test/autowaiter/_autoWaiter');
			if (!finder || !autoWaiter) {
				require(['sap/ui/test/_ControlFinder', 'sap/ui/test/autowaiter/_autoWaiter']);
				return [];
			}
			if (!document.querySelector('[data-sap-ui-area] > *') || autoWaiter.hasToWait()) return [];
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the selector is written by ui5ControlSelector
			const selector = JSON.parse(body) as { controlType?: string; id?: string };
			let found: Element[];
			try {
				// oxlint-disable-next-line no-underscore-dangle -- UI5's name
				found = finder._findElements(selector);
			} catch (error) {
				// Without a control type UI5 tries the selector on everything it knows, also on what
				// is no control, and its matchers (bindingPath above all) then fail with a TypeError
				// from inside UI5 that says nothing about the selector.
				const hint =
					selector.controlType || selector.id
						? ''
						: ' The selector names no controlType: add one, e.g. controlType: "sap.m.ColumnListItem".';
				throw new Error(
					`UI5 could not evaluate the control selector ${body}.${hint} UI5 said: ${error instanceof Error ? error.message : String(error)}`,
					{ cause: error }
				);
			}
			// Chained on an entry with sub-entries, the scope is the entry's link (what getByRoleUI5
			// resolves it to), and the sub-entries lie beside it: search the whole entry.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- UI5's globals of the page
			const area = searchArea(root, (window as unknown as { sap?: Ui5Globals }).sap ?? {});
			return found.filter((element) => area === element || area.contains(element));
		}
	};
}

/**
 * A data point of a chart (sap.viz: VizFrame and the charts built on it), by the values it stands
 * for: its dimensions and, when the chart shows several measures, `measureNames`. For example
 * `{ 'Item Category': 'Pop', measureNames: 'Revenue' }`.
 */
export type UI5ChartPoint = Record<string, string>;

export const UI5_CHART_POINT_ENGINE = 'ui5chartpoint';

/** The selector string for `locator()` on the chart's locator. */
export const ui5ChartPointSelector = (point: UI5ChartPoint) =>
	`${UI5_CHART_POINT_ENGINE}=${JSON.stringify(point)}`;

/**
 * The engine, for selectors.register(). Runs in the page. A chart draws its bars, points and
 * slices as SVG shapes that are no UI5 controls and carry no text, so neither UI5 nor a standard
 * locator can name one. The chart library (D3) keeps the record each shape stands for on the
 * shape's element; this finds the shapes whose record has the given values.
 *
 * A chart with value labels draws each label over the middle of its bar, where a click would land.
 * The label belongs to the data point (same record, a click on it selects the point), so while the
 * label covers the middle of the shape the label is what this returns.
 */
export function ui5ChartPointEngine() {
	return {
		queryAll(root: Element | Document, body: string): Element[] {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the selector is written by ui5ChartPointSelector
			const wanted = Object.entries(JSON.parse(body) as Record<string, string>);
			const shapes = [...root.querySelectorAll('.v-datapoint')].filter((shape) => {
				// D3 keeps the record a shape stands for on a property of its own on the element.
				// oxlint-disable-next-line no-underscore-dangle -- D3's name
				const record: unknown = '__data__' in shape ? shape.__data__ : undefined;
				if (typeof record !== 'object' || record === null) return false;
				const values = new Map<string, unknown>(Object.entries(record));
				return wanted.every(([name, value]) => String(values.get(name)) === value);
			});
			return shapes.map((shape) => {
				const box = shape.getBoundingClientRect();
				const label = document
					.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
					?.closest('.v-datalabel');
				const own =
					label?.getAttribute('data-datapoint-id') === shape.getAttribute('data-datapoint-id');
				return label && own ? label : shape;
			});
		}
	};
}
