# Flexible Column Layout tutorial app: products and suppliers

## Application Overview

Plan for the SAP Flexible Column Layout tutorial app (step 10, mock data). Three independent scenarios; each starts by opening the address in a fresh browser context, nothing is saved, posted or deleted.

**Address**
https://ui5.sap.com/test-resources/sap/f/demokit/tutorial/fcl/10/webapp/index.html (public, no sign-in, seed `sap-tests/tests/_agents/seed.spec.ts`, project `chromium`, test files under `sap-tests/tests/fiori/`, but the app is a public demokit page, so the test must not use the signed-in setup; reviewer to confirm the folder, `tests/fiori/demokit` is suggested by `sap-tests/CLAUDE.md`). The routes in the URL hash change with each action: `#/detail/<id>/TwoColumnsMidExpanded`, `#/detail/<id>/detailDetail/<n>/ThreeColumnsMidExpanded`, `#/page2`. Viewport as in the exploration: 1280 x 720 (three columns fit; on a narrow screen fewer columns show).

**Test data**

- `PRODUCT_NAME = 'Astro Laptop 1516'` (ID HT-1251, price 989.00 EUR, route id 115).
- `PRODUCT_SECOND = 'Astro Phone 6'` (HT-1252).
- `SEARCH_TERM = 'Astro'`: matches exactly these two products (`Astro Phone 6`, `Astro Laptop 1516`).
- `SUPPLIER_NAME = 'Titanium'` (first supplier in the Suppliers tab; the Suppliers tab lists the same 12 suppliers for the product I opened: Titanium, Technocom, Red Point Stores, Very Best Screens, Smartcards, Alpha Printers, Printer for All, Oxynum, Fasttech, Ultrasonic United, Speaker Experts, Brainsoft).
- Initial list: 123 products; the first rows unsorted are `10" Portable DVD player` (HT-2001), `7" Widescreen Portable DVD Player w MP3` (HT-2000), `Astro Laptop 1516`.
- No environment variables are needed.

**Locators and pitfalls**
The locators below are NOT checked for uniqueness: this session could not run Playwright locators, only read the control type and properties with `browser_evaluate`. The generator must check every one (`count()` after `page.waitForUI5()`) and add `.filter({ visible: true })` where UI5 keeps hidden twins.

- Sort button: `OverflowToolbarButton`, text `Sort` (icon `sap-icon://sort`). One click sorts the list by name descending (first rows `Wireless DSL Router / Repeater and Print Server`, `Wireless DSL Router / Repeater`, `Wireless DSL Router`); no dialog opens. A second click is expected to switch to ascending (the controller `onSort` toggles; not tried).
- Add button: `OverflowToolbarButton`, text `Add` (not used; it only adds, do not click).
- Search field: `SearchField`, no text or placeholder property; the toolbar has only one, so `getByRoleUI5('SearchField')` filtered to visible. After `Enter` the list filters in place.
- Product list: table `Table`; rows are `ColumnListItem` (type Navigation). The product name is in an `ObjectIdentifier` with `title` = product name and `text` = product ID (for example title `Astro Laptop 1516`, text `HT-1251`; bound to `Name`). Click the row by `ObjectIdentifier, title "Astro Laptop 1516"`; if that does not open the row, use `locateUI5Control` with `ancestor`/`bindingPath` for the `ColumnListItem`.
- Page title of the list: `Title`, text `Products (123)`.
- Product detail (second column) is an object page. Title: `Title`, text = product name (appears twice in the DOM, the heading and the collapsed title; use visible filter). Buttons in the header: `ToggleButton` text `Edit`, `Button` text `Delete`, `Button` text `Copy`, `Button` icon `sap-icon://action`. Do NOT click Edit, Delete or Copy (they change data or open edit mode). Tabs: `IconTabFilter` text `General Information` and `Suppliers`; the Suppliers tab is `role tab` named `Suppliers` in the snapshot. Labels on General Information: `Main Category`, `Subcategory`, `Price`, `Product ID`, `Description`, `Supplier`.
- Suppliers list: a `Table` inside the Suppliers tab; each row is a `ColumnListItem` (type Navigation) with an `ObjectIdentifier` whose `text` is the supplier name (title empty, bound to `text`). Click `ObjectIdentifier, text "Titanium"`.
- Third column: `Title`, text = supplier name (`Titanium`), and a link text `Navigate to next page...` (read with the visible text; the control type of the link was not read, probably `Link`). The link opens the route `#/page2`: a full page with only the heading `About supplier`.
- Layout: `FlexibleColumnLayout`, property `layout` = `OneColumn` at start, `TwoColumnsMidExpanded` after the product click, `ThreeColumnsMidExpanded` after the supplier click. Read it with `page.ui5ModelProperty` is NOT possible (it is a control property); assert the URL hash and the visible titles instead.
- Wait for the transitions: the column animation takes a moment; wait on the visible title of the new column, not on a timeout.
- Console shows 404 on `Component-preload.js` and blocked product images (`sdk.openui5.org`); this is normal and not a failure.

**Suspected defects**

1. Search does not update the count. After typing `Astro` and pressing Enter the table showed exactly two rows, but the list title still read `Products (123)`, also 1.5 s later. Expected `Products (2)`. Do not plan an assertion on `(123)` or `(2)`; scenario 1 only asserts the rows.
2. No way to use full screen or close a column. The assignment mentions full screen and closing columns, but in this app the three view controllers have only `onSearch, onAdd, onSort, onListItemPress` (list), `onSupplierPress, onEditToggleButtonPress` (detail) and `handleAboutPress` (supplier), and the object page title has no `navigationActions` (`__title4`, `__title1` and `__title6` all have 0). No visible control with a full-screen, exit-full-screen or close icon exists. I could not find any other way to close a column in the UI.
3. The `Navigate to next page...` link leads to `#/page2` ("About supplier"), an empty page with no back button; only browser back returns. Not asserted beyond the heading and the return by browser history; reviewer to decide whether that is intended.
4. The `Share` button (icon `sap-icon://action`) does nothing visible when clicked (no popover); not planned.

**Not explored**

- Full screen and closing columns (see defect 2): scenario 3 covers only what exists. If a version of the app with those buttons is available, add steps.
- Ascending sort (second click on Sort) was not tried; scenario 1 plans it with the expected order marked as to be checked by the generator run.
- Narrow screens (phone/tablet layouts with one or two columns).
- Edit, Add, Delete and Copy (they change mock data in the browser only, but are outside the three scenarios).
- General Information tab values were not read.
- The mock data does not persist across reloads.

## Test Scenarios

### 1. Flexible Column Layout: products and suppliers

**Seed:** `sap-tests/tests/_agents/seed.spec.ts`

#### 1.1. Search and sort the product list

**File:** `sap-tests/tests/fiori/demokit/fcl-search-sort.spec.ts`

**Steps:**

1. Open the address. Wait until the list title `Products (123)` (Title, text `Products (123)`) is visible. - expect: The page title is `SAP Flexible Column Layout App Tutorial`. - expect: Only the product list is shown (URL has no `#/detail`). - expect: Rows `Astro Laptop 1516` (HT-1251) and `10" Portable DVD player` (HT-2001) are visible.
2. Click the Sort button (OverflowToolbarButton, text `Sort`). - expect: The list is sorted by name descending: the first visible row title is `Wireless DSL Router / Repeater and Print Server` (HT-1117), before `Wireless DSL Router / Repeater` and `Wireless DSL Router`. - expect: `10" Portable DVD player` is no longer the first row.
3. Click the Sort button again. - expect: The list is sorted ascending (open for the generator run: confirm the first row, expected to be `10" Portable DVD player` or the alphabetically first name, and assert it only after seeing it).
4. Click into the SearchField (visible one), type `Astro` (SEARCH_TERM) and press Enter. - expect: Exactly two product rows are visible: `Astro Laptop 1516` (HT-1251) and `Astro Phone 6` (HT-1252). - expect: Rows such as `10" Portable DVD player` are not visible. - expect: Do not assert the count in the title (suspected defect 1).
5. Clear the search field (set the value to empty and press Enter). - expect: The full list returns: `10" Portable DVD player` or another non-Astro product is visible again.
6. Type `ZZZ-NO-MATCH` into the SearchField and press Enter. - expect: No product row (`ColumnListItem`) is visible in the table (the app shows no special empty text that I read; confirm the text during the run).

#### 1.2. Open a product in the second column and its supplier in the third

**File:** `sap-tests/tests/fiori/demokit/fcl-product-supplier.spec.ts`

**Steps:**

1. Open the address. Wait until `Products (123)` is visible. - expect: Only the first column is visible; the URL has no `#/detail`.
2. Click the row with ObjectIdentifier title `Astro Laptop 1516` (PRODUCT_NAME). - expect: The URL hash is `#/detail/115/TwoColumnsMidExpanded`. - expect: A second column shows the Title `Astro Laptop 1516` and the tabs `General Information` and `Suppliers`. - expect: The product list is still visible in the first column (narrower: the Add/Sort buttons collapse to a `...` button in this layout, so do not rely on Sort here).
3. On the General Information tab check the labels `Main Category`, `Subcategory`, `Price`, `Product ID`, `Description`, `Supplier`; the price ObjectNumber shows `EUR 989`. - expect: All six labels are visible; the price shows `EUR 989`.
4. Click the `Suppliers` tab (IconTabFilter, text `Suppliers`). - expect: A table with 12 suppliers is shown, starting with `Titanium`, `Technocom`, `Red Point Stores`.
5. Click the supplier row with ObjectIdentifier text `Titanium` (SUPPLIER_NAME). - expect: The URL hash is `#/detail/115/detailDetail/0/ThreeColumnsMidExpanded`. - expect: A third column is visible with Title `Titanium` and the link `Navigate to next page...`. - expect: The first and second columns are still visible (list and `Astro Laptop 1516`).
6. In the first column click another product row, `Astro Phone 6`, if it is visible, otherwise search for `Astro` first and click it. - expect: The second column shows the Title `Astro Phone 6`. - expect: Open for the generator run: whether the third column stays on `Titanium` or closes; assert only what is seen and report it.

#### 1.3. Third column: navigate to the supplier page and return, column layout by route

**File:** `sap-tests/tests/fiori/demokit/fcl-columns-navigation.spec.ts`

**Steps:**

1. Open the address, click the row `Astro Laptop 1516`, click the `Suppliers` tab, click supplier `Titanium`. - expect: The URL hash is `#/detail/115/detailDetail/0/ThreeColumnsMidExpanded` and Title `Titanium` is visible in the third column.
2. Click the link `Navigate to next page...` in the third column. - expect: The URL hash is `#/page2`. - expect: The heading `About supplier` is visible and the three columns are gone.
3. Go back with the browser history (`page.goBack()`). - expect: The three-column view with `Astro Laptop 1516` and `Titanium` is shown again, or the two-column view; confirm during the run and assert what is shown.
4. Open the address `...index.html#/detail/115/TwoColumnsMidExpanded` directly (new navigation from the address, fresh page). - expect: The first and second columns are visible, Title `Astro Laptop 1516` is in the second column, no third column.
