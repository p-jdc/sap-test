# OData V4 tutorial app (step 11): list of people

## Application Overview

Test plan for the UI5 OData V4 tutorial app "My Users" (step 11), a list of people with a detail pane, running on mock data.

**Address**
https://ui5.sap.com/test-resources/sap/ui/core/demokit/tutorial/odatav4/11/webapp/index.html (no sign-in). The app needs about 3 seconds to draw the list; wait for the table rows rather than a fixed time. Every scenario starts from this address in a fresh browser context. The mock data is held in the page, so a reload gives the 20 original people again (the list footer shows `[ 10 / 20 ]`, 10 rows loaded, "More" loads the rest).

**Test data**

- New person (scenario 1): USER_NAME `jdoe`, FIRST_NAME `Jane`, LAST_NAME `Doe`, AGE default `18` (the app presets it; not changed).
- Search term (scenario 2): `Doe` after adding the person is not allowed (scenarios are independent), so scenario 2 searches the seeded data: `Hu` is not used; use LAST_NAME `Huffman` (one hit: angelhuffman, Angel, 23).
- Sort (scenario 2): ascending first, descending after the second click. The first ascending page of the mock data starts with Alfred; not asserted as a fixed list beyond "ascending order of the visible rows" (see pitfalls).
- Detail person (scenario 3): `angelhuffman` (Angel Huffman, age 23, address 187 Suffolk Ln., Boise, ID, United States, best friend Clyde Guess 44 `clydeguess`, friends georginabarlow, marshallgaray, ursulabright).
- Delete person (scenario 3): `kristakemp` (Krista Kemp, 30). Data created: none. Data deleted: kristakemp, only in the mock data of the page; a reload restores it.
  No credentials are used.

**Locators and pitfalls**
The locators below were read with `browser_evaluate` (control type and properties). They are NOT checked for uniqueness: `browser_run_code_unsafe` was not available, so no `count()` was run.

- Search field: `SearchField`, placeholder "Type in a last name" (id ends `--searchField`; not read).
- Toolbar buttons: `Button` with icon and tooltip: `sap-icon://add` / tooltip "Add User"; `sap-icon://delete` / "Delete User"; `sap-icon://refresh` / "Refresh Data"; `sap-icon://sort` / "Sort by Last Name". The buttons have no `text`, so use `icon`; the accessible name from the snapshot equals the tooltip. Ids end `--addUserButton`, `--deleteUserButton`, `--refreshUsersButton`, `--sortUsersButton`.
- Footer buttons: `Button`, text "Save" and `Button`, text "Cancel" (shown only while there are pending changes; "Save" is disabled until the new row is valid). "Restart Tutorial" is a `Button` with text "Restart Tutorial"; it is disabled while changes are pending.
- List: `Table` (sap.m.Table) with `ColumnListItem` rows, type Inactive, bound to `/People('<username>')`. Cells are `Input` controls with `value` (user name, first name, last name, age); the row has a radio button (accessible name "Item Selection") for selection. Rows are the best addressed by `bindingPath` (`/People('angelhuffman')`) with `locateUI5Control`, and the cell by the `Input` `value`. A new row has the binding path `/People($uid=...)` and empty `value` for user name, first and last name; address its inputs through the row (accessible names "User Name", "First Name", "Last Name", "Age").
- Detail pane: `Title` with text "Angel Huffman" (also the heading), `ObjectAttribute` text "angelhuffman", `ObjectNumber` number "23", `Title` texts "Address", "Best Friend", "Friends", `Text` for the values (for example "Boise"). The pane has a second `Table` "Friends" whose rows are bound to `/People('angelhuffman')/Friends('georginabarlow')` etc. The list table and the friends table both show `Text`/columns "User Name", "First Name", "Last Name", "Age": filter with `.filter({ visible: true })` and use the binding path or ancestor to separate them.
- The detail pane shows the first person (Angel Huffman) after load without a click. After a search or sort it keeps showing the previous person until another row is selected. Select the row first and wait for the Title, then assert.
- Messages are toasts (`MessageToast`, plain div `.sapMMessageToast`) that disappear after about 3 seconds: "User data sent to the server" after Save, then "User jdoe deleted" after a saved deletion. Assert them with a retrying `expect`, not after other waits. Sorting shows a toast too: "Users sorted by last name, ascending", then "…, descending", and a third click "Users sorted by the sequence on the server". The toast has role `alert`; the page's live regions with role `status` stay empty, so look for the text, not for a `status`.
- Add, delete and sort need a round trip to the mock server; wait for the row or the toast, not a fixed time. Use `await page.waitForUI5()` before reading the model (`ui5BoundData`, `ui5HasPendingChanges`).
- While changes are pending the search, refresh and sort buttons and "Restart Tutorial" are disabled.

**Suspected defects**
None found. Two things were noticed and not planned as assertions: the detail pane keeps the previous person after a search that hides that person's row; the app logs 3 console errors on load (not read in detail).

**Not explored**

- Refresh Data button and "Restart Tutorial".
- Validation of the new row (empty user name, age not a number, duplicate user name); the Save button was disabled while the three text fields were empty, nothing else tried.
- Cancel of a new row, the "More" button, the Pane Switcher, resizing the panes.
- Deleting a seeded person (kristakemp) was not tried; deleting the added person jdoe was (select row, Delete User, Save, toast "User jdoe deleted"). The assumption that the seeded person works the same way is untested.
- Behaviour with other languages, and the 3 console errors on load.

## Test Scenarios

### 1. OData V4 tutorial app: people

**Seed:** `sap-tests/tests/_agents/seed.spec.ts`

#### 1.1. Add a person and save

**File:** `sap-tests/tests/fiori/odatav4-tutorial-add-person.spec.ts`

**Steps:**

1. Open the address and wait until the list table shows rows (10 of 20, footer `[ 10 / 20 ]`). - expect: Table shows 10 rows, the first is angelhuffman. - expect: Button icon sap-icon://add is enabled; Save/Cancel not visible.
2. Click Button icon `sap-icon://add` (tooltip "Add User"). - expect: A new empty row appears at the top of the table (binding path `/People($uid=...)`), selected; Age shows 18. - expect: Footer shows Button text "Save" (disabled) and Button text "Cancel". - expect: Search, Refresh, Sort buttons and Restart Tutorial are disabled. - expect: `ui5HasPendingChanges` is true (after `waitForUI5`).
3. In the new row type `jdoe` into the Input with accessible name "User Name", `Jane` into "First Name", `Doe` into "Last Name". Leave Age 18. Press Tab after the last field. - expect: Button text "Save" becomes enabled.
4. Click Button text "Save". - expect: Toast "User data sent to the server" appears. - expect: Save and Cancel disappear; Search, Refresh, Sort and Restart Tutorial are enabled again. - expect: `ui5HasPendingChanges` is false. - expect: The table shows a row with Inputs jdoe, Jane, Doe, 18.
5. Click the radio button ("Item Selection") of the jdoe row. - expect: The detail pane Title shows "Jane Doe" and the ObjectAttribute shows "jdoe".

#### 1.2. Search and sort the list

**File:** `sap-tests/tests/fiori/odatav4-tutorial-search-sort.spec.ts`

**Steps:**

1. Open the address and wait for the 10 rows. - expect: Footer shows `[ 10 / 20 ]`.
2. Type `Huffman` into SearchField (placeholder "Type in a last name") and press Enter. - expect: The table shows exactly one row: angelhuffman, Angel, Huffman, 23.
3. Clear the search field (empty text, Enter). - expect: The list shows 10 rows of the 20 again.
4. Type `Zzzz` (no match) and press Enter, then clear it again. - expect: With `Zzzz` the table has no rows; after clearing the list shows the 10 rows again.
5. Click Button icon `sap-icon://sort` (tooltip "Sort by Last Name") once. - expect: Toast "Users sorted by last name, ascending". - expect: The Last Name values of the visible rows are in ascending order (compare the read values with a sorted copy; do not hard-code the names).
6. Click the sort button again. - expect: Toast "Users sorted by last name, descending". - expect: The Last Name values of the visible rows are in descending order.

#### 1.3. Look at a person's details and delete a person

**File:** `sap-tests/tests/fiori/odatav4-tutorial-details-delete-person.spec.ts`

**Steps:**

1. Open the address and wait for the 10 rows. - expect: The row of angelhuffman is in the list.
2. Click the radio button of the angelhuffman row (binding path `/People('angelhuffman')`). - expect: Detail pane: Title "Angel Huffman"; ObjectAttribute "angelhuffman"; ObjectNumber number "23". - expect: Address form: Text "187 Suffolk Ln.", "Boise", "ID", "United States". - expect: Best Friend form: Text "Clyde Guess", "44", "clydeguess". - expect: Friends table (bound to `/People('angelhuffman')/Friends`) has 3 rows: georginabarlow, marshallgaray, ursulabright.
3. Select the row of kristakemp (binding path `/People('kristakemp')`). - expect: Detail pane Title shows "Krista Kemp".
4. Click Button icon `sap-icon://delete` (tooltip "Delete User"). - expect: Footer shows Button text "Save" (enabled) and "Cancel". - expect: The kristakemp row is removed from the table. - expect: `ui5HasPendingChanges` is true. Check this on the seeded row: not explored, see Not explored.
5. Click Button text "Save". - expect: Toast "User data sent to the server" and toast "User kristakemp deleted". - expect: Save and Cancel disappear; the table has no row with Input value `kristakemp`. - expect: `ui5HasPendingChanges` is false.
