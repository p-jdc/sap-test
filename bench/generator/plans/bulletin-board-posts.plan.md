# Bulletin Board posts

## Application Overview

Demo app "Bulletin Board" (UI5 testing tutorial step 16), running on mock data. A list of 23 posts (20 shown, "More" loads the rest), a search field, a flag toggle per row, and a post page with two icon tabs. No sign-in.

**Address**
https://ui5.sap.com/test-resources/sap/m/demokit/tutorial/testing/16/webapp/test/mockServer.html (list). A post opens at `#/Post/PostID_1`. Each scenario opens the address in a fresh browser context.

**Test data**

- Search term `Bike`. Expected after search: header `Posts (3)` with rows "29'er Mountain Bike (red)", "Bike Rack", "Comfortable Bike Saddle".
- Post to open: name `29'er Mountain Bike (red)`, price 81.00 USD, posted at `Apr 5, 2015`, description starting "A great mountainbike, barely used and good as new". Statistics tab text: `Viewed 55555 times`.
- Post to flag: `29'er Mountain Bike (red)` (not flagged at start). Posts already flagged at start: Bike Rack, Fluffy Teddy Bear, Garage Door with Blue Stripes, Rainbow Stickers.
- Initial header (no search): `Posts (23)`, with `[ 20 / 23 ]` on the "More" button.
- Flagging changes mock data in memory only (model property Flagged 0 → 1); a reload resets it. No real data is touched.

**Locators and pitfalls**
Locators are NOT checked for uniqueness. This session had no Playwright counting (`browser_run_code_unsafe` unavailable), so control types and properties were read with `browser_evaluate`. The generator must check each locator and fall back to `locateUI5Control` with `bindingPath` where it is not unique.

- Search field: `SearchField` (no text property). Only one on the page. The accessible name is "Search".
- Post count: `Label`, text "Posts (23)" (header of the table, id ends in `tableHeader`). It is a Label, not a Title.
- Post row: `ColumnListItem`, type Navigation, no text property. Identify via `locateUI5Control` with `bindingPath` `/Posts('PostID_1')` (row of "29'er Mountain Bike (red)") or via the accessible row name.
- Flag button: `ToggleButton`, icon `sap-icon://flag`, accessible name "Mark this post as flagged", one per row, so it is not unique on its own. Scope it to the row (ancestor ColumnListItem, bindingPath `/Posts('PostID_1')`). Pressed state is `aria-pressed` / `getPressed()`.
- Row navigation arrow: `Button` named "Navigation" per row. Clicking the row itself also opens the post.
- Post page tabs: `IconTabFilter`, both icon only (no text): key `info` (icon `sap-icon://hint`) and key `statistics` (icon `sap-icon://inspection`). Use `key` or `icon`. The accessible names of the tabs are empty icon glyphs.
- Back button on the post page: `Button`, type `Up`, accessible name "Back".
- The post page keeps the list view in the DOM, so locators for list controls can match hidden twins: use `.filter({ visible: true })` and call `page.waitForUI5()` after navigation before counting.
- After "Enter" in the search field the list refreshes with a delay: wait on the header text, not on a fixed time.

**Suspected defects**

- The console shows three errors on load: 404 for `Component-preload.js` (the app falls back to loading modules one by one). This is a property of the hosted demo; do not assert on it.
- Categories are inconsistent in the mock data: "Car parts" and "Car Parts". Minor data issue; not asserted.
- After clicking the flag toggle I saw no message toast in the DOM. I did not look at the page for one in time, so whether the app shows a confirmation is open. The plan only checks the toggle state.

**Not explored**

- Which fields the search matches besides the name (category? description?), and an empty result ("No data" text).
- Whether the "More" button, the sorting, or the `email` footer button belong to the process (not planned).
- Whether the flag state survives a trip to the post page and back, and a reload (mock data resets on reload by design).
- Whether search text is kept after Back. Scenario 2 starts without search, so it does not depend on this.
- Unflagging, the language of the texts, and other viewport sizes.

## Test Scenarios

### 1. Bulletin Board posts

**Seed:** `sap-tests/tests/_agents/seed.spec.ts`

#### 1.1. Search the posts

**File:** `sap-tests/tests/fiori/bulletin-board-search.spec.ts`

**Steps:**

1. Open the address and wait until the list is loaded (SearchField present). - expect: The Label with text 'Posts (23)' is visible. - expect: The list shows 20 rows and the 'More' button shows '[ 20 / 23 ]'.
2. Click the SearchField, type `Bike` and press Enter. - expect: The Label text becomes 'Posts (3)'. - expect: Exactly these rows are visible: '29'er Mountain Bike (red)', 'Bike Rack', 'Comfortable Bike Saddle'. - expect: Row 'Cheap Boat' is not in the list.
3. Clear the search with the clear icon of the SearchField (or empty the field and press Enter). - expect: The Label text is 'Posts (23)' again and the list shows 20 rows.

#### 1.2. Open a post, switch its tabs and go back to the list

**File:** `sap-tests/tests/fiori/bulletin-board-post-tabs.spec.ts`

**Steps:**

1. Open the address and wait for the list. Click the row (ColumnListItem, bindingPath /Posts('PostID_1')) named "29'er Mountain Bike (red)". - expect: The URL ends with `#/Post/PostID_1`. - expect: The page heading 'Post' and the post title "29'er Mountain Bike (red)" with 81.00 USD are visible.
2. Check the first tab (IconTabFilter, key `info`), which is selected on opening. - expect: The text 'Posted At', the value 'Apr 5, 2015', the label 'Description' and a text starting 'A great mountainbike' are visible.
3. Click the second tab (IconTabFilter, key `statistics`). - expect: The tab is selected and the text 'Viewed 55555 times' is visible. - expect: The Description text is no longer visible (use visible filter, the first tab's content stays in the DOM).
4. Click the first tab (IconTabFilter, key `info`) again. - expect: The 'Description' text is visible again and 'Viewed 55555 times' is not.
5. Click the Back button (Button, type Up, name 'Back'). - expect: The URL no longer contains `#/Post`. - expect: The list is visible with the Label 'Posts (23)'.

#### 1.3. Flag a post

**File:** `sap-tests/tests/fiori/bulletin-board-flag.spec.ts`

**Steps:**

1. Open the address and wait for the list. Read the flag ToggleButton (name 'Mark this post as flagged', scoped to the row of "29'er Mountain Bike (red)"). - expect: The toggle is not pressed (aria-pressed false). - expect: The toggle of the row 'Bike Rack' is pressed (already flagged in the mock data).
2. Click the flag ToggleButton in the row "29'er Mountain Bike (red)". - expect: The toggle is pressed (aria-pressed true). - expect: The toggle of 'Bike Rack' is still pressed and the row 'Car Tires, 22 Inch' is not pressed (only this post changed). - expect: Optional: the model property Flagged of /Posts('PostID_1') is 1 (page.ui5ModelProperty after page.waitForUI5()).
3. Search for `Bike` (SearchField, Enter) to see that the flag shows in the filtered list. - expect: Label 'Posts (3)'. The toggles of '29'er Mountain Bike (red)' and 'Bike Rack' are pressed, the one of 'Comfortable Bike Saddle' is not.
