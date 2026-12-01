# Worklist demo app (generic Objects worklist)

## Application Overview

The app at the address is the generic UI5 Worklist template on mock data. It is NOT a product-stock app: it lists 40 "Object NN" entries with a number and the unit "UoM". It has no stock tabs, no order action and no remove action. The three scenarios cover what exists: search, open an object, and search with no hits. The requested stock tabs, ordering and removing could not be planned; see Suspected defects / Not explored.

**Address**
https://ui5.sap.com/test-resources/sap/m/demokit/worklist/webapp/test/mockServer.html (no sign-in). Every scenario starts by opening this address in a fresh browser context. The app needs a moment to render after loading; wait for the list title.

**Test data**

- Search term `Object 1` -> 10 hits (Object 10 to Object 19); title `<Objects> (10)`.
- Object `Object 10`, number `106.00`, unit `UoM`, route `#/Objects/ObjectID_10`.
- Search term `Nothing` -> no hits.
- Unfiltered list: title `<Objects> (40)`; first rows Object 01 (81.00) to Object 20 are shown at start (growing list).
  No credentials are involved.

**Locators and pitfalls**
Locators were NOT checked for uniqueness (no Playwright code execution in this session); control types and properties were read with browser_evaluate.

- Search field: SearchField (sap.m.SearchField), identified by its value only after typing; use role searchbox "Search" if getByRoleUI5 is not unique.
- List: Table (sap.m.Table); rows are ColumnListItem (type Navigation), identified by the Name cell text ("Object 10"). Row buttons: Button, icon `sap-icon://slim-arrow-right` (no text).
- List title: Title/heading `<Objects> (40)`. After a search it shows the count; after a search with no hits it shows `<ObjectsPlural>` without a number and the table noDataText is `No matching <ObjectsPlural> found`.
- Object page: Title, text "Object 10" (level H2); ObjectNumber, number "106.00", unit "UoM". ObjectNumber appears several times in the DOM (hidden twins in the headers): use `.filter({ visible: true })`.
- Toolbar button: SemanticOverflowToolbarButton, text "Send E-Mail" (not planned).
- Labels like `<Objects>` and `<UnitNumber>` are untranslated i18n placeholders, as they are in the mock app.
- Wait for the list to be rendered before the first action; the page is empty for about a second after navigation.
- Search runs on Enter; the table reloads, so wait for the title count to change.

**Suspected defects**

- None found in the app itself. The i18n placeholders `<Objects>`, `<UnitNumber>`, `<ObjectsPlural>` are shown instead of texts; this is probably how the demo is delivered. Do not assert on them as a requirement.
- Object 16 has a negative number (-60.00); the mock data, not planned as an assertion.

**Not explored**

- Stock tabs (e.g. IconTabBar with In stock / Out of stock): not present.
- Ordering a product and removing a product from the list: no such buttons exist on the list or object page. The overflow menu on the object page and the "Send E-Mail" button were not opened. The growing list's "More" button and sorting/filtering were not explored. No data was changed.

## Test Scenarios

### 1. Worklist objects

**Seed:** `sap-tests/tests/_agents/seed.spec.ts`

#### 1.1. Find objects with the search field

**File:** `sap-tests/tests/fiori/worklist-search.spec.ts`

**Steps:**

1. Open the address. Wait for the Table to show rows. - expect: The list title reads `<Objects> (40)` - expect: Row Object 01 with number 81.00 is visible
2. Type `Object 1` into the SearchField (role searchbox, name Search) and press Enter. - expect: The list title reads `<Objects> (10)` - expect: Rows Object 10 to Object 19 are visible; Object 01 is not in the list

#### 1.2. Open an object from the list

**File:** `sap-tests/tests/fiori/worklist-open-object.spec.ts`

**Steps:**

1. Open the address. Wait for the Table to show rows. - expect: Row Object 10 (106.00 UoM) is visible
2. Click the ColumnListItem row containing the text `Object 10`. - expect: The URL ends with `#/Objects/ObjectID_10` - expect: A Title with text `Object 10` is visible - expect: A visible ObjectNumber has number `106.00` and unit `UoM`

#### 1.3. Search without hits shows the empty list

**File:** `sap-tests/tests/fiori/worklist-search-no-hits.spec.ts`

**Steps:**

1. Open the address. Wait for the Table to show rows. - expect: The list title reads `<Objects> (40)`
2. Type `Nothing` into the SearchField and press Enter. - expect: The table shows the text `No matching <ObjectsPlural> found` - expect: No row is visible - expect: The list title shows `<ObjectsPlural>` without a count
