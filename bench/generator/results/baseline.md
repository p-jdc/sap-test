# Generator benchmark: baseline

- Tests written: 12 of 12
- Pass the type check and the linter: 11 of 12
- Pass on the first run: 8 of 12
- Fail when the last expected value is changed: 6 of 6
- Planned expectations with an assertion: 100 %
- Cost: $2.86 ($0.24 per scenario)
- Time: 26 min

| Scenario                                                                                                  | Written | Clean | Passed | Can fail | Assertions / planned | Cost  | Quality findings | Where it failed                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | ------- | ----- | ------ | -------- | -------------------- | ----- | ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| worklist-objects#1.1 Find objects with the search field                                                   | yes     | yes   | yes    | –        | 6 / 4                | $0.20 |                  |                                                                                                                         |
| worklist-objects#1.2 Open an object from the list                                                         | yes     | yes   | no     | –        | 5 / 4                | $0.17 |                  | Error: expect(locator).toBeVisible() failed Locator: locator('ui5role=ColumnListItem').filter({ hasText: 'Object 10' }) |
| worklist-objects#1.3 Search without hits shows the empty list                                             | yes     | yes   | yes    | –        | 7 / 4                | $0.17 |                  |                                                                                                                         |
| odatav4-tutorial-people#1.1 Add a person and save                                                         | yes     | yes   | no     | –        | 28 / 12              | $0.31 | no-css-xpath     | Error: expect(locator).toBeVisible() failed Locator: locator('ui5role=Title[text="Jane Doe"s]').visible()               |
| odatav4-tutorial-people#1.2 Search and sort the list                                                      | yes     | no    | yes    | yes      | 18 / 8               | $0.18 |                  |                                                                                                                         |
| odatav4-tutorial-people#1.3 Look at a person's details and delete a person                                | yes     | yes   | yes    | yes      | 19 / 12              | $0.31 |                  |                                                                                                                         |
| bulletin-board-posts#1.1 Search the posts                                                                 | yes     | yes   | yes    | yes      | 10 / 6               | $0.17 |                  |                                                                                                                         |
| bulletin-board-posts#1.2 Open a post, switch its tabs and go back to the list                             | yes     | yes   | yes    | yes      | 18 / 8               | $0.27 |                  |                                                                                                                         |
| bulletin-board-posts#1.3 Flag a post                                                                      | yes     | yes   | yes    | yes      | 11 / 6               | $0.31 |                  |                                                                                                                         |
| fcl-products-suppliers#1.1 Search and sort the product list                                               | yes     | yes   | no     | –        | 17 / 11              | $0.22 |                  | Test timeout of 120000ms exceeded.                                                                                      |
| fcl-products-suppliers#1.2 Open a product in the second column and its supplier in the third              | yes     | yes   | no     | –        | 20 / 11              | $0.26 |                  | Error: expect(locator).toContainText(expected) failed Locator: locator('ui5role=ObjectNumber[number="989"i]').visible() |
| fcl-products-suppliers#1.3 Third column: navigate to the supplier page and return, column layout by route | yes     | yes   | yes    | yes      | 13 / 5               | $0.28 |                  |                                                                                                                         |
