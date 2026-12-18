// What the smoke tests open: the critical transactions and Fiori apps of the landscape, and where
// its launchpad is (tests/webgui/smoke.spec.ts, tests/fiori/smoke.spec.ts; README, "Smoke tests").
// Each entry names something of its first screen, so the test knows it opened: for a transaction a
// field (its technical name, as in `field(page, …)` of helpers/webgui.ts), for an app a UI5 control
// type (as in `page.getByRoleUI5`). Add a transaction or app here when a business process depends
// on it. Nothing here is test data: transaction codes and app intents are SAP's names, not values
// of one system. Which apps a release has, and their intents, can differ between releases (Manage
// Sales Orders and its Version 2): change the list here when the landscape's release differs.

/** A transaction and a field of its first screen, a text field with input help (ctxt). */
export type SmokeTransaction = { tcode: string; field: string };

/**
 * A Fiori app: its launchpad intent (semantic object-action) and a control type its first screen
 * shows, such as the filter bar of a list report.
 */
export type SmokeApp = { name: string; intent: string; control: string };

/**
 * The Fiori launchpad's path on the host of SAP_URL when the test data names no other: a system's
 * values file sets its own as `launchpad` of 'fiori-draft-app-sales-order' (test-data/catalog.ts).
 */
export const defaultLaunchpad = '/sap/bc/ui2/flp';

/** The transactions the tests in tests/webgui go through. */
export const transactions: SmokeTransaction[] = [
	{ tcode: 'VA01', field: 'VBAK-AUART' },
	{ tcode: 'VA02', field: 'VBAK-VBELN' },
	{ tcode: 'VA03', field: 'VBAK-VBELN' },
	{ tcode: 'F-02', field: 'BKPF-BLDAT' },
	{ tcode: 'FB03', field: 'RF05L-BELNR' },
	{ tcode: 'FB08', field: 'RF05A-BELNS' }
];

/** The apps the tests in tests/fiori go through. */
export const apps: SmokeApp[] = [
	// Fiori elements for OData V4: its list report starts with the filter bar (sap.ui.mdc.FilterBar).
	{ name: 'Manage Sales Orders - Version 2', intent: 'SalesOrder-manageV2', control: 'FilterBar' }
];
