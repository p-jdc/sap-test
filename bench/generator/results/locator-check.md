# Generator benchmark: locator-check

- Tests written: 12 of 12
- Pass the type check and the linter: 10 of 12
- Pass on the first run: 8 of 12
- Fail when the last expected value is changed: 8 of 8
- Planned expectations with an assertion: 100 %
- Cost: $3.74 ($0.31 per scenario)
- Time: 13 min

| Scenario | Written | Clean | Passed | Can fail | Assertions / planned | Cost | Where it failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| worklist-objects#1.1 Find objects with the search field | yes | yes | yes | yes | 6 / 4 | $0.20 | ai-review |
| worklist-objects#1.2 Open an object from the list | yes | no | no | – | 5 / 4 | $0.19 | Error: expect(locator).toBeVisible() failed  Locator: locator('ui5role=ObjectNumber[number="106.00"i][unit="UoM"i]').visible() |
| worklist-objects#1.3 Search without hits shows the empty list | yes | yes | yes | yes | 7 / 4 | $0.19 | ai-review |
| odatav4-tutorial-people#1.1 Add a person and save | yes | yes | no | – | 30 / 12 | $0.49 | Error: expect(locator).toHaveValue(expected) failed  Locator: locator('ui5role=ColumnListItem[selected="true"i]').visible().getByRole('textbox', { name: 'Age' }) |
| odatav4-tutorial-people#1.2 Search and sort the list | yes | no | yes | yes | 11 / 8 | $0.33 | ai-review |
| odatav4-tutorial-people#1.3 Look at a person's details and delete a person | yes | yes | no | – | 19 / 12 | $0.36 | Error: locator.click: TypeError: Cannot read properties of undefined (reading 'mObjectBindingInfos')     at c.isMatching (https://ui5.sap.com/resources/sap/ui/test/matchers/BindingPath.js:6:657)     at https://ui5.sap.com/resources/sap/ui/test/pipelines/MatcherPipeline.js:6:332 |
| bulletin-board-posts#1.1 Search the posts | yes | yes | yes | yes | 11 / 6 | $0.30 | ai-review |
| bulletin-board-posts#1.2 Open a post, switch its tabs and go back to the list | yes | yes | yes | yes | 16 / 8 | $0.32 | ai-review |
| bulletin-board-posts#1.3 Flag a post | yes | yes | yes | yes | 13 / 6 | $0.29 | ai-review |
| fcl-products-suppliers#1.1 Search and sort the product list | yes | yes | no | – | 16 / 11 | $0.34 | Error: expect(locator).toContainText(expected) failed  Locator: locator('ui5role=ColumnListItem').visible().first() |
| fcl-products-suppliers#1.2 Open a product in the second column and its supplier in the third | yes | yes | yes | yes | 19 / 11 | $0.43 | ai-review |
| fcl-products-suppliers#1.3 Third column: navigate to the supplier page and return, column layout by route | yes | yes | yes | yes | 12 / 5 | $0.30 | ai-review |
