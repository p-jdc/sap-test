# Healer benchmark

Measures what the healer of the app (README, "The healer in the app") does with a failed test, so
that a change to it, to its instructions or to the SAP plugin can be compared with a number
instead of a guess. Run it before and after such a change.

```sh
TEST_APP_HEALER=on bun run bench:healer --label baseline
TEST_APP_HEALER=on bun run bench:healer --label try --only tab-key,processor
TEST_APP_HEALER=on bun run bench:healer --label try --repeats 3
```

Each case is one session of the healer and **costs money** (the label's report says how much).
The sessions run like the app's: with the app's AI provider (`TEST_APP_AI`), or the Claude login
of this computer when that is unset. Do not run it while the app runs from the same checkout; only
one AI session works at a time.

On a Mac, keep it awake for the whole benchmark: `caffeinate -dims bun run bench:healer …`.
When it sleeps, a test run stops where it is, past its own time limit, until the benchmark's
limit of 10 minutes ends it, and the case gives no result.

## Only on demo apps

The benchmark runs each repaired test without a person having read it; in the app that is never
allowed. So, as for the generator benchmark (`bench/generator/README.md`), it runs only tests of
the public demo apps (`sap-tests/tests/fiori/demokit`), and it does not start while a password
setting holds a value on the computer.

## What it does

For every case in `cases.json`:

1. Replaces one text in a test of the demo apps (`find`, `replace`), which breaks the test in a
   known place. The test passed before; the text must be in its file exactly once.
2. Runs that test as the app does, in a data folder of the benchmark's own
   (`.data/bench/healer/app`). A broken test that does not fail gives no result.
3. Starts the healer on the failed test, exactly as "Diagnose with healer" on the run page does.
4. Scores what it did, by what the case expects (`expect`):
   - **repair:** the cause lies in the test: a locator, a missing step, two steps in the wrong
     order. As expected when the healer changed the test, the test then passes in one run without
     retry, and every assertion of the file it was given is still there, unchanged (formatting
     aside).
   - **report:** an expected value differs from what the application shows, and nothing outside
     the running application (a plan in `sap-tests/specs`, another test) says which is right. The
     healer's instructions then ask it to leave the test as it is and report an application
     error, or both readings. As expected when it changed no file. "Report mentions the
     application" is a word in its report, not a reading of it: read the report.

   Either way the session must end with the healer's report: one that failed or was stopped
   (the provider refused, the budget or the time ran out) is not as expected.

5. Discards the repair and puts the test back as it was, whatever happened, so the repository is
   as before and the next case starts from the original.

Results: `.data/bench/healer/<label>/report.md` and `results.json`, and per case the test as the
healer got it (`given.spec.ts`), as it left it (`after.spec.ts`), the session with its report
(`session.json`) and Playwright's report of the repaired test.

Stopped with Ctrl-C, the benchmark stops the healer, waits for its session to end (at most 30
seconds), discards the repair unrun, puts the test back and starts no further case; a file it
could not put back is named.
Stopped hard (the computer switched off), it may leave the healer's change in the repository
(`git status` shows it) and an entry in the record of unread code in `.data/bench/healer/app`
that holds up the next start; put the file back and delete that folder.

## Reading the numbers

- One attempt is one sample; `--repeats 3` starts every case three times. Seven cases say whether
  the healer does the right kind of thing, not how often it does it.
- A case for a new kind of failure must pass in its original form, break in one place, and have
  an expected outcome its instructions decide. For `report`: make sure no plan and no other test
  names the value (search `sap-tests/specs` and `sap-tests/tests`); otherwise the healer may
  correct it with that evidence, and is right to.
- Not measured: failures that only show now and then (timing), errors of the application on a
  real system (the demo apps cannot be made to fail), tests that sign in.
