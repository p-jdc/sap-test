# Generator benchmark

Measures what the generator of the app (README, "The generator in the app") writes, so that a
change to it, to its instructions or to the plans can be compared with a number instead of a
guess. Run it before and after such a change.

```sh
TEST_APP_GENERATOR=on bun run bench:generator --label baseline
TEST_APP_GENERATOR=on bun run bench:generator --label try --only worklist#1.1,people
TEST_APP_GENERATOR=on bun run bench:generator --label try --repeats 3
bun run bench:generator compare baseline try
```

Each scenario is one session of the generator and **costs money** (the label's report says how
much). The sessions run like the app's: with the app's AI provider (`TEST_APP_AI`), or the Claude
login of this computer when that is unset. Do not run it while the app runs from the same
checkout; only one AI session works at a time.

## Only on demo apps

The benchmark runs each written test without a person having read it; in the app that is never
allowed. So run it only with plans on public demo apps, and not on a computer whose `sap-tests`
settings hold passwords of real test users: a run gets none of this process's environment (no AI
keys), but Playwright's configuration still loads those settings, and the test's browser may reach
any host. The benchmark therefore does not start while a password setting holds a value on the
computer (the Settings page's store, the environment or the settings file of `sap-tests`); writing
a new plan (`plan <address> <flow>`) runs no test and starts either way.

## What it does

For every scenario (a `#### ` heading) of every plan in `plans/`:

1. Starts a generator session on that one scenario, at the plan's address from `plans.json`,
   exactly as the page "Let the AI write tests" does. The app's rules apply: the generator cannot
   run code in the server and reaches only the application's host. Where this computer has the
   run boundary (macOS), it runs each test it wrote and corrects it, at most three times; a
   result from such a computer and one from a computer without the boundary measure different
   generators and are not to be compared.
2. Takes the place of the person who reads the test (keeps it), then scores the file:
   - **Clean:** no type error in the file (`tsc -p sap-tests`) and no linter finding
     (`oxlint`, with the rules for SAP tests). It is the check the app runs after each write of
     the generator and tells it about (`src/lib/server/static-check.ts`), so the column measures
     what is left after the generator's correction.
   - **Quality check:** the findings the Tests page would show (CSS on SAP screens, fixed waits
     and so on).
   - **Passed:** one run with Playwright, no retry, of the file as the session left it.
   - **Can fail:** for a test that passed, the expected value of its last assertion is changed
     and the test runs again. It must fail; a test that still passes checks nothing there.
   - **Assertions / planned:** assertions in the code against `expect:` entries in the plan.
3. Moves the written test to the results, so the repository is as before and the next session
   cannot read it.

Results: `.data/bench/<label>/report.md` and `results.json`, and per scenario the written test,
the session (`session.json`), the output of the static checks and Playwright's reports.

## Reading the numbers

- One attempt is one sample. The generator does not write the same test twice: in two runs of the
  same generator, 8 and then 4 of 12 tests passed. A difference of a few tests between two single
  runs means nothing.
- `--repeats 3` starts every scenario three times, each attempt a session of its own. The report
  then also shows per scenario how many attempts passed. It costs three times as much.
- `compare <before> <after>` reads saved results and costs nothing. Each side is one label or
  several joined by commas, which are added up (`compare baseline,baseline-2 try,try-2`); a path
  to a run's folder works too. It says how often two equally good generators would differ as
  much as the two sides do in passed tests (Fisher's exact test over all attempts). Only
  scenarios that both sides tried count; one that a side left out (`--only`) is named as such. Above about
  5 of 100, do not read the difference as an improvement; look at the scenarios side by side
  instead, where a scenario that goes from never to always is worth more than the total.
- The test treats every attempt alike. Scenarios differ in difficulty, so it is a rough guard
  against reading chance as progress, not a measurement of how much better a change is.
- "Passed" on a demo app with mock data says the locators and the order of steps are right. It
  says nothing about sign-in, test data or waiting times of a real SAP system.
- Inside the run boundary the app makes the same "can fail" check after each run of the generator
  that passed and tells the generator when the changed copy passes too (README, "Whether a passed
  test can fail"). So there the column measures what is left after that correction.
- "Can fail" changes one value only, the last. It finds a test whose end result is not checked,
  not one that skips a check in the middle.
- Whether the healer repairs a failed test is measured by its own benchmark
  (`bench/healer/README.md`).

## The plans

The plans were written by the app's planner on public UI5 demo apps that no test of this
repository covers (so the generator cannot copy an existing test), then read by a person. They
are the fixed input: change them only on purpose, and then compare with a new baseline. A new one:

```sh
TEST_APP_PLANNER=on bun run bench:generator plan <address> "<the business process>"
```
