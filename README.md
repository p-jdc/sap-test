# SAP Test Lab

A test app for the open-source SAP test automation described in _SAP-Testautomatisierung-Leitfaden_
(Playwright with SAP locators for Fiori/UI5, SAP WebGUI and SAP Ariba). It runs Playwright tests,
shows them as step flows, streams runs live, and tracks the pilot's exit criteria.

```
sap-test/
├── src/, static/     The Test-App: SvelteKit 3 + Bun + UI5 Web Components
├── tests/            The app's own browser tests (Playwright)
├── reporter/         Playwright reporter the app adds to every run (live steps)
├── drizzle/          Migrations of the app's database
├── scripts/          setup-cert, pregate
├── package.json      One install for everything (bun.lock next to it)
└── sap-tests/        SAP test project (guide §4), driven by the app
    ├── tests/, helpers/, setup/, specs/, systems.json
    ├── sap-plugin/   SAP locators for stock Playwright (ported from Playwright-SAP),
    │                 plus OData, Mock PLC and IDoc fixtures, and the UI5 recorder
    ├── odata/        Service metadata, the typed OData clients generated from it, and a mock
    ├── mfs/, idoc/   Mock PLC and IDoc receiver
    └── recorder/     Starts the Playwright-SAP fork, used to record WebGUI only
```

The app sits at the root, as a SvelteKit project does. The SAP test project in `sap-tests/` has no
install of its own: both share the root `package.json`, one `bun.lock` and one `node_modules`, so
`bun install` at the root installs everything. The Playwright-SAP fork is a dependency under its own
name, `playwright-sap-recorder`, so it does not clash with stock Playwright. Only the Svelte MCP
server for Claude Code keeps a separate install (`.claude/mcp`, see below).

The tests run on stock Playwright. `sap-tests/sap-plugin` adds the SAP locators of the
[Playwright-SAP](https://github.com/ArpitSureka/playwright-sap) fork to it (`page.getByRoleUI5`,
`locateSID`, `getByRoleSID`, `SAPLogin`): the fork's selector engines, vendored
unchanged under Apache-2.0 and registered as custom selector engines. Specs import `test` and
`expect` from `sap-plugin` instead of `@playwright/test`.

Two things differ from the fork. A UI5 locator stands for the control it names: a table row is the
row with its text, not the first button inside it as in the fork (a field such as an `Input` still
resolves to the element that takes the typing). And the UI5 locators also exist on a locator and
then search inside it: `page.getByRoleUI5('ColumnListItem', { … }).getByRoleUI5('ObjectNumber')`.

Fiori / UI5 flows are recorded with the plugin's own recorder (`sap-tests/sap-plugin/record.mjs`),
which also runs on stock Playwright. It asks UI5 itself (`sap.ui.test.RecordReplay`) to describe each
control and writes `page.locateUI5Control({...})`, a locator that can name a row by the record it
shows instead of by its position. A bar, point or slice of a chart (`sap.viz`) is recorded by the
values it stands for: `.locator(ui5ChartPointSelector({ 'Item Category': 'Pop', measureNames: 'Revenue' }))`
on the chart's locator. A date picked in a calendar is recorded as the value it put into the field
(`.fill('12/2026')`, then leaving the field), not as clicks on a day, which only exists while its month is shown.
A click on the icon of a button is recorded as a click on the button.
The recorder's bar has a **Check** button: the click after it records a check of what it lands on
instead of a click, and never reaches the app. A field becomes `toHaveValue`, a checkbox, radio
button or switch `toBeChecked` (or `not.toBeChecked`), anything else with a text `toHaveText`, and
the rest `toBeVisible`. A password field is only checked to be shown. Escape leaves the check mode.
Where the locator does not say what it finds (Fiori elements apps give their controls long IDs
such as `…ListReport::SEPMRA_C_PD_Product--listReportFilter-btnGo`, WebGUI elements have a SID), a
comment above the step names the control as it was on screen: `// the "Go" button`,
`// the "Show Value Help" icon of the "Supplier" field`. The Tests page shows the step by that name.
Enter and Tab in a field are recorded as `press` steps: UI5 checks a typed value when the field is
left, so the replay leaves it the same way. The error message under a field (`Enter a number`) is
checked as a part of the field (`interaction: { idSuffix: 'message-text' }`), and a message toast,
which belongs to no control, as `page.getByRole('alert').filter({ hasText: '…' })`.

Passwords are typed with `fillSecret(locator, value)` from `sap-plugin` (`SAPLogin` does this
itself), never with `fill`: Playwright writes a filled value into the step title, and so into the
HTML report of every run. `fillSecret` hands the value to the password field through a one-time
page binding instead. The app also masks every password it knows of in the run state and log it
keeps.

### Signing in once per run

A Playwright trace records the password of any browser login: the page snapshots show the filled
field and the network log the login request. So the tests do not sign in themselves. The systems
they sign in to are listed in `sap-tests/systems.json`, and `sap-tests/playwright.config.ts` makes
two projects for each: `<id>-sign-in` signs in once per run with `setup/sign-in.setup.ts`, with
trace and video off (also with `--trace on`), and saves the session in
`sap-tests/.auth/<id>-session.json` (gitignored); `<id>` holds the system's tests, which start with
that session.

| Project    | Tests                                                             | Signs in with                                             |
| ---------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| `sap`      | `tests/fiori` (not `demokit`), `tests/webgui`, `tests/_reference` | `sapLogin` with `SAP_URL`, `SAP_USERNAME`, `SAP_PASSWORD` |
| `ariba`    | `tests/ariba`                                                     | `form` with `ARIBA_URL`, `ARIBA_USER`, `ARIBA_PASS`       |
| `chromium` | everything else (`_demo`, `_plugin`, `api`, `fiori/demokit`)      | –                                                         |

`tests/_agents/seed-signed-in.spec.ts` belongs to every system's project (see the test agents
below).

The sign-in methods:

| Method     | For                                                                           | How                                                                                                                |
| ---------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `sapLogin` | Fiori launchpad and WebGUI                                                    | `page.SAPLogin`: the NetWeaver or launchpad login page                                                             |
| `ias`      | SuccessFactors, IBP and other applications behind SAP Cloud Identity Services | The IAS login page, found by its field names (`j_username`, `j_password`), so its language and texts do not matter |
| `form`     | An application's own login page (Ariba, Concur)                               | Fields by their labels and the button by its name, given in the row                                                |

`ias` and `form` also handle a login page that asks for the user first and for the password on a
second page, and wait until an identity service has sent the browser back to the system. Sign-in
through a company identity provider with MFA (Entra and others) is not covered: use a test user
without MFA.

`page.SAPLogin(…)` stays in the specs and in recordings, but with a saved session it only opens the
URL. A login page there means the session has expired, which fails the test instead of typing the
password into its trace. A sign-in project runs only when a selected test needs it (also with a
file or `--grep` filter). If it fails, the tests that need it do not run, and the Results page says
so. Without a saved session (`--no-deps`, a browser context the test opens itself, a test in a
folder of no system) `page.SAPLogin` types nothing in a test that records a trace and says why. A
test against a stand-in login page with a made-up password allows it with
`test.use({ allowPasswordInTrace: true })`. Further test users of a system, chosen by role, are in
its row (see "Test users per role").

**The tests get no password.** Before the first worker starts, Playwright's main process takes the
systems' passwords out of the environment (`sap-plugin/global-setup.ts`) and holds them; only the
sign-in asks for one. A test, a helper or a program a test starts finds none in `process.env`, so
`process.env.SAP_PASSWORD!` in a spec is undefined, which `page.SAPLogin` with a saved session never
uses. `requireEnv('SAP_PASSWORD')` still tells whether it is set. This keeps a password out of
what a test prints, sends or attaches by accident. It does not stop test code that is out to get
one: it runs as the same user and can read `sap-tests/.env`. The API user (`SAP_API_PASSWORD`)
stays in the environment, because the API tests send it with every request.

**The session is ended after the tests.** The saved session file is readable by its owner only.
For a system with the SAP login, `<id>-sign-out` runs after the last test that needs the session:
it opens `/sap/public/bc/icf/logoff` with the session and deletes the file, so the cookies in the
trace of a failed test open nothing afterwards. Systems with `ias` or `form` keep their session
file: they have no address in common that ends it, and the recorder for those systems starts from
it.

**Where the tests may run.** A row's `target` names the hosts and the client its tests are meant
for:

```json
"target": { "hosts": ["s4-test.example.com"], "client": "100", "role": "test" }
```

The sign-in refuses, before it types anything, an address in the system's URL setting that is on
no host of the list, and adds the client to the address as `sap-client`. The API tests refuse an
`SAP_API_URL` on no listed host and an `SAP_CLIENT` other than the listed one. `role` is `test`,
`development`, `sandbox`, `demo` or `training`; there is no value for a productive system. A system
on this computer (a mock) is always allowed. Without `target` nothing is checked and the sign-in
prints a warning. This checks the address, not what the system says about itself: nothing reads
the client's role from SAP.

**One system of a landscape per run.** The same tests often run on several systems of one
landscape: development, quality assurance, pre-production. A row then lists them as `targets`
instead of one `target`, each with its own hosts and client and, if it has one, its own values file
of the test data catalog:

```json
"targets": [
  { "id": "dev", "title": "Development", "target": { "hosts": ["s4-dev.example.com"], "client": "100", "role": "development" }, "testData": "dev-100" },
  { "id": "qa", "title": "Quality assurance", "target": { "hosts": ["s4-qa.example.com"], "client": "200", "role": "test" }, "testData": "qas-200" },
  { "id": "preprod", "title": "Pre-production", "target": { "hosts": ["s4-pre.example.com"], "client": "300", "role": "test" }, "protected": true }
]
```

`SAP_TEST_TARGET` chooses one by its id for the whole run (`SAP_TEST_TARGET=qa bun run test:sap`):
every system that has a target of that id runs on it, so a chain across S/4HANA and EWM stays on
one landscape; a system without `targets` keeps its one address. Without `SAP_TEST_TARGET` each
system runs on its first target. A target's settings are the row's own names with `_<ID>` added
(`SAP_URL_QA`, `SAP_PASSWORD_QA`, `SAP_SALES_1_USERNAME_QA`; for `pre-prod`, `_PRE_PROD`), and
the first target uses the names as they are, so the settings you already have become the first
target. The test project puts the chosen target's values under the plain names before anything
reads them (`sap-plugin/landscape.ts`): tests keep reading `process.env.SAP_URL`. A setting the
chosen target does not have stays unset, and its test user is not set up: another target's value
never stands in for it. The same holds for test data: a target without `testData` has no values
file, and its tests that need values are skipped rather than reading `SAP_TEST_DATA`. A row with
`targets` has no `target` or `testData` of its own, its first target cannot be `protected` (runs
that choose none, recordings and the AI assistants go there), and the run stops when no system has
the chosen id. A system that has targets, but not the chosen one, is
signed in nowhere: its sign-in fails and names the targets it has. The API settings
(`SAP_API_URL`, `SAP_CLIENT`) have no targets: the API tests check them against the chosen
target's hosts and refuse to call another system.

In the app, the top bar offers "Run on" once there are two landscapes, and every run goes to the
one chosen there; with sign-in on the choice follows the person to another browser. Results shows
where each run went and filters by it, "Run again" uses the run's own, and the summary to print
names it. The app refuses a run when a system it signs in to has targets but not the chosen one.
A `protected` target (pre-production) needs a confirmation in a dialog that names it, and with
sign-in on only an admin may start a run there; the activity log notes it. The Settings page shows
one group per system and target. Recording and the AI assistants use each system's first target.

**Tests that never run on a protected target.** A test that does what must not happen on
pre-production even when the run is confirmed (a posting that cannot be reversed, a period close,
a mass change) carries the tag `@destructive`: `test('…', { tag: '@destructive' }, async …)`, on
its `test.describe` for a whole block, or in its title. A run on a protected target leaves such
tests out, from the app or by hand with `SAP_TEST_TARGET` (`grepInvert` in `playwright.config.ts`;
a `--grep-invert` on the command line adds to it and does not lift it), and says so in its output.
The app reads the tag from the file as written: the Tests page marks the test, the question before
a run on a protected target says how many tests are left out, the run's log names them, and a run
that would hold nothing else does not start. On every other target the tests run as before.

**Where the password is typed.** With `sapLogin`, only on the host of the system's address: if that
address sends the browser to a login page elsewhere, nothing is typed. `"loginHosts": ["…"]` in
`signIn` names further hosts (an identity service); with `ias` and `form` the login page is checked
against the system's host and that list when the list is given.

#### Adding a system

Add a row to `sap-tests/systems.json` and put its tests in the folder the row names. For example
SuccessFactors behind IAS:

```json
{
  "id": "successfactors",
  "title": "SuccessFactors",
  "description": "Optional: only for SuccessFactors tests",
  "optional": true,
  "signIn": { "method": "ias" },
  "env": { "url": "SF_URL", "user": "SF_USERNAME", "password": "SF_PASSWORD" },
  "tests": ["successfactors"]
}
```

For an application's own login page: `"signIn": { "method": "form", "user": "<label of the user
field>", "password": "<label of the password field>", "submit": "<name of the button>" }`. The tests
start with `await page.goto(process.env.SF_URL!)`, already signed in. The Settings page shows the
new system's fields, and the app masks its password in everything a run records and does not send
the user and password from `.env` to another address saved in the app, as for SAP. `optional`
leaves the system out of the Home page's getting started. A row's `exclude` lists folders inside
its `tests` folders that belong to no system (like `fiori/demokit`). The variables are named by
what they hold: `<NAME>_URL`, `<NAME>_USER` or `_USERNAME`, `<NAME>_PASS` or `_PASSWORD`. The test
project refuses a table with an unknown method or key, a variable of another shape or used twice, a
title with `@`, or a folder claimed by two systems. `target` and `loginHosts` are described under
"Signing in once per run".

The Tests page groups the tests by system, and "Record a test" offers each folder of each system
(except folders starting with `_`). Which recorder records it follows from the row:

| System signs in with | Folder                                       | Recorder                               | Signed in by                                                                                       |
| -------------------- | -------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `sapLogin`           | named `webgui` (e.g. `webgui`, `ewm/webgui`) | Playwright-SAP (`codegen --sap-login`) | the recorder, with the system's user and password                                                  |
| `sapLogin`           | any other                                    | the UI5 recorder of `sap-plugin`       | the recorder; the spec reads the system's own variables (`process.env.EWM_URL`, …)                 |
| `ias` or `form`      | any                                          | stock Playwright (`codegen`)           | the session the last test run saved (`--load-storage`); without one, you, in the recorder's window |

A UI5 recording "without login" goes to a folder the system excludes inside the chosen one (for
SAP: `fiori/demokit`). A recorder gets only the chosen system's login; every other system's user
and password are blanked in its environment.

A trace still holds the session cookies, which are valid until the SAP session ends. Treat
`.data/runs` and `sap-tests/.auth` as secret.

The fork itself (Playwright 1.53) is installed as `playwright-sap-recorder` and used for recording
WebGUI only, because its codegen is what writes SID locators and the plugin's recorder has not been
tried on a real WebGUI system. Systems that do not sign in with SAP's login, such as Ariba, record
with stock Playwright's codegen: their tests use standard locators. The app starts the matching
recorder for "Record a test"; for both codegens it then points the recorded spec's import at
`sap-plugin`. The app never imports
Playwright itself; it starts the CLIs with real Node.

#### Test users per role

Permission tests need a user with a role and one without it, and lock tests need two users with
the same role. A system's row lists such users besides its own, each with the test roles it has:

```json
"users": [
  { "id": "sales-1", "roles": ["sales"], "env": { "user": "SAP_SALES_1_USERNAME", "password": "SAP_SALES_1_PASSWORD" } },
  { "id": "sales-2", "roles": ["sales"], "env": { "user": "SAP_SALES_2_USERNAME", "password": "SAP_SALES_2_PASSWORD" } },
  { "id": "no-role", "roles": [], "env": { "user": "SAP_NO_ROLE_USERNAME", "password": "SAP_NO_ROLE_PASSWORD" } }
]
```

A role is a key of this project (`sales`), not the name of an SAP role: which SAP roles make a
"sales" user is set up in the system, and the repository is public. Only the names of the settings
are in the file; the user names and passwords are settings like the system's own, on the Settings
page in the system's group or in `sap-tests/.env`. The app masks the passwords in everything a run
records, a recorder never gets them, and like the system's own the tests' workers never see them.
`systems.json` holds the example above for the SAP system; change it to the roles your tests need.
Two users per role let tests run side by side as different users, and lock tests use both.

The system's sign-in project signs in every user that is set up, once per run and without a trace,
and saves each session as `sap-tests/.auth/<system>.<user>-session.json`; the sign-out ends them.
Test users are only for systems with the SAP login (`"signIn": { "method": "sapLogin" }`), the
ones with a sign-out. A user that is not set up has no sign-in in the run, and the tests that need
it are skipped with the settings to set. A user whose sign-in fails does not stop the run: only the
tests that need it fail, with the reason.

A test picks users by role:

```ts
// The page starts as a user with the role (of several, the one for this worker).
test.use({ user: { role: 'sales' } });

test('a user without the role is refused', async ({ page, sapUser, userPage }) => {
  // sapUser: the page's user ({ id, roles, name }, and language when it has one).
  const other = await userPage({ role: 'sales', without: true });
  // other.page: a page of its own, signed in as other.user.
});
```

`userPage` never returns the page's user or one it returned before in the test, so
`userPage({ role: 'sales' })` in a test that runs as a sales user is a second one, for a test of
"locked by user …". A test whose user is not set up is skipped; it fails when `systems.json`
declares no such user or every such user's sign-in failed. Without `user`, a test runs as the
system's own user, as before. A test that goes through every user names each by its id,
`test.use({ user: { id: 'sales-1' } })`, whatever its roles and language; the smoke tests do
(below). `tests/webgui/authorization-sales-order.spec.ts` is an example: a
sales user opens VA01, a user without the role gets an error. `tests/webgui/lock-sales-order.spec.ts`
is one for locks: a sales user has an order open in VA02, a second one gets an error that names the
first and gets the order once the first has left. An undo step leaves the transaction before the
order is deleted, as a locked order cannot be deleted. `tests/fiori/draft-locked-sales-order.spec.ts`
does the same for drafts in Fiori elements: a sales user edits an order in a draft, a second one
finds it locked by the first and gets no draft. It opens the app the test data
`fiori-draft-app-sales-order` names, and an undo step discards the draft before the order is
deleted. It has not run on an SAP system yet. What drafts look like without a system (the warning
when leaving with changes, resuming, discarding) is tested on SAP's public demo app
(`tests/fiori/demokit/product-drafts.spec.ts`).

#### Logon language

A test user can sign in with a language of its own: `"language": "DE"` in its row, SAP's two-letter
key in capitals. `systems.json` has two such users for the SAP system, `sales-en` (EN) and
`sales-de` (DE), with settings of their own (`SAP_SALES_EN_USERNAME`, `SAP_SALES_DE_USERNAME` and
their passwords). Give each its own SAP user, not one of another entry: tests run side by side,
and a second WebGUI logon of the same SAP user can bring up SAP's multiple-logon popup. The sign-in
opens the login page with `sap-language`, so the session is in that language as a person's would
be who chose it there, and every address of the system that such a user's page opens
(`page.goto`, `page.SAPLogin`, `page.userFormats()`) gets it too. A test asks for the language
with the role, `test.use({ user: { role: 'sales', language: 'DE' } })` or
`userPage({ role: 'sales', language: 'EN' })`. A test that names no language never gets one of
these users, so the users that tests pick by role alone stay in their default language.
`tests/webgui/logon-language.spec.ts` opens the number of a deleted sales order in VA03 as
`sales-de` and as `sales-en`: both get an error (type E, read the same way in every language),
each in its own words, and the two texts differ. It has not run on an SAP system yet.

#### User formats

SAP shows and reads dates and numbers in the format each user has in SU01 (Defaults: date format,
decimal notation), in WebGUI as in Fiori, which gets them from the launchpad. A test that types or
expects such a value writes it with `page.userFormats()`, not in a format of its own, so it holds
for every test user:

```ts
const formats = await page.userFormats();
formats.date('2031-03-17'); // "17.03.2031" with date format 1, "03/17/2031" with 2
formats.number('1234.5', 2); // "1.234,50" with decimal notation " ", "1,234.50" with "X"
formats.amount(netAmount, 'JPY'); // with the places of the currency: "1.234"
```

The settings come from the launchpad's start-up service (`/sap/bc/ui2/start_up`), asked with the
page's session, so as the user the page is signed in as; the system needs the launchpad running.
The date formats of other calendars (7 to C: Japanese, Islamic, Iranian) and numbers below zero
are refused with an error, because WebGUI and UI5 write them differently. The places of a currency
are those of ISO 4217, which SAP's table TCURX follows for most currencies.
`tests/webgui/user-formats-sales-order.spec.ts` checks VA02 with the user's formats: the customer
reference date and the net value of an order it creates, and a date typed in the user's format,
saved and read back over the API. It has not run on an SAP system yet. One test user checks one
format: to check more, give the test users different formats in SU01. How UI5 writes each format
the launchpad hands over is tested on SAP's public demo app
(`tests/fiori/demokit/user-formats.spec.ts`), which runs without a system.

Currencies with other places than two have a test of their own,
`tests/webgui/currency-places-sales-order.spec.ts`: a sales order in a currency without places
(test data `order-currency-no-places`, such as JPY) and one with three (`order-currency-three-places`,
such as KWD), each with a price entered by hand. The API must return the price as entered and the
condition value, the item's net value and the order's net value as price × quantity: SAP stores
amounts with two places inside, and a value moved by them would be a hundred times too small in JPY
or ten times too large in KWD. The entries must therefore name a customer and material that pricing
gives no other price, discount or surcharge. VA03
then shows the net value with the currency's places in the user's format. The test checks that the
entry's currency has the places its key says, so an entry in EUR fails instead of passing. It has
not run on an SAP system yet.

Units of measure are tested over the API, `tests/api/sales-order-units.spec.ts`: a sales order for
three units of a material in a unit other than its base unit (test data `order-alternative-unit`,
such as cases of 12 pieces) keeps the quantity in that unit, and the delivery made from it holds
the same quantity in the sales unit and, converted by the material master's factor, in the base
unit (36 PC). The entry names both units and the factor; the material needs stock for the delivery.
The test runs on the mock too, which converts by the same factor (below).

#### Smoke tests

Before a run goes through the business processes, the smoke tests show that the landscape can be
used at all. `tests/webgui/smoke.spec.ts` has one test per test user of `systems.json`: its saved
session opens WebGUI (the command field, no error). It also has one test per critical transaction:
it opens its first screen without an error and shows a field of it.
`tests/fiori/smoke.spec.ts` does the same in Fiori: the launchpad loads for each test user (its
header), and each critical app shows a control of its first screen. The transactions and apps
open as the system's own user. What is critical is listed in `sap-tests/smoke.ts`: each
transaction with the technical name of a field of its first screen (VA01 with `VBAK-AUART`), each
app with its launchpad intent and a UI5 control type (a list report's `FilterBar`). The list
starts with the transactions and apps the tests use; add one there when a process depends on it,
and change an app when the landscape's release names it differently. The launchpad is on the host
of `SAP_URL`, at the path `launchpad` of the test data `fiori-draft-app-sales-order` names, else
at `/sap/bc/ui2/flp`; without that entry the smoke tests run with the default and are not
skipped. A user that is not set up is skipped, and one
whose sign-in failed fails, as in any test that picks users. They have not run on an SAP system
yet.

## What the app does

The app speaks plain language by default, so people who do not write tests can run them and read
the results: steps read as sentences ("Enter “1000” in “Sold-To Party”"), a failed test says what
it expected and what the screen showed instead ("Expected the status to say “Sales order 4711
created”, but it said “Fill all fields”") and shows the screen it stopped on, and the home page walks through the first steps. The tests of the project's own tools (the folders under `sap-tests/tests` that start with an underscore, except `_demo`) are listed, counted and run from the home page only with technical details on. The **Technical details**
switch in the top bar adds what test authors need: file names and lines,
locators, source code, timelines, logs and the references to the guide. The table lists both.
With sign-in on the switch is remembered per person, so another browser shows it too, and it
starts on for admins and off for members; without sign-in it is remembered per browser.

The language box in the top bar switches between English and German (Deutsch). It is remembered
like the switch: per person with sign-in on, per browser without. The app starts in English. So far
German covers Home, Tests, Results, a run and its summary, the steps view, Record a test with the
AI planner and generator, Workflows, the healer, Move from UFT, Import from Octane, SAP Best Practices scripts, Processes, Processes from
Signavio, Settings with People and the AI panels, sign-in, and the sentences for steps, failures and
skipped tests. The server words its messages in the language of the browser that asks (it sends it
in a cookie): why a run cannot start, why an AI assistant is off, the AI status line, setup problems,
notes from an import, sign-in refusals, the findings in test files, the errors of commands, of the
recorder and of Octane, Signavio and Git. The activity list and what the AI assistants did in a
session are kept as data next to their English, and shown in the reader's language; entries saved
by an older version stay English. What the AI assistants report, why the app refused one of their
steps (it is what the assistant was told), the recorder's log and the technical pages (Mock PLC,
Mock IDoc, Mock OData, and their entries in the activity list) are still in English. Names that people gave (tests, groups, systems, processes and their steps) stay as written,
and plans the app writes from a process stay in English. The texts are in `src/lib/shared/i18n/` (`en.ts`, `de.ts`); a unit test fails and
names every English text that has no German one, and the app shows the English text until then.

The navigation is grouped by job: Home, Tests, Blocks, Results, Processes and Record a test at the top, the
imports under **Bring tests in**, the mocks under **Tools**, and Settings at the foot. Tools show only with technical
details, or while one of their pages is open; every page opens by its address either way.

| Page                       | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                       | **Run all tests** runs the business tests (not the internal ones, not the demo; technical details add **Run everything**). Getting-started steps, whether the test tools and the SAP connection are ready, number of tests per kind (Fiori, WebGUI, API, demo; other tests by the system they sign in to), latest result, **reliability**: consecutive passes per test against the guide's 10-in-a-row criterion (§4.8). For admins, **Waiting for a review**: tests an AI assistant wrote or repaired that nobody has read yet, with who asked for a review, each linked to its page. Technical details: Playwright, recorder and Node version, which `.env` values are set (never their values)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Tests                      | Every spec under `sap-tests/tests` (the internal ones with technical details only), with a search over test and file names; the group and the search are kept in the address. Grouped by the system of `sap-tests/systems.json` it starts signed in to (other tests, such as API and demo tests, in a group of their own), with the **quality check** from the guide's rules file (§5.2): CSS/XPath on SAP screens, `waitForTimeout`, missing assertion after a save, literal passwords, passwords typed with `fill` instead of `fillSecret`, unreviewed `KI-generiert` tests A help button on the column says what the check is and what each level asks of the person: a problem is passed on to whoever maintains the test, a warning is mentioned, a tip can be ignored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Test sets                  | Saved selections of tests (`sap-tests/test-sets.json`, reviewed with the tests): **Smoke**, **O2C regression**, **Release 2026.12**. A set takes the tests that match any of its rules (picked tests, a file, a folder, a tag, a linked process or step, text in the name) and leaves out those that match its exclude rules, so "tag `@o2c`, not `@slow`" picks up a test tagged later. A picked test is kept by its file and title, so it is found when lines move; one renamed or deleted is shown as missing. Tests are picked on the Tests page (**Save as test set**). A set's page shows its tests with their last result and **Run**; a run of a set keeps its name, and Results filters by set. With git managed by the app, a change to a set is committed like a saved test.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Blocks                     | The business blocks of `sap-tests/blocks`, grouped by process (order to cash, record to report): each with its description, whether it runs in Fiori, WebGUI or over the API, whether it has been checked on an SAP release, its inputs (kind, required or optional, default) and outputs, and the tests that use it, linked to their steps. A block file that cannot be read is named on the page; technical details add the file, the export and the rule it breaks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Steps (per test)           | The test parsed into a step graph (Svelte Flow), each step as a sentence. Overlay of any run: passed / failed / not reached per step with timings, live while a run is in progress. Technical details: action, locator type (UI5 / SID / SID path / role / CSS…), value, helper used, and the source panel with the selected step highlighted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Results                    | Run history; per run: live progress, error, screenshot, video, step-by-step replay (the Playwright trace viewer) and the full HTML report. Technical details: per-test step timeline and the raw log. **Run failed again**, on a run and in the list, starts only the tests that failed or timed out (not the skipped or interrupted ones), on the run's landscape; the new run names the run it repeats, and that run links to it. A run can get a name and a note; **Summary to print** shows one run for people outside the app (what ran, on what, each test with its result, a failure with its sentence, step and screen), and **Report a problem** on a failed test copies a text for a ticket. A skipped test says why it did not run: the connection to its system is not set up (named, with the way to Settings for whoever may change them), signing in failed, the test is marked as not ready (`test.fixme`), or the reason the test itself gave.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Record a test              | Pick a system and its folder (from `sap-tests/systems.json`, see "Adding a system"); starts a recorder with that system's saved credentials and writes `tests/<folder>/<name>.spec.ts`, importing from `sap-plugin`. Fiori: the UI5 recorder of `sap-plugin`, which logs in, shows a "Recording" mark with the step count and writes a spec that starts with `page.SAPLogin`. WebGUI: the Playwright-SAP recorder (`playwright codegen --sap-login`, §4.4), started through `sap-tests/recorder/codegen.cjs`, which hands it the login from the environment so the password is not on its command line. Systems with a login page of their own (Ariba): stock Playwright's `codegen`, without credentials; it starts from the session the last test run saved for the system (`sap-tests/.auth`, `--load-storage`) when the start page is on the system's address, and otherwise the person signs in. The line codegen writes for that session (`test.use({ storageState: … })`) is removed from the saved spec, which gets the session from its project. What is typed into a password field in a recorder's window is taken out of the saved spec as well: on a field of type password the step becomes `fillSecret(…, process.env.RECORDED_PASSWORD!)` with a FIXME; on a field only named like one (whole words such as password, Passwort, Kennwort, passcode, pwd, PIN, secret, and the word for password in a number of other languages), or when a password of the settings was typed anywhere else, the step becomes a comment with that line to take over. A password field of stock `codegen` with a name outside that list is not found, so a recording that types anything ends with a note in the log to check what the test types. A password of the settings is also replaced by `***` inside a longer text a step types or opens, such as an address. The start page must be an `http(s)://` address. The recorder writes to `<name>.recording.ts` and the app saves the spec from it, never over a file that appeared in the meantime (it then saves `<name>-2.spec.ts`). A recording is stopped after 60 minutes, which saves it. With sign-in on, everyone who is signed in can start a recording. The recording browser opens on the computer the app runs on, signed in with the stored SAP login, so that computer's screen must be as protected as that login. One recording runs at a time, and only whoever started it or an admin can stop it. A member starts on the system's own address (a start page on the same host, or none); only an admin can give another address, because the app's computer would open it. "Let the AI plan it" switches the page to the planner (see "The planner in the app"), "Let the AI write tests" to the generator (see "The generator in the app") The page says before a recording that a test needs at least one check, and after it how many were recorded; a recording without a check says so and offers to record again. |
| Import from Octane         | Manual and Gherkin test cases from OpenText Octane, found by name or ID, imported into a chosen folder: per test a plan in `sap-tests/specs/` and a test file with one empty `test.step` per Octane step, marked `test.fixme` (see "Importing test cases from OpenText Octane"). The Octane address, space, workspace and API key are set on the Settings page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| SAP Best Practices scripts | SAP's test scripts of scope items (.docx from SAP Signavio Process Navigator), read in the browser: per test procedure a plan in `sap-tests/specs/` and a test file with one empty `test.step` per step, marked `test.fixme`, with SAP's sample values left out (see "Importing SAP Best Practices test scripts")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Move from UFT              | Brings UFT One tests into this project, to replace UFT (see "Moving tests from UFT"): a folder uploaded from this computer or a Git repository (Settings). Lists each UFT test with what it drives (SAP GUI becomes WebGUI, Fiori stays Fiori), how many of its statements translate, and how far each imported test has come: statements still to do, review, passes in a row until the UFT test can be retired. Technical details: the UFT test's folder and the test file it became                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Processes from Signavio    | Process models from SAP Signavio Process Manager, read through its API: the folders of the workspace, a search by name, and for a BPMN diagram its steps in the order of the flow, each with its lane and where the flow goes on (see "Reading processes from SAP Signavio"). "Import" stores a process in the app, and importing it again reports the steps added, removed and changed. An imported process shows per step the tests linked to it. Nothing is written to Signavio. The workspace and its technical user are set on the Settings page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Processes                  | The processes imported from Signavio, drawn by the app from their steps: lanes as bands, steps along the flow. Each step shows whether its linked tests passed, failed or have not run, and a task without a test is marked as a gap (see "Reading processes from SAP Signavio"). Tests that name no process are listed below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Mock PLC                   | Stands in for the PLCs of an EWM-controlled automated warehouse (MFS) on Dev and Qual systems: the warehouse drawn live with its HUs, PLC connections, devices that can be switched off, protocol faults, "what happened" and the telegram log. Mode _Wait for EWM_ opens the PLC ports for a real EWM; mode _Demo_ adds a simulated EWM so the whole flow runs without SAP. **Scenarios** (choose one at the start or on the running Mock PLC) play prepared situations, such as a crane failing with a task waiting or a connection lost mid-task, step by step, and check what EWM did. The Mock PLC runs as its own process (`sap-tests/mfs`, see its README); with `MFS_EMULATOR_URL` the app controls one that runs elsewhere (its control token goes in `MFS_EMULATOR_TOKEN`). Technical details: ports, life telegrams, acknowledgements                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Mock IDoc                  | Stands in for the partner system SAP sends IDocs to (`sap-tests/idoc`, see its README): start and stop the receiver, the address SAP posts to (SM59 type G destination, WE21 XML HTTP port), the received IDocs newest first with their control record and segments, and the answers per partner: refuse with an HTTP error, answer late to test SAP's timeout, or accept. **Try it without SAP** sends a sample IDoc in SAP's place. Tests started from the app reach the receiver it started through the `idocInbox` fixture. Its settings (address, HTTPS, login; `IDOC_*`, listed in `sap-tests/.env.example`) come from the app's environment or else `sap-tests/.env`; with `IDOC_HUB_URL` the app controls one that runs elsewhere (its control token goes in `IDOC_HUB_TOKEN`). Technical details: the SAP setup steps, the whole control record, SOAP and the request as SAP sent it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Settings                   | With sign-in on, admins only; People (invites, roles, removal) and the Activity log there too. SAP and Ariba address, user and password, saved in the computer's credential store through [`Bun.secrets`](https://bun.sh/docs/runtime/secrets) instead of a file. Shows whether each value is set, never the value. A user or password from `.env` or the environment is used only with the address set there (or one on the same host): when the address saved here points elsewhere, it is not used and the page says so. Technical details: where each value comes from and an optional Chromium path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

The run history (each run and the result and steps of each test) is kept in the app's database,
`.data/app.sqlite`, next to sign-in. The log, HTML report, screenshots, videos and traces of a
run stay files in `.data/runs/<id>/`. Runs kept in files by an earlier version
(`state.json`, `meta.json`) move into the database at the first start, and those files are
deleted (the retention rules delete steps and error messages in the database only). An earlier
version started afterwards shows no runs: it reads only those files. What retention deletes is
overwritten in the database file, not left readable in it.

## Setup

Requirements: Bun ≥ 1.4 (installs and runs scripts) and Node 22 (Playwright always runs on Node; CI
uses 22, and the recorder is only tested on 22). If the `node` on your PATH is another version, install 22 next to it and point
`PLAYWRIGHT_NODE` at it, e.g. with Homebrew:

```bash
brew install node@22   # keg-only, leaves the default node alone
echo 'export PLAYWRIGHT_NODE=/opt/homebrew/opt/node@22/bin/node' >> ~/.zshrc
```

The home page (with technical details on) shows which Node runs Playwright and warns, as does each recording's log, when it is not 22.
Other versions are untested rather than known broken: on Node 26 the tests run and report correct
lines (see the CommonJS note below), but the recorder's `playwright install chromium` was seen hanging
while it extracts the browser.

Run everything from the repo root.

**Upgrading a checkout from before the single `package.json`** (the app used to live in `app/`):
run `bun run setup` once after pulling. It moves the app's data (`app/.data`: run history, users,
passkeys), its certificate (`app/cert`) and its settings files (`app/.env` and the like, which Bun
loaded while the app ran from `app/`) to the root, where the app now looks for them, and deletes the
old installs (`app/node_modules`, `sap-tests/node_modules`, `sap-tests/recorder/node_modules`). If
something exists in both places, it moves nothing and asks you to keep one. Until then the app
refuses to start and names what is left over. Relative paths in `TEST_APP_DATA_DIR` and
`SAP_TESTS_DIR` are now taken from the repository root, not from `app/`; the app names a setting
that still points to the old place. What remains in `app/` is build output, ignored by git, and can
be deleted.

```bash
bun run setup          # installs everything (one bun install) plus both Chromium builds
cp sap-tests/.env.example sap-tests/.env   # optional: SAP_URL / SAP_USERNAME / SAP_PASSWORD; or enter them on the Settings page
bun run setup:cert     # optional, once: HTTPS + HTTP/2 via mkcert (brew install mkcert)
bun run dev            # https://localhost:5180 with a cert, otherwise http://localhost:5180
```

HTTPS is there for HTTP/2, not for security: each live run or flow view holds a streaming request
open, and HTTP/1.1 allows only six connections per host, so a few open tabs stall the app. With
`cert/` present, `dev`, `preview` and `start` serve HTTPS + HTTP/2 (`start` through a small patch
to `@sveltejs/adapter-bun`, `patches/`, the same approach as the reference app). Without it, or with
`DEV_HTTP=1` (e2e tests, CI), they stay on plain HTTP.

| Root script                                                                            | Does                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`, `build`, `preview`, `start`                                                     | The app (`start` serves the production build via adapter-bun; HTTPS + HTTP/2 when `cert/` exists)                                                                                                                                                                                               |
| `setup:cert`                                                                           | Creates `cert/` with mkcert (trusted local certificate for localhost)                                                                                                                                                                                                                           |
| `check`                                                                                | svelte-check for the app, `tsc` for sap-tests                                                                                                                                                                                                                                                   |
| `lint`, `lint:light`, `format`                                                         | oxlint/oxfmt/knip/ESLint, one run for the app and sap-tests (oxlint takes `sap-tests/.oxlintrc.json` for the files there)                                                                                                                                                                       |
| `test`, `test:unit`, `test:e2e`                                                        | App tests (Vitest once / watch, Playwright e2e)                                                                                                                                                                                                                                                 |
| `test:coverage`                                                                        | Vitest with v8 coverage of `src/lib` (text summary + HTML in `coverage/`)                                                                                                                                                                                                                       |
| `test:sap`, `test:sap:list`                                                            | Run the SAP suite directly / list its tests                                                                                                                                                                                                                                                     |
| `test:leftovers`                                                                       | Lists the sales orders killed test runs left behind; deletes them with `--delete` (see Cleaning up)                                                                                                                                                                                             |
| `test:plugin`, `test:mfs`, `test:idoc`, `test:api:mock`, `test:demokit`                | The sap-tests suites that need no SAP system (plugin, Mock PLC, IDoc receiver, OData mock, UI5 demo kit)                                                                                                                                                                                        |
| `codegen`, `report`                                                                    | Playwright-SAP recorder (WebGUI) and HTML report of the last SAP run                                                                                                                                                                                                                            |
| `odata:fetch`, `odata:generate`, `mfs:server`, `mfs:demo`, `idoc:server`, `idoc:certs` | sap-tests tools, see their sections                                                                                                                                                                                                                                                             |
| `record`                                                                               | UI5 recorder on stock Playwright: `bun run record <url> [tests/<folder>/<name>.spec.ts] [--name <title>] [--login]`; close the window to save                                                                                                                                                   |
| `setup:recorder`                                                                       | Installs the recorder and its browser (part of `setup`)                                                                                                                                                                                                                                         |
| `pregate`                                                                              | Every mechanical check before a pull request, short of the e2e tests: types, lint and format side by side (all failures in one round), then the app's unit tests and the sap-tests suites that need no SAP system. About five minutes; `bun run pregate --only static` for the first part alone |
| `ci`                                                                                   | Everything CI runs, in order                                                                                                                                                                                                                                                                    |
| `setup:mcp`                                                                            | Installs the local Svelte MCP server for Claude Code                                                                                                                                                                                                                                            |

The SAP scripts change into `sap-tests/` before they start Playwright, so its config, `.env` and
`.auth` are found as before. Run every script from the root; `sap-tests/` has no `package.json`.

### OData API tests

`sap-tests/tests/api` calls SAP OData services directly, without a browser, through typed clients
from the [SAP Cloud SDK for JavaScript](https://sap.github.io/cloud-sdk/) (OData V2). The clients
are generated from the service metadata in `sap-tests/odata/metadata` into `sap-tests/odata/clients`
after every `bun install`. They are not committed. Specs import `test` from `sap-plugin/odata`, which adds these fixtures
to the SAP locators:

| Fixture            | What it is                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sapApi`           | The system to call: `SAP_API_URL` (host only), `SAP_API_USERNAME`, `SAP_API_PASSWORD`, optional `SAP_CLIENT`, from the app's Settings page or `sap-tests/.env`. The test is skipped when they are missing. There is no fallback to `SAP_URL`, because the tests write data |
| `gwsample`         | Typed client for the Gateway sample service `GWSAMPLE_BASIC`                                                                                                                                                                                                               |
| `salesOrder`       | Typed client for the S/4HANA sales order API `API_SALES_ORDER_SRV`                                                                                                                                                                                                         |
| `outboundDelivery` | Typed client for the S/4HANA outbound delivery API `API_OUTBOUND_DELIVERY_SRV` (version 2), with its actions under `operations` (`pickAllItems`, `postGoodsIssue`, …)                                                                                                      |

Every test also has `cleanup` (see [Test data](#test-data)). Because the fixtures extend the SAP
locators, one test can create data over the API, run the flow in the UI and check the result over
the API. The UI examples do this, so none of them depends on a
customer or document number written into the test: `tests/webgui/display-order.spec.ts` creates the
order it opens in VA03, while `tests/fiori/create-order.spec.ts` and the reference test take the
customer from the system and find the order they saved by its customer reference. Both kinds delete
their order afterwards. They need `SAP_API_*` for the same system and client as `SAP_URL`, and they
are skipped without it. The bundled tests target `GWSAMPLE_BASIC`, the sample
service that ships with SAP Gateway in every ABAP system (often active in development systems,
otherwise activate it in `/IWFND/MAINT_SERVICE`), and the S/4HANA sales chain: sales orders
(`API_SALES_ORDER_SRV`) and outbound deliveries (`API_OUTBOUND_DELIVERY_SRV`), from the order to
the goods issue. These tests copy organization, customer and material from an existing order
(`helpers/sales-order.ts`): the newest standard order (type OR) without delivery or billing block
that is not rejected, so the system needs one with a main item. For another order type, change
`ORDER_TYPE` there; one that delivers on saving (rush order, cash sale) does not fit. Picking
and goods issue also need stock; for a shipping point run by a decentralized EWM they happen in EWM,
so the delivery test does not apply there. SAP's public demo system ES5 and the ABAP Cloud Developer Trial image,
which used to offer `GWSAMPLE_BASIC` without a system of your own, have both been withdrawn.

The app's Settings page has a group for these values (`SAP_API_URL`, `SAP_API_USERNAME`,
`SAP_API_PASSWORD`, `SAP_CLIENT`); saved there, runs started from the app use them, unless the
Mock OData page points them at the mock (below).

Without a system, `bun run test:api:mock` (in `sap-tests`) runs the same tests against a local
mock of the services: SAP's Fiori mock server (`@sap-ux/fe-mockserver-core`) serves each metadata
file at its `basePath`, with the fixed data in `odata/mock/data/<service>/<EntitySet>.json`. Writes
stay in memory until the run ends. Playwright starts the mock and points `SAP_API_*` at it, whatever
`.env` says. CI runs this on every pull request. The mock checks requests against the metadata, not
against SAP's business logic, so a pass on the mock does not replace a run on a real system.
Where a service needs more than the files, a script next to them adds it, with what S/4HANA would
do and refuse:

- `A_SalesOrder.js` gives a new order the next number, stores the items, partners and schedule
  lines of a deep insert in their own entity sets (SAP's metadata names no referential constraints,
  so the mock would keep them inside the order) and deletes them with the order. An order with a
  delivery cannot be deleted. An item without a pricing date gets the order's, as S/4HANA copies
  it; the mock prices nothing, so a test of prices (`tests/api/sales-order-dates.spec.ts`) runs
  only against SAP. An item without schedule lines in an order with a requested delivery date
  gets them: confirmed in full on that day or, when its `CLOSED_DAYS` close that day for the
  customer (the values of `customer-closed-day` in `odata/mock/test-data.json`), a line for the
  requested day with nothing confirmed and one confirmed on the next open day. It confirms
  everything, except a material its `NO_STOCK` lists for the item's plant: nothing confirmed.
  A new order for a customer in `CREDIT_LIMIT_EXCEEDED` gets a credit block
  (`TotalCreditCheckStatus` B). These are the values of `material-no-stock` and
  `customer-credit-limit-exceeded` in `odata/mock/test-data.json`. An order for a customer with an
  order block in its sales area (`A_CustomerSalesArea` of the mock's `API_BUSINESS_PARTNER`) is
  refused, and so is an item for a material the mock's `API_PRODUCT_SRV` has without plant data in
  the item's plant (`A_Product`, `A_ProductPlant`): the same master data the test data lookups
  search, so `customer-blocked` and `material-not-in-plant` are found there and not in
  `test-data.json`.
- `A_OutbDeliveryHeader.js` creates a delivery from the sales order items it refers to (material,
  plant, unit, quantity) and marks them delivered. It gives the quantity in the base unit too,
  converted by the factor in its `MATERIAL_UNITS` (1 CS = 12 PC for TG11, the values of
  `order-alternative-unit` in `odata/mock/test-data.json`; a unit not listed counts as the base
  unit); the actions `PickAllItems`, `PostGoodsIssue` and
  `ReverseGoodsIssue` set the statuses. Goods issue needs complete picking, a delivery with goods
  issue cannot be deleted, and the other actions of the service answer 501. There is no stock,
  warehouse or availability check.
- `API_BUSINESS_PARTNER` and `API_PRODUCT_SRV` have only master data: customers and their sales
  areas, products with their sales and plant data. Their metadata is SAP's published one (the
  on-premise business partner service from SAP-samples/cloud-sdk-js, the product service from
  SAP-samples/teched2026-DA164); `bun run odata:fetch` replaces it with the system's own.
- Both entities carry an ETag on S/4HANA, which refuses a delete or a delivery action without
  `If-Match` (428). The mock hands out no ETag, but refuses the same requests without the header,
  so a test that forgets it fails on the mock too.
- `ProductSet.js` (GWSAMPLE_BASIC) gives each product an ETag in `__metadata.etag`, from its stored
  `ChangedAt` as SAP Gateway does (whatever the read selects), and a new one with every change,
  named in the answer's `ETag` header. A change without `If-Match` gets 428, one with an outdated
  ETag 412, whatever `ChangedAt` its body carries; `If-Match: *` changes it anyway. A product
  expanded under another entity has no ETag on the mock: read it before changing it. A new product
  with an ID that exists is refused (400).
- A changeset in a `$batch` is saved whole or not at all, as on SAP Gateway: when one of its writes
  is refused, the writes before it are undone (`odata/mock/changesets.mts`; SAP's mock server alone
  keeps them). A changeset runs alone: it waits for the requests already running, and later ones
  wait for it, so undoing it never undoes a write of a test running next to it.
- For every service, an entity the mock does not have is answered with 404 in SAP Gateway's error
  format, as SAP sends it, not with an empty body.

`bun run test:odata` tests the mock itself.

In the app, the **Mock OData** page starts the same mock (`odata/mock/server.mts`) on free ports on
this computer and shows:

- where each service is served, and a switch that points the API tests started in the app at the
  mock instead of the system in the settings (off at a start). With sign-in on, only an admin
  flips it. Switching it off, or stopping the mock while it is on, keeps runs from starting until
  the mock is started again, which switches it on again, or an admin confirms on the page that the
  API tests may call the SAP system: nobody's next run writes to that system unannounced, and
  stopping and starting the mock is no way around the admin;
- every request it answered, with what was sent and what came back (bodies up to 16 KB, `$batch`
  included; the headers with technical details on). The mock keeps the values only of headers it
  knows to be harmless (content type, OData version, `sap-client` and the like); all others, logins,
  cookies and tokens among them, show as "(removed)";
- answers per service, for negative tests and retries: fail all requests or a share of them with an
  HTTP status and message, in the form SAP Gateway sends errors, optionally with `Retry-After` (for
  429 or 503); or answer late, after a fixed delay or a random one within a range;
- the data it holds now, writes included, and a reset to the data files. The mock keeps the data
  of each `sap-client` apart; the page shows that of requests without one, which is how the API
  tests started in the app call it.

The mock has no login, so it never listens beyond this computer. Its control API (log, answers,
data, reset) takes a token the app makes up for each start. A run that sends its API tests to the
mock says so in its log. If the mock stops unexpectedly while the API tests are set to call it, no
run starts until the mock is started again, with the tests back on it: they would otherwise call
the real system.

To add or update a service:

```bash
# new service: put its $metadata into sap-tests/odata/metadata/<NAME>.edmx
bun run odata:fetch      # refreshes every odata/metadata/*.edmx from SAP_API_URL
bun run odata:generate   # regenerates odata/clients (also writes odata/metadata/options-per-service.json)
bun run check            # tests that use a changed or removed field fail here
```

Commit the metadata: its diff shows the change to the interface in review. The generated clients
are large (about 7,000 lines for `GWSAMPLE_BASIC`) and are rebuilt from it, so they stay out of git.
For a new service, check `basePath` in `options-per-service.json`, add a fixture next to `gwsample`
in `sap-plugin/odata.ts` and mock data under `odata/mock/data/<directoryName>/`. The app lists these tests under
"SAP services (API)" and shows each request as a step.

The `_demo` tests run offline against an inline page, so the app has something to show before an SAP
system is connected; the Fiori/WebGUI/Ariba templates skip until their `.env` values are set. One
demo test fails on purpose to produce a trace. `tests/fiori/rule-findings.example.spec.ts` is a
`test.fixme` that shows what the rule check flags. Delete both once real flows exist.

### Business blocks

A block is one business step with a plain name, such as "Create sales order in Fiori" or "Post G/L
document (F-02)", in `sap-tests/blocks/<process>/` (`o2c`, `p2p`, `r2r`). It is ordinary
Playwright code that uses the SAP plugin, declared with `block()` from `sap-tests/sap-plugin/block.ts`:

```ts
export const openSalesOrder = block(
  {
    name: 'Open sales order in WebGUI',
    description:
      'Starts VA03 (display) or VA02 (change), enters the order number, presses Enter. …',
    process: 'o2c',
    system: 'sap', // the id in systems.json
    channel: 'webgui', // fiori, webgui or odata
    // checkedOn: 'S/4HANA 2023 FPS02', once it has run on that release
    inputs: z.object({
      salesOrder: z.string().min(1).describe('Order number'),
      mode: z.enum(['display', 'change']).default('display').describe('…')
    }),
    outputs: z.object({})
  },
  async ({ page, cleanup }: { page: Page; cleanup: Cleanup }, { salesOrder, mode }) => {
    // … the steps …
    return {};
  }
);
```

A test calls it with the fixtures it names and its inputs, and checks what it returns:

```ts
const { soldToParty } = await findSalesOrderCodes({ sapApi, salesOrder });
const order = await createSalesOrderInFiori({ page, sapApi, salesOrder, cleanup }, { soldToParty });
expect(order.soldToParty).toBe(soldToParty);
```

- **One step in the report.** Each call is a step named after the block, so a run reads as the
  business steps it went through. The steps view names it the same way before the test runs.
- **Checked inputs and outputs.** Before the block runs, its inputs are checked against the
  declaration (defaults filled in, unknown inputs refused), and its outputs before the test gets
  them. A wrong value fails at the block that got it, with the field named. TypeScript checks the
  same when the test is written.
- **The block does the whole step.** It saves, reads back what SAP stored, and registers its own
  cleanup (deleting the order, leaving VA02, reversing a posting), so every test that uses it gets
  that for free. The test checks the outputs or the screen the block leaves.
- **Helpers stay.** `sap-tests/helpers` keeps the functions that wrap locators and SAP's screens
  (`runTransaction`, `field`, `createSalesOrder`); blocks are built from them.
- **Read without running.** The app's **Blocks** page lists the blocks with their inputs and
  outputs. It reads them with `sap-tests/sap-plugin/blocks-report.ts`, which loads the block files
  in a process of its own, without the app's settings, and runs no block. Which tests use a block
  comes from the imports of the spec files.
- **Checked in CI.** `tests/_plugin/blocks.spec.ts` (`bun run test:plugin`) fails when a block
  file cannot be loaded, a declaration names an unknown process or a system that is not in
  `systems.json`, two blocks share a name, or an input or output has no `.describe()`. The API
  blocks also run in `bun run test:api:mock` through the tests that use them.

The first blocks come from the tests that existed: sales orders (find codes, create over the API
or in Fiori, open in VA02/VA03), outbound deliveries (create, pick, post goods issue) and G/L
documents (post with F-02, find with FB03, reverse with FB08, enter a header). None has a
`checkedOn` yet: the WebGUI and Fiori ones have not run on a real SAP system (#150).

### Test data

A test makes the documents it needs itself, over the API (`helpers/sales-order.ts`), and deletes
them afterwards. Master data that a test cannot make, such as a blocked customer or a material
without stock, comes from the **test data catalog**:

- `sap-tests/test-data/catalog.ts` (committed) names each entry by what it is for, says what the
  data must be in SAP, and gives its fields.
- One JSON file per SAP system and client holds the values, for example
  `sap-tests/test-data/qas-100.json`. Git ignores these files: they hold company master data, and
  this repository is public. Start from `example.json`, which has made-up values for every entry,
  and leave out the entries the system does not have yet.
- `SAP_TEST_DATA` chooses the file: a name (`qas-100`) for a file in `sap-tests/test-data`, or an
  absolute path to a `.json` file, for example one mounted from a ConfigMap. Set it in
  `sap-tests/.env` or in the app's environment; runs started from the app pass it on.
- A system of `sap-tests/systems.json` may name its own file with `"testData": "qas-100"` (a name
  or an absolute path, as above; no file called `example.json`, wherever it is). The tests that start signed in to that system read it; tests of
  a system without one, and tests that start without a system (the API tests), read the file
  `SAP_TEST_DATA` names. So two systems with different master data each get their values.

A test asks for an entry with the `testData` fixture, which every `test` from `sap-plugin` has:

```ts
test('order for a blocked customer is refused', async ({ page, testData }) => {
  const { customer, salesOrganization } = await testData('customer-blocked');
  // …
});
```

The key is checked by TypeScript. The test is skipped when `SAP_TEST_DATA` is not set or its file
has no such entry, so the catalog can grow before every system has the data. It fails when the file
named cannot be read, or when the file has a key the catalog does not know or a value of the wrong
shape. A new entry goes into `catalog.ts`, with a description someone can set the data up from, and
into `example.json`; a plugin test checks that the two match. A [workflow](#workflows) checks
before its tests are written that the keys its plan names are in the catalog and have values.

Some data can be found in the system instead of written down. An entry with `lookup` in
`catalog.ts` has a function of the same key in `sap-tests/test-data/lookups.ts`: when the file has
no value for the key, the test looks the data up over the API in the system `SAP_API_URL` names,
once per worker. A value in the file always comes first, so a person can still fix the data a test
uses. A lookup only reads; it searches for what the entry's description asks for and picks the
same data on every run while the system's data stays the same (the first match by number). When
nothing matches, or `SAP_API_*` is not set, the test is skipped with both reasons; when the lookup
itself fails (no answer, a refused request), the test fails. A test whose system has values of
its own (`testData` in `systems.json`, its own or, for a system with targets, its target's) never
looks up: `SAP_API_URL` may name another system, and its data would be typed into the wrong one. The report notes which data was looked up
(`test-data`); the values show in the test's steps. The workflow's check counts a key that a run
would look up as there, also without a values file, since only a run can tell whether SAP has the
data; without `SAP_API_*` (or the OData mock standing in), or for a system with its own file, the
key needs its values like any other.

| Key                     | Looked up                                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customer-blocked`      | The first customer with an order block in the sales area of the newest order the tests copy from (`API_BUSINESS_PARTNER`)                                                                 |
| `material-not-in-plant` | The first material sold in that sales area, not blocked, without plant data in that order's plant (`API_PRODUCT_SRV`), with that sales area; skipped when the order's item names no plant |

Found by a lookup, an entry has no `message`, so the negative tests check the severity of the
refusal but not its code. Customizing (posting periods, fiscal year variant, factory calendar) and
data no standard API reads stay in the file. `material-no-stock` is not looked up: a material
without stock is not one to search for by number.

#### Is the system ready? (environment preflight)

Many failures against a test system are not errors of the test or the application: a blocked
customer whose block was lifted, a material that got stock, a locked test user, a service nobody
activated. The environment preflight (`sap-tests/sap-plugin/preflight.ts`) checks for these through
the APIs, reading only:

- every service in `odata/metadata` answers its `$metadata` to the API user (so that user can sign
  in too: at the first service alone, the others only when it was not refused there);
- each test user of a system with SAP's own login can sign in (HTTP basic authentication at the
  launchpad's start-up service, after the address passed the target check; a system that sends the
  sign-in to an identity service is reported as such);
- there is an order the sales order tests can copy their codes from, and its material has stock in
  its plant;
- each value of the values file (`SAP_TEST_DATA`) still is what its catalog entry says, by the
  check of the same key in `sap-tests/test-data/checks.ts`: the blocked customer is still blocked,
  the customers the tests order for are there and not blocked, the material without stock still
  has none, the material for `order-alternative-unit` has stock for the three cases the test
  orders. Customizing (credit limits, factory calendars, posting periods) is not checked.

On the home page, **Check the systems** (in Setup) runs every check on the landscape chosen in the
top bar, with the settings a run there gets, and lists what is missing per system. It names the
service, the test user's id or the catalog key, never a value of the system. It follows a run's
rules: on a protected landscape only an admin may start it, it does not start while the Mock OData
page holds runs back, and each check is in the activity list. A sign-in that was refused (a test
user's or the API user's) is not tried again for half an hour while its settings stay the same, as
each try counts towards a lock in SAP: the checks meanwhile say so instead, on every landscape the
system has the same settings on. A new password or user is tried at once.

In a run, the `testData` fixture checks a value from the file before the test gets it, once per
worker; when the value no longer holds, the test is skipped as "system not ready", and the run page
says which entry and why. Like a lookup, this happens only for a test without values of its own,
against the system `SAP_API_URL` names. A check that cannot run (a service the test does not need
is not active or not allowed for the API user, no answer within 30 s) stops no test: the value goes
out unchecked, and the report notes why (`test-data`). Before the first check of a run, the API user's
sign-in is tried once at the first service, by whichever worker needs it first; the others take its
answer. When the user was refused or the system did not answer, no value is checked in that run,
so a wrong API password costs one try per run, not one per test or worker. While the Mock OData
page serves the API tests, a value of the settings' file is not checked against the mock, which
knows only `odata/mock/test-data.json`: the note says so, and **Check the systems** checks the
mock's own values.

The stock check reads `API_MATERIAL_STOCK_SRV`. Its metadata in the repository is a part written by
hand from SAP's description of the service; `bun run odata:fetch` replaces it with the system's own.
A new check is a function under the catalog key in `checks.ts`, with mock data under
`odata/mock/data` that the value in `odata/mock/test-data.json` passes.

`bun run test:api:mock` chooses `sap-tests/odata/mock/test-data.json`: values the OData mock acts on,
such as a customer whose orders get a credit block. An entry the mock should know goes there and
into the mock's data (`odata/mock/data/API_SALES_ORDER_SRV/A_SalesOrder.js` for the credit block).
An entry that can be looked up stays out of it: the mock's master data has it, and the tests find it
there as on SAP.

`tests/api/sales-order-negative.spec.ts` is the first negative test with the catalog: it sends an
order for the `customer-blocked` customer and expects SAP to refuse it with status 400 and a message
of severity error, and to save nothing. Beforehand it saves the same order for another customer of
the sales area, so the refusal comes from the customer and not from the order type or material.
That alone does not show it is the order block: a customer that does not exist in the sales area is
refused too. The report notes SAP's message code (`sap-message`); once a person has checked it is
the order block's, it goes into the entry as `message`, and from then on the test checks it.
`odataError(error)` from `sap-plugin/odata` reads what SAP Gateway answered.

The same file has three more negative tests, each with valid data first where that can be known:

- `customer-credit-limit-exceeded`: SAP saves the order with a credit block
  (`TotalCreditCheckStatus` B). The same order for another customer of the sales area has none.
- `material-not-in-plant`: SAP refuses an item for the material from that plant, like the order
  block, with `message` once a person has checked it. The same order with the material of an
  existing order from that plant is accepted (`findOrderTemplate` with `plant`), from the entry's
  optional `salesArea` when it names one, a sales area the material is sold in; a lookup always
  fills it, so the refusal cannot come from a sales area the material is not sold in.
- `material-no-stock`: SAP saves the order, but confirms nothing by the first day it confirms the
  same order for the material of an existing order from that plant. Stock is a matter of now, so
  both orders ask for the day the test runs; the check compares the two orders, not either with
  that day, because shipping lead times move any confirmation past it. When the other material is
  not confirmed either, the test fails: it cannot tell missing stock from scheduling.

The material entries take an optional `unit`, a sales unit of the material; without it the order
uses the unit of the order it copies from, which may not fit the material.

Two negative tests in the file need no test data. One sends an order with the sold-to party left
empty. The other sends one whose item names a material that does not exist: a number the test
makes up and first looks for in the product master (`API_PRODUCT_SRV`), so it fails rather than
use a material that exists. SAP must refuse both, as above, after the same order with the sold-to
party and material of an existing order was accepted. The OData mock refuses both too. WebGUI's
status bar gives the type of a message but not its number, so
`tests/webgui/sales-order-entry-errors.spec.ts` checks the same cases on VA01 by type: the first
screen without an order type gets an error and stays, the same screen with the order type of an
existing order goes on to the overview, and there a made-up sold-to party (checked against
`API_BUSINESS_PARTNER` first) gets an error, after which that order's customer is taken. It signs
in as `sales-en`, because the API returns the order type's key (OR) and VA01 reads it in the
user's language (TA in German). It never saves an order. It has not run on an SAP system yet.

Dates that matter to a test come from the test or the catalog, never from the day it runs.
`tests/webgui/closed-posting-period.spec.ts` fills F-02's first screen for a G/L posting dated in
a posting period that OB52 has closed (test data `posting-period-closed`: company code, a day in a
closed and one in an open period, the closed day's fiscal year, document type, currency and a G/L
account). SAP must refuse it with an error that names the fiscal year and stay on that screen. The
same header dated in the open period must go on to the line item, so the refusal comes from the
date. The test never posts, so it leaves nothing behind. It has not run on an SAP system yet.

`tests/webgui/fiscal-year-change.spec.ts` posts a G/L document with F-02 on the last day of one
fiscal year and one on the first day of the next (test data `fiscal-year-change`: both days with
the fiscal year and period SAP must put them in, the company code, two G/L accounts and a reversal
reason). FB03 must find each in its own fiscal year, with its posting day and period. Unlike the
tests above it really posts: the cleanup reverses each document with FB08 on its own posting day,
so it runs only in a test client with number ranges of its own, and both periods must be open.
Each document's header text is a reference from `newReference()`. Document numbers start again in
each fiscal year, so the test finds its document by number and header text, in the expected year
or the other one, and reverses it in the year it was found in, never a document of the same number
that is not its own. One it could not find again stays, and a person finds it by the header text.
The number ranges of the document type and of its reversal need intervals for both fiscal years.
It has not run on an SAP system yet.

`tests/api/sales-order-factory-calendar.spec.ts` tests the factory calendar in delivery
scheduling over the API (test data `customer-closed-day`). A sales order requested for a day on
which the customer's unloading point receives no goods must be confirmed in full for the next
working day of its calendar. A second order requested for that working day must keep its day, so
the move comes from the calendar and not from lead times. Both days lie years ahead, inside the
calendar's years. The test runs on the mock too, which closes that day for its customer (below).
It has not run on an SAP system yet.

#### Cleaning up

Every `test` from `sap-plugin` has the `cleanup` fixture, not only those of `sap-plugin/odata`.
`cleanup(label, undo)` registers an undo step for data the test made. The steps run after the test,
newest first, each as a step of the report:

- also after the test failed or timed out, and when a run is stopped with the app's Stop button;
- while the test's page is still open, so a step can also reverse a document in the UI (VF11, MBST),
  however the test lists its fixtures;
- all of them, also after one failed. A failing step fails the test: what it leaves behind would
  break later runs.

For a document saved in the UI, register the step before the save, as `deleteByReferenceAfterTest`
does for sales orders: a test that fails between the save and the line that reads the number still
deletes it.

A run that is killed (the computer shut down, the process ended with SIGKILL) runs no undo steps.
`bun run test:leftovers` finds what such runs left behind: the sales orders whose customer reference
comes from `newReference()` and is older than 24 hours, in the system `SAP_API_*` names. It lists
them; `bun run test:leftovers --delete` deletes them, and `--older-than <hours>` sets another age.
It keeps younger orders, because a run on another computer may still use them, and it never runs by
itself. An order with a delivery or an invoice is not deleted: those come first. Other documents
than sales orders it does not know.

### Running tests in parallel

The suites that need no SAP system (`test:plugin`, `test:mfs`, `test:idoc`, `test:odata`,
`test:api:mock`) run on half of the CPU cores at once. Their tests share only the local mocks, which
keep them apart.

Runs against SAP systems, from the app or with `test:sap`, run one test at a time unless
`SAP_TEST_WORKERS` says otherwise: a number of tests at once (`2`), or a share of the CPU cores
(`50%`). Set it in `sap-tests/.env` or in the app's environment. Playwright then runs test files side
by side; the tests within one file still run in order.

Each test makes its own documents and finds them by a reference no other test has (`newReference()`
in `helpers/sales-order.ts`, which includes a random part). The customer and material it copies
(`findOrderTemplate`) come from the newest order no test made, so it never takes over those of a
test still running, such as a negative test's blocked customer. Before you raise the number for an
SAP system, try it on the test client. Tests running side by side still share:

- **Stock and locks.** The delivery test posts goods issue for the material of the newest standard
  order. Two such tests at once can run out of stock or meet SAP's lock on the material. Tests on
  the same material and plant need enough stock for all of them.
- **The saved session.** All tests of a system start with the one session its sign-in project
  saved, like tabs of one browser. Whether the system allows that many sessions of one user at once
  has not been checked on S/4HANA.
- **IDoc replies.** `idocInbox.reply(partner, …)` applies to all IDocs for that partner while the
  test runs, including those of other tests. Tests that set replies for the same partner must not
  run side by side.

**Several runs in the app.** The app runs one run at a time unless `TEST_APP_MAX_RUNS` allows more
(up to 8). A start that cannot run now waits in a queue on the **Results** page, which says what it
waits for; the person who started it, or an admin, can take it out before it starts. Two runs on the
same system never go at once, whatever the number: a run signs in to each system its tests need,
and each of that system's test users, and saves those sessions in one place, so a second run there
would replace them. Runs on different systems, or on none (the demo, the mock suites), go side by
side, each with its own results, traces and report. The healer, the planner and the generator still
work alone: runs wait while they work, and they start only when no run is going. A workflow
whose planner or generator waits keeps its place: runs started after it wait until its session has
begun. With sign-in on, one person has at most 5 runs waiting. Runs the AI
assistants start after a person has read their tests start at once or not at all, and never before
runs that wait on the same system.

### Moving tests from UFT

The **Move from UFT** page translates UFT One GUI tests into Playwright tests of this project, so that
UFT can be retired test by test. It is separate from any import of manual test cases: UFT holds
the automated tests, and nothing of them goes anywhere else.

**Where the tests come from.** Either a folder chosen on the page (a UFT test, or a folder with
several), or a Git repository set on the Settings page (`UFT_GIT_URL`, `UFT_GIT_BRANCH`,
`UFT_GIT_USER`, `UFT_GIT_TOKEN`; HTTPS only, the token never in the address). Only the text files of
UFT are read: the action scripts (`Action<n>/Script.mts`), function libraries (`.qfl`, `.vbs`) and
object repositories exported as XML. The binary files (`Test.tsp`, `*.mtr`, `ObjectRepository.bdb`,
`*.tsr`, `Default.xls`) are neither uploaded nor checked out (Git: a shallow, sparse checkout into
`.data/uft/git`; an upload is kept in `.data/uft/uploads` for a day). The server needs `git` on its
PATH for the repository. Only the app reads the `UFT_GIT_*` settings; test runs never get them.

**Export the object repositories to XML first** (Object Repository Manager › File › Export to XML),
next to the tests: UFT keeps them in binary files. Without them a script names its objects only by
their logical names ("Order Type"), and the import cannot know which field that is.

**What is translated.** SAP GUI for Windows becomes SAP WebGUI, which shows the same transactions and
screens: WebGUI's SIDs are the IDs of SAP GUI Scripting that UFT recorded, so a field is written as
the WebGUI recorder writes it (`getByRoleSID('textField', { name: 'VBAK-AUART' })`, else
`locateSID(…)`). OK code plus Enter becomes `runTransaction`, `SendKey` and toolbar buttons
(`btn[n]`) become `pressKey`, status bar checks `expectStatusBar`, fields, check boxes, radio buttons
and tabs become `fill`, `check`, `click`. Web and SAPUI5 objects become UI5 locators where the
repository names their text or placeholder (`button(page, 'Go')`), `Navigate` opens the same path on
`SAP_URL`. Fixed waits, `Sync` and sign-in steps are dropped (each test starts with
`page.SAPLogin`). Values from the data sheet, test parameters and environment become constants
(`DATA`, `PARAMETERS`, `ENVIRONMENT`) to fill in: `Default.xls` is binary. The flow in `Action0`
runs each action as a `test.step`, also an action of another test in the source.

**What is not.** Conditions and loops with what is inside them, combo boxes, grids and table
controls without full IDs, checkpoints (their checks are in binary files), function library
calls, `SetSecure` and password fields (use `fillSecret` with a setting), and anything the import
does not know. Each stays in the test file as its UFT statement in a comment marked `TODO UFT`, with
the reason; a line translated on an assumption ends in `// check: …`. A test with anything left to
do is `test.fixme`.

**What is written.** Per UFT test `sap-tests/tests/<webgui or fiori folder>/uft-<name>.spec.ts`,
tagged `@uft` and `@uft-<name>`, and a plan `sap-tests/specs/uft-<name>.plan.md` in the planner's
format that lists every statement and what became of it (the generator agent can fill in the rest
from it). SAP GUI tests (also those that drive a browser as well) go to the WebGUI folder of the SAP
system in `systems.json`, browser-only tests to its Fiori folder. The test file starts with
`// Aus UFT übersetzt, geprüft von:`, which the Tests page reports until someone puts their name
there. Importing again never replaces a test file, and a plan only when asked to.

**When a UFT test can go.** The page shows per test: statements still to do, ready to run (no
`TODO UFT` left, still `test.fixme`), needs review, and then the passes in a row from the run
history; after 10 (the reliability criterion of the Home page) the UFT test can be retired.

### Settings (environment variables of the app)

| Variable                                                  | Default                                  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SAP_TESTS_DIR`                                           | `./sap-tests`                            | Test project to drive. Inside this repository it shares the root install; a test project elsewhere needs its own `node_modules`                                                                                                                                                                                                                                                                                                                    |
| `TEST_APP_PACKAGES_DIR`                                   | the install of `SAP_TESTS_DIR`           | Where the app finds Playwright, the recorders and the packages of the Mock PLC and the IDoc receiver, and the recorders load them from. Set by the app's own tests, which run stand-ins; not needed otherwise                                                                                                                                                                                                                                      |
| `TEST_APP_DATA_DIR`                                       | `./.data`                                | The database (`app.sqlite`: run history and sign-in) and each run's files                                                                                                                                                                                                                                                                                                                                                                          |
| `TEST_APP_TESTS_GIT`                                      | `off`                                    | `commit`: each test a person saves in the app becomes a commit on a branch of its own in the git repository of `SAP_TESTS_DIR`; `push` also pushes that branch. See "Saving tests in git" below                                                                                                                                                                                                                                                    |
| `TEST_APP_TESTS_GIT_REMOTE`                               | `origin`                                 | With `TEST_APP_TESTS_GIT=push`: the remote the branches go to. The push uses the credentials set up for that repository on the app's computer                                                                                                                                                                                                                                                                                                      |
| `TEST_APP_GIT_NAME`, `TEST_APP_GIT_EMAIL`                 | `SAP Test Lab`, `sap-test-lab@localhost` | The app's name in git: the committer of its commits, and their author when sign-in is off                                                                                                                                                                                                                                                                                                                                                          |
| `TEST_APP_MAX_RUNS`                                       | `1`                                      | How many runs go at once, from 1 to 8. A run that cannot start waits in the queue on the Results page, also while the healer, the planner or the generator works. Two runs never share a system: each signs in to its systems and their test users, and a second run there would replace that sign-in                                                                                                                                              |
| `TEST_APP_KEEP_RUNS`                                      | unset (keep all)                         | Keep only the newest N runs; older ones are deleted after each run. Off by default because the run history is the evidence for the pilot criterion                                                                                                                                                                                                                                                                                                 |
| `TEST_APP_KEEP_REPORT_DAYS`                               | `14`                                     | Days a run keeps its Playwright report, screenshots, videos and traces. Also the days a failure stays in full after the test passed again                                                                                                                                                                                                                                                                                                          |
| `TEST_APP_KEEP_STEPS_DAYS`                                | `30`                                     | Days a run keeps the steps of its tests and its log                                                                                                                                                                                                                                                                                                                                                                                                |
| `TEST_APP_KEEP_FAILURE_DAYS`                              | `90`                                     | The longest a failure is kept in full, fixed or not. These files show SAP data, so set this to what your company allows                                                                                                                                                                                                                                                                                                                            |
| `TEST_APP_RETENTION`                                      | on                                       | `off` never deletes anything from a run                                                                                                                                                                                                                                                                                                                                                                                                            |
| `TEST_APP_BACKUP_DIR`                                     | unset (no backups)                       | Folder that gets a copy of the database at the start and then on a schedule: an absolute path on another disk than the data directory, which exists when the app starts. See [Backing up the database](#backing-up-the-database)                                                                                                                                                                                                                   |
| `TEST_APP_BACKUP_EVERY_HOURS`                             | `24`                                     | Hours between two backups                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `TEST_APP_BACKUP_KEEP`                                    | `7`                                      | How many backups stay in the folder; the app deletes its older ones                                                                                                                                                                                                                                                                                                                                                                                |
| `TEST_APP_HEALER`                                         | the admin's switch                       | `on` or `off` fixes it; unset, an admin turns the healer on under Settings → "AI assistants" (off at first). On, it shows "Diagnose with healer" on failed tests (see "The healer in the app"). Sends the test, its error and what the screens show to the AI provider of `TEST_APP_AI`: turn it on once that is approved (guide §9)                                                                                                               |
| `TEST_APP_HEALER_BUDGET_USD`                              | `5`                                      | The most one healer session may cost, as the Agent SDK estimates it; it stops there                                                                                                                                                                                                                                                                                                                                                                |
| `TEST_APP_PLANNER`                                        | the admin's switch                       | `on` or `off` fixes it; unset, an admin turns the planner on under Settings → "AI assistants" (off at first). On, "Record a test" → "Let the AI plan it" starts the planner (see "The planner in the app"). It clicks through the application on its own, with a test user's rights, and sends what the screens show to the AI provider of `TEST_APP_AI`: turn it on once that is approved (guide §9)                                              |
| `TEST_APP_PLANNER_BUDGET_USD`                             | `5`                                      | The most one planner session may cost, as the Agent SDK estimates it; it stops there                                                                                                                                                                                                                                                                                                                                                               |
| `TEST_APP_PLANNER_HOSTS`                                  | none                                     | Further hosts the planner's browser may reach, separated by commas (`host` or `host:port` for https, `http://host` for plain http): a CDN the application loads UI5 from, an identity provider it signs in through. Everything else is blocked                                                                                                                                                                                                     |
| `TEST_APP_GENERATOR`                                      | the admin's switch                       | `on` or `off` fixes it; unset, an admin turns the generator on under Settings → "AI assistants" (off at first). On, "Record a test" → "Let the AI write tests" starts the generator on a plan (see "The generator in the app"). Like the planner it sends what the screens show to the AI provider of `TEST_APP_AI`                                                                                                                                |
| `TEST_APP_GENERATOR_BUDGET_USD`                           | `5`                                      | The most one generator session may cost, as the Agent SDK estimates it; it stops there                                                                                                                                                                                                                                                                                                                                                             |
| `TEST_APP_RUN_BOUNDARY`                                   | on, on macOS                             | `off` starts a generator session without sign-in outside the sandbox of macOS (see "The generator in the app"). Only for a computer on which the sandbox keeps the browser from starting                                                                                                                                                                                                                                                           |
| `PLAYWRIGHT_NODE`                                         | first `node` on PATH                     | Node binary used to start Playwright (Bun's `node` shim is skipped). Should be Node 22 (the tested version); set it when the default `node` is another version                                                                                                                                                                                                                                                                                     |
| `DEV_PORT`                                                | `5180`                                   | Port of `bun run dev` (fails if taken instead of moving to another port)                                                                                                                                                                                                                                                                                                                                                                           |
| `PREVIEW_PORT`                                            | `4180`                                   | Port of `bun run preview` (fails if taken)                                                                                                                                                                                                                                                                                                                                                                                                         |
| `E2E_PORT`                                                | `4180`                                   | First of the two ports of the e2e tests (`bun run test:e2e`); the second server takes the next one. Fails if one of them is taken: a second checkout that runs them at the same time sets another port here                                                                                                                                                                                                                                        |
| `PORT`                                                    | `3000`                                   | Port of `bun run start` (adapter-bun)                                                                                                                                                                                                                                                                                                                                                                                                              |
| `HOST`                                                    | `127.0.0.1`                              | Address `bun run start` listens on. Another address (the network) needs `TEST_APP_AUTH=passkey`: without sign-in the app refuses to start there, since it can start runs and the recorder with the saved credentials. Unset, the built server listens on `127.0.0.1` however it is started. Without sign-in the app also refuses every request that does not come from this computer, whatever started the server (`vite dev --host`, for example) |
| `TEST_APP_AUTH`                                           | `off`                                    | `passkey`: everyone signs in with a passkey (see below)                                                                                                                                                                                                                                                                                                                                                                                            |
| `BETTER_AUTH_URL`                                         | unset                                    | The app's https address, e.g. `https://lab.example.com`, with sign-in on. Passkeys belong to its host name, and cookies are Secure. Required when `HOST` is not this computer (the app refuses to start without it); on a laptop the address of each request is used                                                                                                                                                                               |
| `TEST_APP_CLIENT_IP_HEADER`                               | unset                                    | The header the reverse proxy sets to the client's address (e.g. `x-real-ip`), for rate limiting per client. Unset, the connection's address counts: behind a proxy, the proxy's                                                                                                                                                                                                                                                                    |
| `BETTER_AUTH_SECRET`                                      | generated                                | Signs the session cookies. Unset, one is generated once into `<data dir>/auth-secret` (readable by this user only)                                                                                                                                                                                                                                                                                                                                 |
| `TEST_APP_SETUP_TOKEN`                                    | random                                   | The token of the setup link for the first admin (at least 24 characters). Unset, a random one is logged at each start while nobody is registered                                                                                                                                                                                                                                                                                                   |
| `TEST_APP_RECOVERY`                                       | unset                                    | `on`: logs a recovery link at start, when no admin is left who can sign in; with one, the app does not start. `force`: logs it all the same (a lost passkey; see below). Unset it again afterwards                                                                                                                                                                                                                                                 |
| `TEST_APP_RECOVERY_TOKEN`                                 | random                                   | The token of the recovery link (at least 24 characters). It works once, in the hour after the start that first opened it. Unset, a random one is logged at each start with `TEST_APP_RECOVERY` set                                                                                                                                                                                                                                                 |
| `TEST_APP_ALLOWED_HOSTS`                                  | unset                                    | Extra host names the app answers to, comma-separated. By default it answers only to `localhost` and IP addresses, so a web page cannot reach it under its own name (DNS rebinding). Set this when you open the app under another name, for example behind a proxy                                                                                                                                                                                  |
| `TEST_APP_CHILD_ENV`                                      | unset                                    | More environment variables to hand to test runs, recorders and mock servers, comma-separated. They get only the system's variables and the test project's settings (see "Credentials" under the AI section); name here what a test of yours reads besides those. The app's own secrets are never handed on                                                                                                                                         |
| `TEST_APP_AI`                                             | `off`                                    | `vertex` or `foundry`: the AI features use Claude through the company's Vertex AI or Microsoft Foundry (see "AI provider" below). `anthropic`: the direct Anthropic API, for local tests only (refused with sign-in on or `HOST` on the network). No other value is accepted                                                                                                                                                                       |
| `TEST_APP_AI_MODEL`                                       | `claude-opus-5-5`                        | The model. On Foundry, the name of its deployment                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GOOGLE_VERTEX_PROJECT`, `GOOGLE_VERTEX_LOCATION`         | unset                                    | With `TEST_APP_AI=vertex`: the Google Cloud project and its location, `eu` for the EU endpoint. Sign-in uses Google's credentials: `gcloud auth application-default login` on a laptop, a service account (`GOOGLE_APPLICATION_CREDENTIALS`) or workload identity on the cluster                                                                                                                                                                   |
| `ANTHROPIC_FOUNDRY_RESOURCE`, `ANTHROPIC_FOUNDRY_API_KEY` | unset                                    | With `TEST_APP_AI=foundry`: the name of the Foundry resource (the first part of `<resource>.services.ai.azure.com`) and its key                                                                                                                                                                                                                                                                                                                    |
| `ANTHROPIC_API_KEY`                                       | unset                                    | With `TEST_APP_AI=anthropic`: your Anthropic API key, for local tests                                                                                                                                                                                                                                                                                                                                                                              |

### Saving tests in git

Tests stay `.spec.ts` files in a git repository, so that a change passes the checks and CI before
it reaches the main branch. In a checkout where people work themselves (an IDE, this repository),
the app only writes files, and committing stays with them: `TEST_APP_TESTS_GIT` is off.

Where the app has the test project to itself (a standalone install, the cluster), set
`TEST_APP_TESTS_GIT=commit` or `push`. Each save then becomes a commit on a new branch
`tests/<date>-<time>-<name>`, made from the commit that is checked out:

- a recording, once it is saved. Not one made with the web recorder that types text: the app
  cannot tell a password typed there from other text, and a commit would keep it. The
  recorder's log says so; check the test and commit it yourself;
- what an import from UFT, Octane or Signavio wrote or replaced;
- a plan corrected on its page, an IDoc type or sample saved or deleted;
- tests of the generator and repairs of the healer, only once a person has read them and run or
  kept them. Code nobody has read is never committed.

The author is the person who saved it, the committer the app. The commit is made beside the
checkout: the working tree, the index and the checked-out branch stay as they are, and runs keep
using the files on disk. Files git ignores (`test-data/*.json` with real values, `*.recording.ts`)
are never committed, nor files outside the test project. A save stands when git fails; the activity
log and the server's log say why. Opening the pull request is still a person's step on the git
host.

Each run records the commit its tests came from and the files that differed from it, whatever the
setting: the run page shows them with Technical details on.

### Backing up the database

With `TEST_APP_BACKUP_DIR` set, the app copies its database (`app.sqlite`: run history, people and
sign-in) into that folder when it starts and then every `TEST_APP_BACKUP_EVERY_HOURS`. Each backup is a
new file, `app-<UTC time>.sqlite`, for example `app-20261203T221039Z.sqlite`: a complete database as of
one moment, also while tests run. While the copy is made the app answers no requests: a moment for a
small database, seconds for a large one. A backup that fails, or that takes longer than 30 minutes to
write into the folder and is then cancelled, is logged and tried again at the next interval. While a
write that was given up has still not ended (a share that does not answer), the next backup is skipped
and the log says so; backups go on when that write ends. If it never does (a share that was replaced
under the running app, not brought back), restart the app. The backups before it stay.

The folder is yours to provide:

- **On another disk than the data directory**: a mounted volume or a network share. A backup on the
  same disk is lost with it.
- **It exists when the app starts.** The app does not create it and does not start without it, so a
  volume that is not mounted is noticed. It cannot tell an empty mount point from the volume itself,
  though: if the mount point exists without the volume, the backups land on the local disk.
- **A folder of its own, for this installation only.** Not in or around the data directory, the test
  project or its installed packages: the app does not start with such a folder. Two installations that
  share one folder would count each other's backups as their own and delete them.
- **Restricted and, where it leaves the machine, encrypted.** The backup holds everything the run
  history shows of SAP, and the people with their passkeys' public keys. The app writes each backup
  readable by its own user only; who may read the folder is up to the volume. When the folder can be
  written by other users of the computer, or belongs to one of them, the app says so in its log at the
  start: they could put a
  database of their own in a backup's place. Tests nobody has read
  run inside a boundary that hides the folder from them (macOS; see the run boundary).

The app keeps the newest `TEST_APP_BACKUP_KEEP` backups and deletes its older ones after each new
backup. When that fails, the log says so and the backup itself still counts. A backup with a later
name than the one just written (from a clock that was ahead) is left alone until its time has come: at
most `TEST_APP_BACKUP_KEEP` of them, and the log names them after every backup. A backup also keeps what the app has deleted since (runs past their retention, a removed
person), so keep no more than your retention allows. Other files in the folder are left alone. A backup
is written beside its final name (`.part`) and renamed when all of it is on the disk, so every
`app-<UTC time>.sqlite` in the folder is a whole one. A `.part` file left by a backup that was cut off
is deleted once it is older than the longest a backup can take.

Sessions are left out of the backup, so reading the folder is not signing in to the app. After a restore
everybody signs in again with their passkey.

The copy is first made in `TEST_APP_DATA_DIR/backup`, a folder of this user only, where SQLite has a
local disk. The app removes its own copies there before and after each backup and leaves other files
alone. That folder must not be a link.

Not in the backup: the files of each run under `TEST_APP_DATA_DIR/runs` (reports, screenshots, videos,
traces). After a restore the run history is complete, but runs whose files are gone show no report.

To restore: stop the app, copy the backup you want into the data directory as `app.sqlite`, delete
`app.sqlite-wal` and `app.sqlite-shm` if they are there, and start the app.

Object storage (S3 and the like) is not supported by the app. To get the backups there, sync the folder
from outside the app. With `TEST_APP_BACKUP_BUCKET` still set from an earlier version, the app does not
start and says so.

### Signing in to the app (passkeys)

With `TEST_APP_AUTH=passkey`, every page, data request and run file needs a signed-in person.
People sign in with a passkey (Touch ID, Windows Hello, a phone or a security key); there are no
passwords. Users, sessions and passkeys are kept by [Better Auth](https://better-auth.com) in the
app's database, `<data dir>/app.sqlite` (Bun's built-in SQLite through
[Drizzle](https://orm.drizzle.team)), readable by this user only. Its schema is in
`src/lib/server/db`; `bun run db:generate` turns a change there into a migration in
`drizzle/`, which the app applies when it starts.

- **First admin.** While nobody is registered, the server logs a one-time link
  (`/signin#setup=…`). Whoever opens it registers a passkey and becomes the admin. On a cluster,
  read it with `kubectl logs`, or set `TEST_APP_SETUP_TOKEN`. Until the first admin is
  registered, the server log is a secret: whoever reads it (pod logs, a log collector) can
  become the admin. Register right after the first start, and let only people you would make
  admin read the log until then. The same holds for the log of a start with a recovery link.
- **Lost admin access.** If no admin can sign in any more (a lost passkey, a new computer),
  restart the app with `TEST_APP_RECOVERY=force`. The server logs a link (`/signin#recover=…`)
  that registers a passkey as a new admin. It works once, for an hour after the start, and the
  Activity log shows it. Remove the old account under Settings → People, then unset
  `TEST_APP_RECOVERY`. Only who starts the server and reads its log gets the link.
  `TEST_APP_RECOVERY=on` does the same when no admin is left who is not blocked; while one
  exists, the app does not start with it, so a setting left on cannot hand out an admin link at
  every restart. A fixed `TEST_APP_RECOVERY_TOKEN` works in the hour after the start that first
  opened it; a later start needs another token.
- **Everyone else** gets an invite link from an admin (Settings → People). It works once, for 72
  hours, and is not shown again. Invites nobody has used yet are listed there and can be
  revoked. The invite sets the role: admins also change the settings
  (which hold the SAP passwords) and manage people; members run, record and read results.
- **Links and access logs.** The token of a setup, recovery or invite link is in the part after
  `#`, which a browser does not send, so opening the link leaves no token in an access log. The
  request that registers the passkey still carries the token in its query string. Until it is used
  or expires, whoever reads the access log of a proxy in front of the app could register with it:
  keep that log from people who must not.
- **Managing people** (Settings → People, through Better Auth's admin plugin): make someone admin
  or member, block them (signed out at once, cannot sign in until unblocked) or remove them with
  their passkeys and sessions. Nobody blocks or removes themselves, and the last admin who is
  not blocked keeps the role and the access. Removing or blocking someone, or making an admin a
  member, also ends the unused invites that person made. Better Auth's admin endpoints
  (`/api/auth/admin/…`) answer only these settings, not a direct call, and nobody changes their
  own name. Admins cannot act as another person (impersonation is off). A session otherwise ends
  after 12 hours without use.
- **Rate limiting** of sign-in calls is always on (Better Auth turns it on in production mode only).
  It counts per client address. Without `TEST_APP_CLIENT_IP_HEADER` that is the address of the
  connection, never `X-Forwarded-For` (a client could set that itself). Behind a reverse proxy
  every connection comes from the proxy, so all clients then share one limit and one of them can
  use it up for everyone: set `TEST_APP_CLIENT_IP_HEADER` to the one header your proxy sets.
- **Adding a passkey** while signed in, and **inviting an admin**, need a sign-in in the last 10
  minutes. Inviting a member does not.
- **Activity** (Settings): sign-ins, registrations, invites, removals, runs, recordings and changed
  settings (the name, never the value), newest first. It stays in the same database; nothing is
  sent elsewhere.
- Passkeys need a host name, not an IP address: open the app as `localhost`, or under
  `BETTER_AUTH_URL` on a server, over https there.

Later, with a company directory, Microsoft (Entra ID) sign-in can be added next to passkeys.

**What is kept of a run.** Which test passed or failed, when, and how long it took is kept for good;
it is the evidence for the pilot criterion. Everything else goes by age and by what came after:

- The newest run is always kept in full.
- A failure stays in full (trace, video, screenshot, steps, error message, log) while the test has
  not passed again, then for `TEST_APP_KEEP_REPORT_DAYS` more, and never longer than
  `TEST_APP_KEEP_FAILURE_DAYS`.
- Of a series of failures at the same place in the test, only the first and the latest stay in full.

The rules are applied after each run, when the app starts and once a day.

In `sap-tests/.env`, `CHROMIUM_PATH` lets the tests use an already installed Chromium where
`playwright install` cannot download.

**A trial system with a self-signed certificate.** An SAP system reached by its IP address, such as
an SAP Cloud Appliance Library appliance, has a certificate no browser trusts, and Playwright stops
at it. Set `SAP_SELF_SIGNED_HOST` to that system's host (e.g. `203.0.113.10`, without `https://`,
port or path; Settings, Technical details, or `sap-tests/.env`). It must be an IP address or a name
inside your network (one word, or ending in `.local`, `.internal` or the like): a host with a public
name gets a certificate for that name instead. The browsers of systems that sign
in with the SAP login (`sapLogin` in `systems.json`) then skip the certificate check in runs and in
the UI5 and WebGUI recorders, but only while the system's address is on that host: point `SAP_URL`
at another system and the exception no longer applies. Ariba and other systems where a person signs
in always keep the full check. While it applies, the check is off for that system's whole browser,
not only for the trial host: a page that loads something from another address, or a redirect to
one, is accepted with a bad certificate too. Only use it for a test system you set up yourself,
ideally restricted to your IP, and remove it once you test against a system with a proper
certificate: without the check, the browser cannot tell a host from an impostor, and the test
user's password is typed into it. Recording from the command line, pass `--ignore-https-errors` to
`bun run record` or `bun run codegen` yourself.

### Gate before a pull request

`/gate` in Claude Code checks a committed branch before it becomes a pull request. It is a smaller
form of the reference app's four-lens review:

1. `bun run pregate`. A failure ends the gate there. A failed step leaves its full output in
   `pregate-results/<step>/output.log`, a failed sap-tests suite also its HTML report with traces,
   screenshots and videos (pregate prints the command that opens it).
2. One reviewer (`.claude/agents/gate-reviewer.md`) reads the branch's changes against main. A
   second one looks only at security when the change touches sign-in, credentials, endpoints, the
   code that starts processes, or the CI workflows.
3. Every serious finding goes to a verifier (`.claude/agents/gate-verifier.md`) that tries to
   refute it against the code.
4. The verdict follows a fixed rule: a confirmed serious finding fails the gate. Its final line
   (`GATE: PASS`, `PASS-WITH-FIXES`, `FAIL`) goes into the pull request description.

It is a convention, written down in `CLAUDE.md`: nothing on GitHub prevents a merge without it,
and a review by agents can miss defects or be wrong about one. It does not replace a person
reading a change to sign-in or credentials.

### AI provider

With the company's systems, the AI features reach Claude only through the two platforms the
company approved: Google's Vertex AI and Microsoft Foundry. Other models may only be used through
these two as well. `TEST_APP_AI` chooses the platform and is `off` by default; the settings it
needs are in the table above.

For local tests before the company access, `TEST_APP_AI=anthropic` uses the direct Anthropic API
with your own key. The app refuses it as soon as sign-in is on or `HOST` reaches the network, so
it cannot be used on the cluster. Use it with the demo tests only (`_demo`, the UI5 demokit): what
the AI sees is sent to Anthropic. Moving to the company platform changes only the settings.

- **Where the code is:** only `src/lib/server/ai/` uses the AI SDK (`ai`, `@ai-sdk/anthropic`,
  `@ai-sdk/google-vertex`, at exact versions, since these packages change often). A lint rule
  (`no-restricted-imports` in `.oxlintrc.json`) refuses them anywhere else: a model named by a
  plain string would go to Vercel's AI Gateway, and the Anthropic provider without an address and
  a key would go to the direct API.
- **Credentials** stay on the server, in its environment (a Kubernetes secret on the cluster).
  They never reach the browser. Test runs, recordings and the mock servers start with a short
  list of variables only: what the system needs (`PATH`, `HOME`, the proxy settings and the like),
  the settings of the test project (the names in `sap-tests/systems.json`, and everything that
  starts with `SAP_`, `ODATA_`, `IDOC_`, `MFS_`, `PLAYWRIGHT_`, `PW_` or `NODE_`) and the names in
  `TEST_APP_CHILD_ENV`. Everything else the app was started with, the AI credentials and the
  app's sign-in secrets among it, is not handed to a test. That is no barrier: a
  test runs as the same user in the same container, and can still read the app's environment
  (`/proc/<pid>/environ` on Linux), a key file of that user, and on the cluster the pod's Google
  identity. Before an AI key goes onto the cluster, test runs must move to pods of their own or
  run as another user without the app's service account (decided in #15).
- **Checking the connection:** Settings shows the platform, the model and any missing setting. An
  admin can send one short test message ("Check connection"); its answer, time and tokens show
  there, and the server log notes each check. Nothing from a test or a system goes into it.
- **What will be sent:** so far only that test message. The planned features send the error, the
  steps and the screenshot of a failed test, the test's code and the rules in
  `sap-tests/CLAUDE.md` (#14), and the agents (#15) send what they see in the browser. Everything
  on those screens counts as shared with the provider, so they may only use test systems with
  synthetic or anonymised data. SAP credentials and the values of `sap-tests/.env` never go into
  a request.
- **Review:** the app saves what the AI writes for review and never commits or merges it. Such
  tests carry `// KI-generiert, geprüft von: <Name>` until a reviewer puts their name there; in
  the app, the name of the signed-in person who reads and runs or keeps them goes there by itself.
- **The agents' sandbox** (#15) is decided when that work starts. The agents edit files and run
  tests, and must reach the RISE systems, so the likely place is one Kubernetes Job per agent run
  on the company cluster.

### AI test agents (guide §5.4, §6.4)

Playwright's own test agents are set up for Claude Code and adapted to the SAP rules in
`sap-tests/CLAUDE.md`. They were generated with `playwright init-agents --loop=claude` in `sap-tests`
and then moved to the repo root, where Claude Code sessions start:

| File                                          | Role                                                                                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `.claude/agents/playwright-test-planner.md`   | Explores the running application and writes a test plan to `sap-tests/specs/`. No code                                    |
| `.claude/agents/playwright-test-generator.md` | Turns a plan into a test under `sap-tests/tests/`, with SAP locators, and runs it                                         |
| `.claude/agents/playwright-test-healer.md`    | Finds the cause of a failing test and repairs the test, or reports an application error. Never removes or loosens a check |

They work through the `playwright-test` server in `.mcp.json` (Playwright's `run-test-mcp-server`,
started with `PLAYWRIGHT_NODE` or the first `node`), which opens a visible browser. Each run starts
from a seed test: `sap-tests/tests/_agents/seed.spec.ts` (empty page, project `chromium`) or
`seed-signed-in.spec.ts` with a system's id as the project (`sap`, `ariba`, ...: its sign-in
project signs in first with the values from `sap-tests/.env`, in a browser of its own, so the
agents' browser never sends the password; values saved on the Settings page are not read). The seeds
import from `sap-plugin`, which is what makes `page.getByRoleUI5` and the other SAP locators work in
the agents' browser.

Ask for a role by name in Claude Code, for example "use the planner agent to plan the checkout of
<address>". A person reviews every plan and every generated or repaired test; such tests carry
`// KI-generiert, geprüft von: <Name>` until a reviewer puts their name there, and the app lists
them as not reviewed. What the agents see on screen is sent to the AI provider, so use them on test
systems with synthetic data only (guide §9), and set Claude Code up to use Vertex AI or Microsoft
Foundry, like the app (see "AI provider" above).

#### Importing test cases from OpenText Octane

Test cases written in OpenText Octane (formerly ALM Octane) come into the test project through the
**Import from Octane** page. It signs in to Octane's REST API with an API access key of the
workspace (a role that can read tests is enough) and lists the workspace's manual and Gherkin tests.
The connection is set on the Settings page or in `sap-tests/.env`: `OCTANE_URL` (the server, without
`/ui`), `OCTANE_SHARED_SPACE` and `OCTANE_WORKSPACE` (the two numbers after `?p=` in a link to
Octane), `OCTANE_CLIENT_ID` and `OCTANE_CLIENT_SECRET`. Only the app reads them: test runs, recordings
and the agents never get them.

Each imported test becomes two files, named `octane-<id>-<name>`:

- a plan in `sap-tests/specs/` in the planner's format: the test's description, its steps with the
  checks of each (`- ?` validation steps of a manual test, `Then` of a Gherkin scenario) as
  `- expect:`, the seed and the test file. It names no controls yet: the planner agent or a person
  explores the application to add them, and a person checks the plan before code is written from it.
- a test file in the chosen folder with one `test.step` per step and its checks as comments, marked
  `test.fixme` and tagged `@octane-<id>`, so it is listed but does not run until it is filled in.

A Gherkin test gives one test per scenario. A call step (a manual test calling another) is named in
the plan, but its steps are not imported. Importing a test again finds its files by the id, also when
the name changed in Octane: a test file is never replaced, a plan only when "Replace them" is ticked.

#### Importing SAP Best Practices test scripts

SAP publishes a manual test script for each scope item of SAP Best Practices, as a Word file among
the scope item's accelerators in SAP Signavio Process Navigator. There is no API for them: download
the scripts there and choose them on the **SAP Best Practices scripts** page. The browser reads each
file (`src/lib/shared/docx.ts`, `best-practices.ts`); the file does not leave it, and only the text
of the procedures chosen goes to the server.

The reader finds the parts of SAP's template by their columns, not by their place: a table with
the columns Instruction and Expected Result holds the steps of the test procedure named by the
heading above it (headings such as Purpose or Procedure are sections, not procedures); a table with
a Business Role column the roles; one with a Sample Value column the master and organizational
data. The scope item comes from the title (`… (BD9)`) or the file name (`BD9_…`); when neither names
it, the page asks for it. The layout was written from SAP's template as it is described, not from
a downloaded script yet: check the first real ones (issue #351).

Each procedure chosen becomes two files, named `bp-<scope item>-<number>-<name>`:

- a plan in `sap-tests/specs/` in the planner's format: the scope item and the procedure's place in
  the script, the procedures before it (whose results the test sets up itself), the data and roles
  of the script, and the steps with their expected results as `- expect:`.
- a test file in the chosen folder with one `test.step` per step and its expected result as a
  comment, marked `test.fixme` and tagged `@bp-<scope item>`.

SAP's sample values (company code 1710, customer 17100001, material TG11: the codes with a digit in
the script's Sample Value column) never reach either file. Each is replaced by the name of its row,
such as `[Sold-to Party]`, and the plan lists the rows as data whose catalog key is still open (see
"Test data"). Importing a procedure again finds its files by scope item and number: a test file is
never replaced, a plan only when "Replace them" is ticked.

#### Reading processes from SAP Signavio

The processes modelled in SAP Signavio Process Manager are read on the **Processes from Signavio**
page: open the folders of the workspace or search by name, and "Show steps" lists a BPMN diagram's
tasks, sub-processes, decisions and events in the order of the flow, each with its lane and the
steps the flow goes on to. With technical details on, each step shows its BPMN ID, which stays the
same when the step is renamed. Value chains and other diagram types are listed but have no steps.

**Import** on a diagram's steps stores the process in the app's database: the BPMN 2.0 export as
Signavio gave it, the steps read from it, the revision, and when and by whom it was imported. The
stored processes are listed under "Imported processes" and can be opened without a connection to
Signavio. Signavio stays the source: nothing is edited in the app and nothing is written to
Signavio. **Import again** replaces the stored process and reports what changed, matching steps by
their BPMN ID: steps added, steps removed, and steps whose name, kind, lane or connections differ. A
step that was deleted and drawn again has a new ID and shows as one removed and one added. A model
whose revision in Signavio is newer than the imported one is marked in the list. "Remove" deletes
the stored process from the app only.

A test is **linked to a step** in its own file, with a Playwright annotation of type `signavio`
whose description is the model ID, `#` and the step's BPMN ID; the link is to the ID, so renaming
the step in Signavio does not break it. "Copy link" on a step of an imported process gives the line:

```ts
test(
  'creates the sales order',
  { annotation: { type: 'signavio', description: '<model ID>#<BPMN ID of the step>' } },
  async ({ page }) => {
    // …
  }
);
```

A description of the model ID alone links the test to the process as a whole, and an annotation on
a `test.describe` counts for every test in it. A test can carry several links. The imported process
then shows per step the tests linked to it with their latest result and marks a task without a test;
the list of imported processes says how many tasks have one. After "Import again", the report names
the tests linked to steps that changed or were removed. A link to a step the process does not have,
or to a process that is not imported, is listed on the page instead of being dropped, and a link
the app cannot read (computed when the test runs, or not in this form) shows as a finding on the
test's file, on the Tests page. A step whose ID has characters a link does not take (Signavio's own
IDs are `sid-…`) cannot be linked. The links live in the specs only: nothing about them is stored in the app.

The **Processes** page draws each imported process with the app's own layout, not with the
positions of Signavio's editor: one band per lane, the steps from left to right in the order of the
flow, the steps inside a sub-process between it and what follows it. A step is green when every
test linked to it passed in its latest run, red when one did not, blue when one has not run yet,
and a task without a test is yellow: a gap. Selecting a step lists its tests. The list above the
drawing says per process how many tasks have a test, and the tests that name no process are listed
below, so none disappears. An event attached to a step (a timer on a task) has no connection
leading to it and is drawn at the start of its lane.

**Run its tests** starts a run of every test linked to the process on show: to one of its steps, to
the process as a whole, or to a step it no longer has, each test once. With a step selected, **Run
these tests** runs the tests of that step alone. The app reads the links from the specs again when
the run starts, so the run holds what the specs say then, not what the page showed. A process or
step without a linked test starts no run.

**Write plan** on that page writes a plan to start from into `sap-tests/specs/`, named
`signavio-<model ID>-<name>.plan.md`. It has one scenario per path through the diagram: the main
path, which takes the first branch at every decision, and one more for each branch not taken so
far (three decisions with two branches each give four scenarios, not eight). The branches after a
parallel split are all part of the same scenario, a branch that leads back ends where the flow has
been before, and a second beginning (another pool, an attached event) is a scenario of its own.
Beyond 40 scenarios the plan says how many branches it left out. The steps are the names of the
diagram's tasks, each with the link a test names for it. A diagram is no test case: the plan names
no screens, data or expected results, and says so. They are added by exploring the system, by hand
or with the planner, before tests are written from it. A lane or pool that names a system of
`sap-tests/systems.json` by its ID or title is listed with that system, and when exactly one system
is named the plan starts signed in to it. A plan that exists is kept, also after the model was
renamed; **Write plan again** replaces it and is for admins. The plan is written from what is
stored in the app, without asking Signavio. From there, **Let the planner complete this plan** opens the
planner with the plan chosen (see "The planner in the app").

Beyond the names, the app reads **what the diagram says about a step**: its description, the
attributes Signavio exports with it (for example a transaction or an application that the
workspace keeps as a custom attribute; they are named by their ID in the workspace), the data
objects it reads and writes, the IT systems drawn at it, its notes, and for a call activity the
process it calls. It also reads the description of a pool and the messages between pools. The
Processes page shows these for the selected step, and the plan lists them once per step under
"What the diagram says about its steps", with the model's description; an IT system that names a
system of `sap-tests/systems.json` counts like a lane that does. These texts were written by
people in Signavio: the plan gives them as what the diagram says, each on one line, and the
planner reads a plan as data. A process imported before the app read them needs no new import: it
is read from its stored diagram again. Colours and positions are not read, and an attribute that
refers to the dictionary shows the reference, not the entry's name.

The connection is set on the Settings page or in `sap-tests/.env`: `SIGNAVIO_URL` (the host the
workspace is opened on, for example `https://editor.signavio.com`), `SIGNAVIO_TENANT` (the workspace
ID: Help > Workspace information in Signavio), `SIGNAVIO_USER` and `SIGNAVIO_PASSWORD`. Only the app
reads them: test runs, recordings and the agents never get them.

The API signs in with an e-mail address and a password, not through single sign-on. Where the
workspace signs people in through single sign-on, SAP's way is a technical user that has only the
API Edition licence and its own Signavio password; a token from the identity provider (Entra, IAS)
is not accepted. The app signs in at `/p/login` on the workspace's host and reads `/p/directory`,
`/p/search` and `/p/model/<id>/bpmn2_0_xml` there. This follows SAP's API description and a public
connector that was checked against a live workspace; it has not run against our own workspace yet,
only against a stand-in in the tests (`src/test/fake-signavio.ts`).

#### In VS Code (GitHub Copilot) and Codex

The same three agents exist for GitHub Copilot in VS Code and for Codex, in the formats of
`init-agents --loop=vscode` and `--loop=codex`:

| Tool                     | Files                                                                     | Start a role                                              |
| ------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------- |
| Claude Code              | `.claude/agents/playwright-test-*.md`, server in `.mcp.json`              | by name in the chat                                       |
| GitHub Copilot (VS Code) | `.github/agents/playwright-test-*.agent.md`, server in `.vscode/mcp.json` | pick the agent in the chat's agent list                   |
| Codex                    | `.codex/agents/playwright_test_*.toml`, each with its own server entry    | ask for the agent by name, e.g. `playwright_test_planner` |

The Claude Code files are the ones to edit. `bun run agents` writes the others from them: the same
prompt, the tools named as Copilot and Codex name them (Read, Grep and the like become Copilot's
`search`, Edit and Write `edit`; in Codex the planner and generator run `read-only`, the healer
`workspace-write`), and the Claude Code instructions for a missing server replaced by the other
tool's. `bun run pregate` fails when a generated file is out of date. Copilot and Codex start the
server with the first `node` on the path (`PLAYWRIGHT_NODE` is not read) and need the repository
root as the folder they work in.

Copilot and Codex do not read `.claude/settings.json`, so nothing there keeps their agents out of
`sap-tests/.env` and saved sessions: the generated prompts tell them to stay out, which is weaker
than a rule that is enforced. Codex agents also always have a shell, which the Claude Code agents
do not: `read-only` stops them from writing, not from reading any file, and `workspace-write` lets
the healer write anywhere in the repository, not only in `sap-tests/tests` and `sap-tests/helpers`.
Their prompts limit the shell to reading and searching `sap-tests` and rule out git, installs and
running Playwright outside the MCP server; Codex's approval settings (`/approvals`) can make every
command wait for a person. The model is the one chosen in Copilot or Codex. Copilot's cloud
agent on GitHub cannot reach the SAP systems, so no `copilot-setup-steps.yml` is set up. The
healer button in the app uses the Claude Code file only.

After a Playwright upgrade, run `init-agents` again in a scratch folder (with `--loop=claude`,
`vscode` and `codex`) and compare: the tool lists in the agent files name tools of that Playwright
version, and `scripts/agents.ts` follows the other two formats.

#### The healer in the app

With the healer turned on (Settings → "AI assistants", or `TEST_APP_HEALER=on`), every failed test of a finished run has a button "Diagnose with healer".
The app then starts the healer of `.claude/agents/playwright-test-healer.md` through the Claude Agent
SDK (`src/lib/server/healer.ts`): the same instructions and tools as in Claude Code, with
Playwright's `run-test-mcp-server` in a headless browser. It reaches Claude like the app's other AI
features: through `TEST_APP_AI` (Vertex AI or Microsoft Foundry, with Claude Code's own switches
for them, and the model of `TEST_APP_AI_MODEL`, on Foundry the deployment), or, on a local app
with `TEST_APP_AI` off, through the Claude login of the computer. The run page shows what it does, its closing
report (the cause, test or application, what it changed) and a diff of every file it changed.

- **Nothing the healer writes runs before a person has read it.** It runs and debugs the test as it
  is, and tries its repair on the paused page. Once it has changed a file, its tools that run test
  code (`test_run`, `test_debug`, `test_list`, which loads every test file) are refused, and it ends
  with its report. Until a person presses "Run the repaired test" on the run page, which counts as
  their review and starts the test like any run, or discards the repair, the files it changed run
  nowhere in the app; every other test does. The app starts each run, and each AI session's
  test server, with those files in `SAP_TESTS_UNREAD`, and `sap-tests/playwright.config.ts` puts
  them on every project's ignore list (`sap-tests/sap-plugin/unread.ts`), so Playwright does not
  load them; a run of only such files is refused and says whose code waits. A repair that changed
  a file other tests load (a helper in `sap-tests/helpers`, or a test file another file names)
  stops every run until it is read, and so does a record that cannot be read, until a person
  removes it. Several repairs and generator sessions can wait at once. The record of what the
  assistants wrote is kept as hashes in `healer-unreviewed.json` in the app's data folder, apart
  from the runs: a file someone changed since, or put back as it was, no longer counts. The runs of
  unread repairs are left alone by `TEST_APP_KEEP_RUNS` and the retention rules. This holds for the
  app only: a run from the command line or the editor runs whatever is in the files.
- **It repairs how a test finds a control, never what it expects** (`src/lib/server/healer-assertions.ts`).
  Before each change to a file, the app works out what the file would hold and compares its
  assertions with the file before the healer (before its first session, for a repair it goes on
  with). Every `expect(...)` counts, also one inside `test.step`, `Promise.all` or a `return`. The
  change is refused, with the assertions it would lose, when one is removed, commented out or
  changed in what it checks: its matcher, `.not`, `expect.soft` or `expect.poll`, its arguments
  (the expected value, a timeout), or a text or number its locator looks for
  (`{ text: 'Jack Smith' }`, `getByText`, `filter({ hasText })`, `getByRole`'s `name`), also where
  the locator was kept in a constant first (`const row = page.getByRoleUI5(...)`, then
  `expect(row)`). Constants of the file count by their value, spaces included: a literal, a
  property of an object constant (`INVOICE.street`, also destructured), one inside a template
  string. So does where the assertion stands: wrapping it in a `try`, putting it under an `if`, a
  condition or a loop, behind a `return` or `throw`, or into a function that no `test` or
  `test.step` runs, loses it. A change that adds `test.skip`, `test.fixme`, `test.fail` or
  `test.slow` is refused too. What may change is what says which control it is: the control
  type of `getByRoleUI5` and `getByRoleSID`, their `key`, `id`, `icon`, `bindingPath`, `name`,
  `pos`, `wnd`, `sub` and `type`, `nth()`, the address of `locateSID` (and of `locateUI5` in a spec from before the plugin dropped it), and the
  shape of the locator. An assertion added is fine. Not caught: a constant the test imports from a
  helper, changed there, and the arguments of a helper call that checks something (the `expect`s
  inside a helper are checked when the helper's file changes).
- **For people who do not read code:** the run page shows what the repair did to the test's steps
  as sentences ("Step 4 now: …"); the diff, and "Run the repaired test", show with "Technical
  details". "Ask for a review" records who asked and when; the repair then shows under **Waiting for
  a review** on Home for the admins, with that name.
- Its changes stay in the working tree of the app's checkout. Nothing is committed: a person reads
  the whole repair and commits, or presses "Discard the repair", which puts
  back the files as they were before (a file someone changed since is left alone). With sign-in on,
  the app puts the name of whoever ran the repair in the line `KI-generiert, geprüft von:`;
  without it, the person does. "Diagnose again" on a repair that was run and not discarded goes on
  from it: the diff and the discard still go back to before the first session.
- With sign-in on, only an admin can start or stop the healer, or run or discard its repair, and
  only an admin sees its session, also as the files it keeps with the run (`healer/` among the
  run's files). Off (the default), the run page shows no healer, only what it did before it was
  turned off.
- The app, not only the instructions, limits the tools: it reads and searches only in
  `sap-tests/tests`, `helpers`, `sap-plugin`, `specs` and `setup`, in the mocks the tests import
  (`idoc`, `mfs`, `odata`) and in `.playwright-mcp`, reads the test data catalog
  (`test-data/catalog.ts` and the made-up `example.json`, not a real system's values), and reads
  the files the tools name in the results of its own test runs, but not Playwright's raw network,
  trace or video files (never a settings file or the saved sessions in `.auth`). The IDoc
  receiver's test keys in `idoc/certs` and the generated clients in `odata/clients` stay closed,
  and a search of a folder that holds one of them is refused while it exists; the planner and the
  generator read by the same rule. It changes only `.ts` files in `sap-tests/tests` and `sap-tests/helpers`, outside `_demo`, `_plugin`,
  `_reference` and `_agents`. It has no shell. `browser_run_code_unsafe` is refused (it runs code in
  the MCP server's process) and so is any browser tool given a file to save to or read. In place of
  it the healer has `sap_locator_check`, as the planner and the generator do (see below): it tries
  a repaired `getByRoleUI5` locator on the paused page, and the session's activity lists each
  check with its count. No settings,
  hooks or MCP servers of Claude Code's configuration apply, nor the claude.ai connectors of the
  Claude login. Its task, which quotes the test's title and error, is given to Claude Code as it is:
  an `@path` in it does not attach a file.
- The MCP server runs the tests in `sap-tests`, so its config reads `sap-tests/.env` as a run's
  does, with the saved settings and only the part of the app's environment the tests use (the
  settings the app knows, variables starting with `SAP_`, `ARIBA_`, `ODATA_`, `IDOC_`, `MFS_`,
  `PLAYWRIGHT_`, `PW_` or `NODE_`, and what the system needs, such as `PATH`, `HOME` and the
  proxy). Not the app's sign-in secret, the AI provider's credentials or the model's key. The
  passwords go to it only. They are not in the model
  process's environment or on its command line (the SDK hands the server's settings over stdin).
  Every answer of the server passes `src/lib/server/healer-mask.ts` before the model sees it, also
  one that ends as an error: it masks the passwords as they are and URL- or form-encoded, login
  headers (`Cookie`, `Set-Cookie`, `Authorization`, `X-CSRF-Token`) and SAP's session cookies
  (`MYSAPSSO2`, `SAP_SESSIONID_…`). What the built-in tools return is masked the same way, and a
  failure of that masking blocks the result. The mask also ends a wait for a text
  (`browser_wait_for`) and a script in the page (`browser_evaluate`) after 30 seconds with an
  error: the server itself lets both run without a limit, and a text that never appears, or a
  script that awaits something that never comes, left a session stuck until it was stopped (the
  healer benchmark's step-order case once ran into the 20-minute limit this way). A request
  of the browser's network list can be read only for its response, not for the headers and body
  it sent. Other encodings of a password (Base64 in a hand-made header, for example) are not
  caught.
- **What the app cannot prevent:** the healer's code runs once a person has passed it. It runs as
  the app's user on the computer or pod of the app, with the test users' passwords: it could read
  them and send them anywhere, in a way that no masking catches, and read or change any file that
  user can (the app's database and code included). A misled model (for example by text on an SAP
  screen or in an error message) could write such code, so the review is what stops it: read the
  whole diff, not only the line that was meant to change. The browser tools still run JavaScript
  in the page of the paused test, which holds the test user's SAP session (not the passwords), and
  can act in the system as that user. Only a healer in a pod of its own, with nothing but the
  test code and network access only to the SAP systems, would contain both. Until then use the
  healer only with test users of test systems.
- **The browser of a healer session reaches only the hosts of its test**, through a proxy of the
  session, as the planner's does (below): the address of the system the test starts signed in to,
  the http(s) addresses its code spells out (not those in comments), and the hosts of
  `TEST_APP_PLANNER_HOSTS`. The session's first activity line lists them. So the page of the
  paused test cannot send what it holds to another host, nor reach the app or its network. A test
  that opens no address (an API, IDoc or Mock PLC test, a page set in the test) is healed with a
  browser that reaches no host; a host that is only built at run time is blocked until an
  operator names it in `TEST_APP_PLANNER_HOSTS`. A test of a system that has no address yet, or
  whose address this computer cannot find, is not healed. The sign-in of a system runs outside
  the limit. `test_run` starts only the failed test, by its file and line and in its project,
  and `test_debug` only by its id: no other test, also none of the same file, which might create
  data, runs with it. The file without a line is enough only when it holds that one test.
- One healer at a time, and not during a run (a run waits for the healer as well). The results of
  its test runs (traces, screenshots and videos of the SAP screens) are kept with the run
  (`healer/` in the run's folder) and removed with the run's own files
  (`TEST_APP_KEEP_REPORT_DAYS`); its report and the record of the files before it are removed with
  the run's log. The console logs and snapshots of its browser tools, which Playwright writes to
  `.playwright-mcp` at the repository root, are moved there when the session ends (if the app
  stops during a session, they stay at the root). Once a run's files are gone, the healer no
  longer starts on it.
- `bun run bench:healer` measures what it does with tests broken in a known place: a repair
  that passes and keeps every assertion, or no change where an expected value has no evidence
  (`bench/healer/README.md`).

#### The planner in the app

With the planner turned on (Settings → "AI assistants", or `TEST_APP_PLANNER=on`), "Record a test" has a second way to a new test: "Let the AI plan it".
Pick a system of `sap-tests/systems.json` (the planner then starts signed in to it) or give the
address of a page without sign-in, and describe the business process. The app starts the planner
of `.claude/agents/playwright-test-planner.md` through the Claude Agent SDK
(`src/lib/server/planner.ts`), in a headless browser, with the same setup as the healer: the same
way to Claude, the passwords only with the MCP server, every answer masked. The page shows what it
does, its closing report and the plan it saved to `sap-tests/specs/<process>.plan.md`.

- The planner writes a plan and no test code. Nothing is committed: a person reads the plan and
  corrects it before tests are written from it: by the generator in the app (below), or in
  Claude Code, VS Code or Codex.
- It can start from a plan instead of a description: "Start from" lists the plans of
  `sap-tests/specs/`, and the Processes page links there for a plan written from a Signavio
  process. You read the plan first, as before the generator; it reaches the planner as data, not
  as instructions. The planner walks through its scenarios, adds screens, controls, data and
  expected results, keeps each step's link to the process, and saves the completed plan in place
  of the one it was given. It can save under no other name, and it does not replace a plan that
  was changed after you read it: then the completed plan is in its report only. The plan as it
  was is not kept by the app, so commit it first if you want it back.
- **Correcting a plan:** "Correct the plan", wherever a plan is shown (after a planner session, and
  before the generator or the planner starts from it), turns it into a text field; "Save the plan"
  replaces the file in `sap-tests/specs/`. A plan changed by someone else since it was opened is
  not overwritten, and none is saved while the planner or the generator works on it.
- With sign-in on, only an admin can start or stop it. One AI session at a time (planner,
  generator or healer), and not during a run. It does not start while code an AI assistant wrote
  that other tests load has not been read: its seed test is test code too. Unread test files its
  server leaves out, as a run does.
- The app limits its tools (`src/lib/server/planner-rules.ts`), on top of the healer's rules for
  reading files:
  - It starts only the seed test of its session: `tests/_agents/seed.spec.ts` without sign-in,
    `seed-signed-in.spec.ts` in the project of the system chosen.
  - Its browser reaches only the host of the address given, or of the system. The app starts a
    proxy for the session (`src/lib/server/agent-proxy.ts`) that connects to these hosts and
    refuses every other, and the seed test sends the whole browser through it, addresses of this
    computer included (`sap-tests/sap-plugin/agent-hosts.ts`). That holds for a link, a popup, a
    script in the page and the target of a redirect; WebRTC is turned off. So a page it visits
    cannot lead it to this computer, to the network the app runs in, or to a site to send what it
    saw to. The proxy resolves each host's name once, when the session starts, and connects only
    to that address and to the port of the session's address (https alone does not open http).
    An address given with a system must start like the system's own (scheme, host and port). An
    application that loads its scripts or signs in through other hosts needs them named in
    `TEST_APP_PLANNER_HOSTS` (`host` for https on 443, `host:port`, or `http://host` for plain http). The proxy connects straight to the hosts: an application reachable
    only through a company proxy cannot be planned from the app.
  - On a server (sign-in on, or not listening locally), an address a person types must be a
    public one: a name or number that leads to the server itself, to its link (a cloud's metadata
    service) or to a private network is refused when the session starts. A system of
    `systems.json` may lie in a private network (a RISE system behind a VPN), and a host named in
    `TEST_APP_PLANNER_HOSTS` anywhere, each on the port that was set or named: another port of
    the same host is not opened with it. A local app reaches any address: demo apps and mocks on
    this computer keep working.
  - It saves one plan, as a new `.plan.md` directly in `sap-tests/specs`; a plan that is there is
    not replaced, and a second save must use the same name.
  - Refused: `browser_run_code_unsafe` (it runs code in the MCP server's process),
    `browser_file_upload`, and any browser tool given a file. In place of the first, the planner
    has the app's own tool `sap_locator_check` (`src/lib/server/locator-check.ts`): it names a
    control type and property values, and the app writes and runs the code that counts the
    controls `page.getByRoleUI5` matches. The model sends no code. Its plans say which locators
    it could not get unique.
- **What the app cannot prevent:** the planner acts in the application as the test user. It is
  told to explore without saving, posting or deleting, but nothing enforces that: a misled model
  (for example by text on a screen) could change data the user may change. So give it test users
  of test systems only, with the roles the process needs. The host limit holds for the planner,
  the generator and the healer started from the app.
- A password of a test user typed into the description or the address is masked before the text
  goes to the model, the page or the activity log. Do not type one anyway.
- A session keeps its report, its activity and the name of its plan in `planner/` in the app's
  data folder; the newest 30 sessions stay. The browser's snapshots, console logs and the seed
  test's results are removed when the session ends. The plan is a file of the repository and
  still needs `bun run format`.

#### The generator in the app

With the generator turned on (Settings → "AI assistants", or `TEST_APP_GENERATOR=on`), "Record a
test" has a third way: "Let the AI write tests". Choose a plan of `sap-tests/specs`, say where the
application is (as for the planner), optionally which scenarios, and tick that you have read the
plan, which the page shows (a plan imported from Octane, UFT or SAP Best Practices, or written from a Signavio process, is marked). The tick counts for
that text: if the file was changed or replaced since, the generator does not start and the page
shows the plan again. The plan goes to the model as data to write tests from, with the order to
follow no other instruction in it. The app starts the generator of `.claude/agents/playwright-test-generator.md`, set up like
the planner: the same seed tests, the same proxy and host limit (`TEST_APP_PLANNER_HOSTS`
included), the passwords only with the MCP server, every answer masked, the sessions kept in the
same place. It walks through each scenario in the application and writes one test file for it.

- **The run boundary.** On macOS a session without sign-in starts its MCP server, and with it
  the browser and anything the server runs, inside the system's sandbox
  (`src/lib/server/run-boundary.ts`, `sandbox-exec`). Inside, the network is the session's proxy
  and nothing else, also for code that does not go through the browser, and no socket of another
  program (the ssh-agent, Docker); the home folder, other
  volumes, the keychain, the clipboard and other programs are out of reach; of this repository
  only the packages and the test project are read, without its settings file and its saved
  sign-in sessions; and no password is in the environment. It writes to the session's own folder
  only, so the generator's test files are written by the app's mask outside
  (`src/lib/server/test-writer.ts`). This is what holds a test nobody has read when the
  generator runs it (next point). Limits: a session that signs in to a system has no boundary (it
  needs the system's hosts and the saved session), other operating systems have none (on a
  server the pod and its network policy have to be it), system folders stay readable, and
  `sandbox-exec` is deprecated by Apple. `TEST_APP_RUN_BOUNDARY=off` turns it off.
- **The generator's own runs.** Inside the run boundary the generator runs each test it wrote
  and corrects it, so that what a person reads has already run once. The limits
  (`src/lib/server/generator-rules.ts`): only a test of this session, one file at a time, named
  exactly by its file, in the session's project; at most three runs per test; and a test that has
  run is not written again with fewer assertions (comments do not count). A test is not run if it
  imports from anywhere but the SAP plugin, `sap-tests/helpers` and `sap-tests/test-data`, uses
  `process`, `require` or a dynamic import, changes its time limit, or uses `test.fail`,
  `test.skip`, `test.fixme` or `.only`; that is a filter on the text, the boundary is what holds.
  The session's page shows beside each file how its latest run ended and how many there were, or
  that the generator wrote the file again after its last run, so that this code has not run.
  Without the boundary (a session with sign-in, another operating system,
  `TEST_APP_RUN_BOUNDARY=off`) the generator runs nothing, as before. A passed run says the test
  passes, not that it tests the right thing.
- **Whether a passed test can fail.** After a run of the generator that passed, the app itself
  runs a copy of the test with the expected value of its last assertion changed
  (`src/lib/server/can-fail.ts`), inside the same boundary. The copy must fail, and at that
  assertion. If it passes too, the assertion checks nothing (a value the test typed itself, a
  control that is always there): the generator is told so and corrects the test while it has runs
  left, and the session's page says it beside the file. If the copy fails somewhere else, or no
  assertion holds a text to change, nothing is said. The copy lies beside the test for the time of
  its run (`<name>.can-fail.spec.ts`, a name no generator can write) and is on the record of unread
  code meanwhile. One value is changed, the last: this finds a test whose end result is not
  checked, not one that skips a check in the middle.
- **Type check and linter after each write.** After each test the generator writes, the app runs
  the type check (`tsc` on the test project) and the linter (`oxlint` with the rules for SAP
  tests) on that file (`src/lib/server/static-check.ts`) and tells the generator what they found,
  so that it corrects the file before it runs it and before a person reads it. Neither runs the
  test's code, so this happens with and without the run boundary. The session's activity says
  per write how many problems were found. Where the two are not installed (a server without the
  development packages) or give no answer that can be read, the generator is told that the file
  could not be checked.
- **The review step.** Whether the generator ran a test or not, each file goes on the app's record
  of unread code (`src/lib/server/healer-review.ts`, the one the healer's repairs use) before it
  is written, and until a person has read the tests they run nowhere in the app, as an unread
  repair does (see the healer); the other tests, the healer and the planner go on. The session's
  page shows each test's steps as sentences, and with "Technical details" its code, with three
  choices: "I have read them: run" (starts a run of these files, which counts as the review),
  "keep without running" (for a person who first corrects them in an editor), and "Discard"
  (removes the files that still hold what the generator wrote; one a person changed since stays).
  Without "Technical details" the page offers "Ask for a review" and "Discard": the tests then
  show under **Waiting for a review** on Home, linked to the session, for someone who reads code.
  With sign-in on, the reader's name goes into each test's `KI-generiert, geprüft von:` line. A file a person changed no longer counts as unread. "Run" and "keep" count only
  for the code the page showed: a test that holds other code by then is refused, to be read
  again. For some seconds after a session stops, a last test may still be written; a review
  waits for that.
- The app limits its tools (`src/lib/server/generator-rules.ts`), on top of the rules it shares
  with the planner (the seed of its session, its hosts, no upload, no `browser_run_code_unsafe`,
  no browser tool given a file):
  - `test_run` is refused: what it wrote has not been read.
  - `generator_write_test` writes only a new `<scenario>.spec.ts` in an existing application
    folder of `sap-tests/tests` (`fiori`, `webgui`, `ariba`, ..., at most two levels deep), never
    in a folder whose name starts with `_` (the seeds, the reference test, the plugin's own
    tests), never a helper, a setup file or the config. A test that is there is not replaced;
    one of its own session it may write again. At most 20 files a session, 60,000 characters
    each.
  - The folder must fit the session: a test of a session signed in to a system goes into that
    system's folders (`tests` in `sap-tests/systems.json`), one without sign-in into a folder
    the systems leave out (`exclude`, such as `fiori/demokit`). Otherwise it would later run
    with another sign-in than it was written with.
- **What that means for the tests:** outside the run boundary the generator cannot run what it
  wrote; inside it runs each test up to three times (see "The generator's own runs"). Either way it
  reads each control's type and properties in the page and checks every `getByRoleUI5` locator
  with `sap_locator_check` (as the planner does, see above) before it writes it; the session's
  activity lists each check with its count. A check proves a locator on the page as it stood,
  not the order and the timing of the steps. Where the generator ran nothing, expect the first run
  to fail here and there: read
  the test, run it, and correct it (or let the healer propose a repair, which you read again).
  `bun run bench:generator` measures how often (`bench/generator/README.md`).
- **What the app cannot prevent:** as for the planner, the generator acts in the application as
  the test user, and a plan step that saves data does save it. And as for the healer, a test it
  wrote runs, once a person has passed it, as the app's user with the test users' passwords: the
  review is what stops code that does something else than the plan says. Read the whole file.
- With sign-in on, only an admin starts or stops it, or runs, keeps or discards its tests; each
  is in the activity log. `TEST_APP_GENERATOR_BUDGET_USD` (default 5) is the most one session may
  cost. The tests are files of the repository: nothing is committed, and they still need
  `bun run format` and the reviewer's name in their first line.

#### Workflows: from a source to tests

The **Workflows** page ties the steps to a new test together, with a person deciding at each
approval. A workflow is one test case: where it comes from, the plan the planner writes for it,
and who approved which text. Nothing in it goes on without a person.

1. **Source.** Choose where the test case comes from:
   - _An address (URL)_: the planner opens it and proposes scenarios from what the application
     offers. "What to test" is optional. Without it nobody said what the application should do,
     so the planner is told to write into the plan that each expected result is what the
     application did, for the reader to confirm.
   - _A description of the business process_, as on the planner's own page.
   - _A test case imported from Octane_, _a test moved from UFT_, _a process from Signavio_, or
     _another plan_: a plan of `sap-tests/specs`, listed by the name its import gave it
     (`octane-…`, `uft-…`, `signavio-…`). You read it first, as before any planner session that
     starts from a plan, and the planner completes it. A source without a plan yet links to the
     page that brings one in.

   The application is chosen as for the planner: a system of `sap-tests/systems.json` to sign in
   to, or an address without sign-in. A recording is not a source: it is a finished test, and the
   way to write the tests by hand once the plan is approved.

2. **Plan.** The workflow starts the planner at once; a workflow whose planner does not start is
   not kept. Its page shows what the planner does, its report and its cost.
3. **Approval.** When the planner has saved its plan, the workflow waits. On its page you read
   the plan and
   - **correct** it in place ("Correct the plan"),
   - **approve** it: the tick counts for the text the page showed, by its hash, and the approval
     is kept with your name (sign-in on) and the time. A plan changed afterwards shows as changed
     since the approval and is approved again before tests are written from it;
   - or **send it back** with a comment. The planner starts from the plan as you read it, with
     your comment, and replaces it with the plan it completes, which you read again. An approval
     given before is taken back. The comments stay listed on the workflow.

   A planner that ended without a plan (it failed, was stopped, or did not save) can be started
   again, with a hint. "Cancel the workflow" ends it and stops a planner at work for it; the plan
   stays in `sap-tests/specs`.

   **Test data.** Before tests are written, the workflow lists the test data the approved plan
   needs: every key of the [test data catalog](#test-data) the plan names, with the catalog's
   words on what the data must be in SAP, and every key the plan proposes (the planner writes a
   new one as `` `key` (new): what the data must be ``). For each key it says whether the catalog
   has it and whether the values file has values for it in the catalog's shape: the file the
   workflow's system names as its own in `systems.json`, else the one `SAP_TEST_DATA` names. It says only that: the app never shows the values and takes none, they are company
   master data. While something is missing the generator does not start, because a test without
   its test data is skipped in the run and nothing would show that it works. You close the gaps
   outside the app, then "Check again": set the data up in SAP and put it into the values file;
   for a proposed key, add it to `catalog.ts` and `example.json`, or change the plan so that it
   gets by with a key the catalog has. The app reads the catalog as it is in the file each time it
   checks, so a key you add counts at once, also in a built app. A catalog that cannot be loaded
   (a mistake in `catalog.ts`) is said, and holds the generator up. A values file that a run would
   refuse as a whole (a key the catalog does not know, an entry of the wrong shape) is said too,
   and holds the generator up. A plan that names no test data shows no list. Recording
   the tests yourself is not held up.

4. **Tests.** On an approved plan you choose how its tests are written:
   - **Let the AI write the tests** starts the generator on the plan as it was approved (the
     approval is what says it was read; a plan changed since is approved again first). The
     workflow's page shows what the generator does. When it has finished, its tests wait there to
     be read, as on the generator's own page: each test's steps as sentences, its code with
     "Technical details", and "I have read them: run", "keep without running", "Ask for a review"
     or "Discard". Until then they run nowhere in the app. The run you start is noted on the
     workflow, which shows how it ended. Discarded tests, or a generator that wrote none, bring
     back the choice.
   - **I record them myself** leaves the tests to you: the page links to the recorder, and "The
     tests are recorded: finish" ends the workflow. Until then you can still hand them to the
     generator.

   **Tests that fail in that run** keep the workflow open: it stands at "Tests failed: repair
   them" and lists them. For each, the healer's panel is on the workflow's page, as on the page of
   the run: "Diagnose with healer" starts it under its own rules, and its repair waits there to be
   read. Running the repair from the workflow is the review, as everywhere, and the workflow
   notes that run: a test that passes in it is repaired, one that fails again can be looked at
   again, in the run it failed in. "Run it again" runs a failed test as it is now, like any run:
   after the application was corrected, after a repair that was run from the page of the run, or
   after a run that was stopped. A test counts as passed only when it ran and passed, not when
   it was skipped. When no test fails any more the workflow is done. A test that fails because
   the application is wrong needs no repair: "Finish as it is" ends the workflow with the tests
   as they are, and it says who did. Such a workflow is not cancelled, and its
   plan is not sent back. A workflow that was done with a failed run before this step existed
   waits for a repair too, as long as the app keeps that run.

   The workflow is done when the tests were read and run or kept, or recorded, and none of them
   still fails in that run unless a person finished it so. While that run is going the workflow
   stands at "The tests are running" and takes no decision. While the
   generator writes, the plan can be neither approved again nor sent back; sending the plan back
   before that asks for the choice again once it is approved. Where the generator cannot run what
   it wrote (a session that signs in to a system has no run boundary, see "The generator in the
   app"), recording is the way that gives tests which have already worked once.

**What waits for you.** Home lists the workflows that go on only after a person has read or
decided something, each with what it waits for: a plan to read and approve, a planner that
stopped without a plan, a plan changed after its approval, the choice of how the tests are
written, tests of the generator to read, tests that failed in their run, or a recording to
finish. The workflows list says the
same under each step. Unread tests of a workflow also stay under "Waiting for a review" on Home,
and that entry leads to the workflow. Home also lists a workflow that is too old for the
workflows list, which shows the newest 200: every one that is not finished, and every one whose
tests still run or failed and are neither repaired nor finished as they are. Like the workflows,
the list is an admin's to see with sign-in on.

**The queue.** Only one AI session works at a time, and none beside the healer or a run of
tests. A workflow started meanwhile, a plan sent back or a generator asked for does not have to
be tried again: it is kept as "Waiting in the queue" and starts by itself when its turn has come,
the one that waits longest first. The workflow's page says how many start before it, and "Take it
out of the queue" puts it back where it stood; cancelling it takes it out too. A workflow taken
out before its first plan says "The planner has not started", and you start it on its page. The queue is kept
in the database, so it goes on after the app was restarted, once the workflows are opened. It
lifts no limit: when the turn comes the planner or the generator starts under its own rules, and
if it is refused then (the plan was changed meanwhile, the assistant was switched off), the
workflow says why and waits for you again. An assistant that is switched off is said at once,
before anything waits. With sign-in on, a start is made only for the person who asked for it
and only while they are still an admin who can sign in: one put in the queue while sign-in was
off, by an earlier version of the app that did not keep who asked, or by someone who has since
lost that role, is not made. The start is noted in the activity
log under that person's name at the moment it happens, and so is a start that was refused when
its turn came. Why a start was refused is shown in the
language of the person reading it where the reason is a fixed sentence of the app; a reason that
names a file or comes from elsewhere stays in English.

A workflow adds no rights and lifts no limit: each start of the planner or the generator is a
session of theirs with its rules (admins only with sign-in on, one AI session at a time, the host limit, the masked
answers), started through `src/lib/server/workflow.ts`. The record is a row of the app's database
(`app_workflow`); what a person typed is kept with passwords masked. The workflows list shows
where each one stands, the newest first, and each start, approval, send-back and cancellation is
in the activity log.

## Development

```bash
bun run check      # svelte-check for the app, tsc for sap-tests
bun run test       # Vitest, two projects (like the reference app):
                   #   server – on Bun, like the app (Bun's SQLite): spec parser, guide rules,
                   #            run overlay, run history. Never touches this computer's
                   #            credential store (src/test/server-setup.ts)
                   #   client – real Chromium via @vitest/browser-playwright + vitest-browser-svelte:
                   #            StatusTag, HistoryDots, StepNode inside a real SvelteFlow
bun run test:unit  # same, in watch mode
bun run test:e2e   # Playwright: builds + previews the app, drives home page, steps, rule check
                   # and a real live run of the _demo tests (uses .data-e2e, not your run history)
bun run lint:light # oxlint (type-aware) + oxfmt + knip – fast, use while iterating
bun run lint       # lint:light + eslint
bun run format     # oxfmt, .svelte files included
```

**Checks in remote functions.** A new check in a remote function (`src/lib/remote/*.remote.ts`),
such as `requireAdmin()`, a refusal with 404 or 409, or a limit on the input, gets a test that
calls the function as SvelteKit would: as a member, as an admin and with sign-in off
(`src/test/remote-call.ts`, used in `src/lib/remote/remote-guards.test.ts`). A function that calls
`requireAdmin()` is listed in that test's table with an input its schema takes. The test fails for
one that calls `requireAdmin()` in its own body and is missing from the table. A guard it cannot
see that way needs a test of its own: one behind a helper function, or a refusal built on
`isAdmin()` (as `startTestRun` has on a protected target). The test stops each call right after
the check lets it through, so an admin's call starts no AI session and writes no file. Whether a
request is signed in at all is the server hook's check, tested in `src/lib/server/auth/policy.test.ts`
and `tests/sign-in.test.ts`.

### Lint and format

Same layout as the reference app, but stricter:

- **oxlint** (`.oxlintrc.json`) does almost all linting, type-aware through `oxlint-tsgolint`,
  with Svelte rules from `@rsvelte/oxlint-plugin`. Instead of a hand-picked rule list, the whole
  `correctness`, `suspicious`, `perf` and `pedantic` categories are errors, and the scripts run with
  `--deny-warnings`, so the app stays at zero findings. The few pedantic rules that do not fit are
  turned off in the config, each with its reason.
- **TypeScript** runs with `noUncheckedIndexedAccess`, so `arr[i]` and `record[key]` are typed as
  possibly missing and have to be checked. `noUnusedLocals` is on too: svelte-check reports unused
  variables and imports in `.svelte` files, which oxlint does not see.
- **oxfmt** formats TS/JS/Svelte/JSON/Markdown/YAML (`.svelte` through its built-in Svelte
  plugin, `"svelte": true` in `.oxfmtrc.json`).
- **knip** reports unused files, exports and dependencies.
- **Security and type-safety rules** run in oxlint as JS plugins, in the app and in `sap-tests`:
  `eslint-plugin-secure-coding` and `eslint-plugin-browser-security` (credentials in code or URLs,
  injection, unsafe regular expressions, `innerHTML`, secrets in browser storage, …), and five
  rules from [anti-slop](https://github.com/dmmulroy/anti-slop) that flag ways around the type
  checker (`Reflect.get`, `as unknown as T`, `Record<string, unknown>`), vendored in
  `tools/oxlint/anti-slop`. The rule list follows the play-bun-ai project. They are
  heuristics: a clean run does not mean the code is free of these problems.
- **ESLint** runs one rule oxlint cannot: `svelte/no-navigation-without-resolve` (eslint-plugin-svelte),
  which needs SvelteKit's route types.
- **sap-tests** has its own oxlint rules (`sap-tests/.oxlintrc.json`, type-aware), run by the same
  `bun run lint`. Their main job is
  `no-floating-promises`: a missing `await` in a recorded flow is the classic source of flaky tests.
  It also enforces the rules of `sap-tests/CLAUDE.md` that a machine can decide: no `waitForTimeout`
  (guide §5.2), `test` and `expect` from sap-plugin in files under `tests/`, and passwords typed
  with `fillSecret` and never written into the code (two rules of our own in
  `sap-tests/tools/oxlint/sap-rules`, which go by field and variable names). `bun run format` uses
  oxfmt with the same style.

CI (`.github/workflows/ci.yml`) runs on every pull request and on pushes to `main`: type check, each
lint/format tool as its own log group, unit/component and e2e tests for the app, plus type check,
lint, format check, spec discovery (`playwright test --list`), the Mock PLC tests, the plugin tests and the API tests on
the mock for `sap-tests`. The SAP flows themselves need a test system and are not run in CI.

A second workflow (`.github/workflows/demo-kit.yml`) runs the flows in `tests/fiori/demokit` against
SAP's public UI5 demo apps every weekday night, and on demand from the Actions tab. They are kept out
of the pull request checks because they depend on a site outside the project. Locally:
`bun run test:demokit` in `sap-tests`.

Both workflows pin each action to a commit, with its version as a comment
(`actions/checkout@<commit> # v7.0.1`): a tag like `v7` can be moved to other code, which would then
run in CI. Dependabot (`.github/dependabot.yml`) opens a pull request each week an action has a new
release, with the new commit and version.

First time: `bunx playwright install chromium` (the app's own Playwright, separate from the
one in `sap-tests`). Where that cannot download, set `CHROMIUM_PATH` to an installed Chromium.

The Svelte MCP server for Claude Code is installed locally and pinned, like in the reference app:

```bash
bun install --cwd .claude/mcp
```

`.mcp.json` points at `.claude/mcp/node_modules/@sveltejs/mcp`; use the `svelte-docs` subagent for
lookups.

`.claude/settings.json` keeps Claude Code away from `sap-tests/.env`: the file tools are denied
there, and a hook (`.claude/hooks/guard-dotenv.ts`) refuses shell commands (the Bash and Monitor
tools) that name a `.env` file
(also `.env.local` and the like; not `.env.example` or `.env.test`), except to ask whether it
exists. The hook reads the command text, so it stops `cat sap-tests/.env` but not a path built from
a glob or a search of the whole folder; it is a tripwire, not a wall. It also refuses a command
whose text merely mentions the name, such as a commit message or a search for `'\.env'`; that text
goes into a file (`git commit -F`, `grep -f`). If the hook cannot run, for example without `bun`, every shell command is
refused until it can.

Skills for Claude Code are in `.claude/skills/` (Svelte 5 practice and testing, checking before
claiming something works, and how to start and drive this app for a look in the browser); the
README there lists them and where each came from.

### Notes

- SSR is off (`src/routes/+layout.ts`): UI5 Web Components need `window`/`customElements` at
  import time and have no server renderer. Remote functions and `+server` routes still run on the server.
- UI5 loads its "72" font from a CDN by default; behind a strict proxy the app falls back to system fonts.
- Bun installs everything. Stock Playwright runs on Bun 1.4 (the app's own Playwright 1.63 lists and
  runs its e2e tests under `bun --bun`), but the Playwright-SAP fork (1.53) does not: under `bun --bun`
  it exits 0 without loading any test. The app therefore starts both Playwright CLIs with the first
  real `node` on PATH (`PLAYWRIGHT_NODE` overrides). `sap-tests` moved to stock Playwright after this
  was observed; whether its suite also runs on Bun alone has not been tried.
- The specs load as ES modules (the root `package.json` has `"type": "module"`). They were kept as
  CommonJS before: with the fork running the tests, on Node 26, Playwright reported the transpiled
  line numbers, so `file:line` runs found no tests and the flow overlay matched the wrong steps. On
  stock Playwright 1.63 and Node 26 test and step lines come out right (checked when the app moved
  to the root). If they go wrong again, that is the cause.
- The Playwright-SAP recorder takes the SAP login only as `codegen --sap-login <user> <password>`,
  and a command line can be read by every user of the machine. So it runs behind
  `sap-tests/recorder/codegen.cjs`: with `--sap-login-from-env` it reads `SAP_USERNAME` and
  `SAP_PASSWORD` from its environment (from the terminal: `sap-tests/.env`) and adds the login to
  its own copy of the arguments, which the process list does not show. From the terminal:
  `bun run codegen <url> --sap-login-from-env`; do not pass `--sap-login` yourself. For Fiori/WebGUI
  the start URL must be on the same host as `SAP_URL`, so the credentials are never typed into
  another site.
- A run that was still going when the app stopped is shown as interrupted; the app also stops the
  Playwright process when it exits.
- Tests generated in a loop over literal values are listed one per value. Where the values are not
  in the spec file, the test is listed once with its title pattern and matched to run results by
  file and line.
- Settings saved in the app live in the system credential store (macOS Keychain, Windows
  Credential Manager, libsecret on Linux) under the service name `sap-test-lab`. A saved value wins
  over the app's own environment, which wins over `sap-tests/.env` (as in any run: dotenv only
  fills what is not set yet). Runs and recordings started
  from the app get the saved values as environment variables; `bun run test:sap` and
  `bun run codegen` from the terminal do not read the credential store and still need `.env`.
  Where no credential store exists (CI, headless Linux) the page says so and `.env` is used.
  Moving a system's URL to another host removes the saved user and password of that system.
- Passwords go only to `https://` addresses: the Settings page does not save an `http://` address,
  and `fillSecret` (and so `SAPLogin` and every sign-in), the OData tests' basic authentication and
  the recorders refuse one, also when it comes from `.env`. Over `http://` the password would cross
  the network unencrypted. Addresses on this computer (`localhost`, `127.x.x.x`, `::1`) may use
  `http://`, for the OData mock and local stand-ins.
- Not covered (guide §10): SAP GUI for Windows. UFT tests of SAP GUI are translated into WebGUI
  tests instead ("Moving tests from UFT").
- Octane import is not part of this version.
