# Mock PLC: MFS PLC emulator (prototype)

Stands in for the PLCs of an automated warehouse controlled by SAP EWM's material flow system (MFS): conveyors, the
identification point, transfer car and stacker cranes. EWM sends warehouse tasks as telegrams over TCP; the emulator
moves the HUs through the layout and answers with telegrams, as the real automation would. It's meant for Dev and
Qual systems, which have no real automation.

**This is a prototype.** So far it has only run against the fake EWM in this folder, not against a real EWM.
The fake EWM exists only for the demo; the Mock PLC is what the app and the tests use.

In the app it is the **Mock PLC** page: start it there (mode _Wait for EWM_ or _Demo_), watch the warehouse, put
HUs in, switch devices off and trigger protocol faults. The app starts `server.mts` as its own process and talks
to it only through the control API.

## Try it

From `sap-tests`:

```sh
bun run mfs:demo            # the fake EWM drives SAP's example warehouse; every telegram is printed
bun run mfs:demo -- --all   # also shows acknowledgements and life telegrams
bun run test:mfs            # the tests (no browser, no SAP system)
bun run mfs:server          # the Mock PLC alone, waiting for an EWM to connect
```

`mfs:server` settings (environment): `MFS_SETUP` (default `sap-example`), `MFS_HOST` (address of the PLC ports),
`MFS_BASE_PORT` (first PLC port, default 47101), `MFS_CONTROL_PORT` (default 47100), `MFS_SPEED` (time factor,
default 1), `MFS_FAKE_EWM=1` (demo: also start the fake EWM; its actions are under `/ewm` in the control API).
Once ready it prints `MFS_READY {…}` with the ports.

The control API puts HUs in, switches devices off and breaks connections, so it has its own address:
`MFS_CONTROL_HOST` (default `127.0.0.1`, this computer only). To reach it from elsewhere, as on the cluster, set
`MFS_CONTROL_HOST` and `MFS_CONTROL_TOKEN`; the emulator does not start with the first and without the second.
Every request then needs `Authorization: Bearer <token>`, except `GET /health`. Requests that change something
must be JSON (`content-type: application/json`). The app makes up a token for each emulator it starts; for one
that runs elsewhere (`MFS_EMULATOR_URL`), give the app its token as `MFS_EMULATOR_TOKEN`.

The token needs at least 32 characters (`openssl rand -hex 24`). The app and the test fixture do not send it over
plain http to another computer: give `MFS_EMULATOR_URL` as https, or set `MFS_EMULATOR_ALLOW_HTTP=1` when the
network encrypts the connection itself (a service mesh). Without a token the control API answers this computer
only: a request that names another host, or comes from a web page of another site, gets 403.

The app and the test fixture give every call to the control API 10 seconds. A Mock PLC that takes the connection
and does not answer then shows as an error that names the call ("no answer within 10 s"), not as a test that runs
into its own timeout or a page that stands still. `MFS_EMULATOR_TIMEOUT_MS` sets another limit, for a slow network
(up to 600000, ten minutes; anything else is ignored).

MFS has no sign-in: whoever reaches a PLC port is taken for EWM. `MFS_ALLOWED_PEERS` lists the addresses that may
connect (EWM's application servers, comma-separated, exact addresses); on the cluster, restrict the PLC ports
with a NetworkPolicy as well. A value that names no address (a stray comma) stops the start. With
`MFS_FAKE_EWM=1` the list still holds for other hosts; this computer's own addresses are added, so that the fake
EWM connects. A telegram whose sender and receiver are not the setup's EWM and the PLC of the
port is logged and ignored, and so is one with characters outside printable ASCII.

## What's real and what's made up

| Part                                         | Status                                                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Warehouse layout `setups/sap-example`        | SAP's MFS training example (SAP Learning, "Integrating a Material Flow System"): 3 aisles with stacker cranes, transfer car, identification point, clearing, goods issue, pick point. Travel times are invented. |
| Telegram layout `layouts/demo.telegram.json` | **Made up.** Real layouts come from the EWM Customizing of the PLC interface type and differ per project. Everything about the telegrams is read from the layout file (see "Telegram layout").                   |
| Protocol rules (`channel.mts`)               | Sequence numbers, acknowledgement with resend, duplicate detection, life telegrams. How a telegram is acknowledged comes from the layout file; timeouts come from the channel Customizing.                       |
| Fake EWM (`fake-ewm.mts`)                    | Simplified stand-in for EWM: one task per stage, round-robin aisle choice, first free bin. Only there so the emulator can run without SAP.                                                                       |

## Telegram layout

One file per PLC interface type, `layouts/<name>.telegram.json`. A setup names its layout in `telegramLayout`.
The code holds no telegram names, field names or result codes: a layout with other names needs a new file, not
new code. `tests/_mfs/foreign-layout.mts` is a second, deliberately different layout that the tests run a whole
putaway with.

| Part                     | What it decides                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `header`, `telegrams`    | The fields of the header and of each telegram type, with their lengths. `"type": "numc"` is digits padded with zeros; everything else is padded with `fill`.                                                                                                                                                                                                |
| `start`, `end`, `length` | Where a telegram ends. With `end`: at that character. Without: after `length` characters (every telegram is filled up to it), or, without `length`, after the length of its type. `start` is optional in all three.                                                                                                                                         |
| `roles`                  | Which header fields hold sender, receiver, sequence number and type, and which type is the life telegram. Sequence numbers run up to the largest number the field holds.                                                                                                                                                                                    |
| `handshake`              | `{ "mode": "telegram", "type", "seqField" }`: acknowledged with a telegram of its own that names the sequence number. `{ "mode": "echo", "field", "request", "confirm", "swapAddresses" }`: the telegram itself is sent back with the header field changed from `request` to `confirm`; `swapAddresses` (default true) exchanges sender and receiver in it. |
| `messages`               | What the telegrams mean: `task`, `confirmation`, and optionally `scan` and `status`. Each has the telegram `type`, `fields` (the emulator's name → the layout's field) and `codes` (the emulator's result → the code sent).                                                                                                                                 |

In `messages`, a field that is left out is neither sent nor read (a task without a task number, for example). A
result without a code of its own is sent as `codes.error`. Without `status`, device failures are not reported;
a setup with an identification point needs `scan`. The emulator's results are `ok`, `noRoute`, `wrongPlc`, `noHu`
and `occupied` for a confirmation, `ok`, `noRead`, `contour` and `overweight` for a scan, `up` and `down` for a
status. A layout file with a wrong reference (a field or type that does not exist), a code or handshake value that
does not fit its field, or a confirmation that names neither its task number nor its move is refused when it is
read, with every problem listed. So is a layout that would lose or mix up values: a field named twice, one header
field in two roles, a start, end and fill character that are not three different ones, and a code, handshake value
or type name its field cannot carry (letters for a `numc` field, a value ending in the fill character).

### Checking a layout before it is used

A layout for a real PLC interface type is written from the structures in the EWM Customizing. Whether it matches
them shows without a Mock PLC and without a connection:

```bash
bun run mfs:check demo                       # a name in layouts/, or the path of a .telegram.json file
bun run mfs:check demo telegrams.txt         # and telegrams from the real system, one per line
```

A path that is not absolute counts from the repository root, wherever the command is typed.

- Without telegrams it says what is wrong with the file, or prints every telegram type with its length and each
  field's place (from, to, length, type), counted from 1, to hold next to the structures in EWM.
- With a file of telegrams (from EWM's telegram log or a network trace; empty lines are skipped, and so are
  lines starting with `#` unless that is the layout's start character; start and end characters may be missing) it holds each against the layout and names where it stops
  fitting: a type that stands elsewhere than the type field ("the header fields before it are 4 characters longer
  than the layout says?"), a telegram longer or shorter than its type with what is left over or where it ends,
  letters in a `numc` field, something other than fill behind the last field. Lines marked `?` fit but look as if
  a boundary were off (fill before a value). It ends with an error when a telegram does not fit, and when the
  file holds no telegrams.
- Keep the spaces at the end of a line in that file: they are part of the telegram, and many editors remove them.

### Checking setups and scenarios, and all files at once

The same command takes a setup or a scenario, by its name or the path of its file:

```bash
bun run mfs:check sap-example                # a setup: in itself, and with the telegram layout it names
bun run mfs:check retrieval-pick-point       # a scenario: in itself, and against the setup it is written for
bun run mfs:check my/own/scenario.json       # a file anywhere; what it is shows by what it holds
bun run mfs:check --all                      # every layout, setup and scenario of the repository
```

It lists everything that is wrong (a mistyped key, a point or device the setup does not have, an HU used before it
enters, a PLC id too long for the layout's sender field, a file or folder name the Mock PLC or the app would not
take, a setup whose `name` is not its folder's) or sums up what the file holds, and ends with an error
when something is wrong. A scenario is checked as the Mock PLC checks it at the start of a run, only earlier: no
Mock PLC needs to run. A name that is more than one of the three asks for the path.

### In the editor: JSON Schemas

`schemas/` holds the JSON Schema of each kind of file: `telegram-layout.schema.json`, `setup.schema.json` and
`scenario.schema.json`. A file that names its schema (`"$schema": "../schemas/scenario.schema.json"`, as every
file here does) is checked in the editor while it is written: unknown or missing keys, wrong types, a step that is
none of the known ones. A setup file is read leniently (keys the Mock PLC does not know are ignored), so there the
editor flags missing keys and wrong types, not unknown keys. What takes two values to tell (a reference to a field
or point that does not exist, a code too long for its field) only `mfs:check` and the Mock PLC say. After a change
to one of the schemas in the code, `bun run mfs:schema` writes the files again, formatted as the project's
formatter wants them; a test fails while one is out of step.

Not covered yet: acknowledgements that send back only the header, telegrams in both directions of one type with
different fields, and binary fields.

## How it fits together

- `telegram.mts`: encodes and decodes fixed-length telegrams from a layout file; splits the TCP stream into telegrams.
- `channel.mts`: one communication channel (a TCP connection) with the protocol rules. Used by both sides.
- `setup.mts`: a mock setup, which combines layout, devices and the PLC each device belongs to, plus a check that
  each move is physically possible.
- `emulator.mts`: one TCP port per PLC; runs the devices (conveyor, identification point, transfer car, stacker
  crane); HTTP control API.
- `fake-ewm.mts`, `demo.mts`, `server.mts`: the EWM stand-in, the demo and the standalone emulator.
- `clock.mts`, `network.mts`: where waiting takes its time from, and how channels are connected. The Mock PLC that
  people and EWM use runs on the real clock and TCP. Its own tests can run on a virtual clock with connections in
  memory (see below).

EWM decides the routes. The emulator only checks each task against the layout: a task between two places with no
physical connection is refused (`NORT`). In a real system this flags a routing Customizing error before it reaches
a real warehouse.

### Tests of the Mock PLC itself: virtual time

The emulator and scenario tests (`tests/_mfs/emulator.spec.mts`, `scenario.spec.mts`) give the emulator and the
fake EWM a `VirtualClock` and a `MemoryNetwork`. Time then stands still until the test moves it:
`clock.until(condition)`, `clock.advance(ms)` or `clock.during(promise)` run the timers in order, and everything a
timer sets off has happened before the next one runs. A putaway takes no real time, and no acknowledgement
timeout fires because the computer was busy.

This only works where everything that waits is on that clock and inside the process. So it is for these tests
only: against a real EWM, and in the Mock PLC the app starts, time is real. `channel.spec.mts` checks the protocol
over real TCP, and `fixture.spec.mts` the whole Mock PLC over TCP and HTTP.

## Things a test or tester can do

| What                             | In code                                                                | Over HTTP                                       |
| -------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------- |
| Put an HU in at goods receipt    | `emulator.enter('100001')`                                             | `POST /hus {"hu":"100001"}`                     |
| Identification result for an HU  | `enter(hu, undefined, { idPoint: 'NORD' \| 'CONT' \| 'WGHT' })`        | `script` in the body, or `POST /hus/:hu/script` |
| Bin occupied on the next putaway | `{ binOccupied: true }`                                                | same                                            |
| Device down or up again          | `setDeviceStatus('SRM1', 'DOWN')`                                      | `POST /devices/SRM1/status {"status":"DOWN"}`   |
| Protocol faults                  | `setFaults('CONS', { dropAcks: 1, stopLife: true, disconnect: true })` | `POST /plcs/CONS/faults`                        |
| Fault rules (see below)          | `setFaults('CONS', { rules: [ … ] })`                                  | `POST /plcs/CONS/faults {"rules":[…]}`          |
| A telegram no device reported    | `sendTelegram('CONS', { type: 'WTCO', fields })`, `{ raw: '…' }`       | `POST /plcs/CONS/send`                          |
| Read state, telegrams, events    | `state()`, `log()`, `events()`                                         | `GET /state`, `/log?since=n`, `/events?since=n` |

Result codes in confirmations: `OK`; `OCCU` (bin occupied); `NORT` (no physical connection); `WPLC` (task sent to
the wrong PLC); `NOHU` (HU not at the source).

### Fault rules

A fault rule says what happens to the next telegram(s) of a type that a PLC sends to EWM. With them a test asks
how EWM copes when a PLC misbehaves:

```json
{ "type": "WTCO", "fields": { "hu": "300001", "src": "IP" }, "action": "drop" }
{ "type": "WTCO", "action": "delay", "delayMs": 5000 }
{ "type": "WTCO", "action": "duplicate", "sameSeq": true }
{ "type": "WTCO", "action": "change", "set": { "result": "ERR" }, "times": 3 }
```

| Action      | The telegram …                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `drop`      | is never sent, as if the PLC failed to report: EWM waits for something that does not come        |
| `delay`     | goes out `delayMs` late (protocol time, not shortened by the speed)                              |
| `duplicate` | goes out twice: the copy with a new sequence number (a second report) or, `sameSeq`, as a repeat |
| `change`    | goes out with the field values in `set`: a wrong HU, bin or result                               |

- `type` and the field names are the telegram layout's; `fields` narrows the rule to telegrams with these values.
  A numeric field matches by value, so `"tanum": "7"` matches the task number sent as `000000000007`. A rule
  that does not fit the layout is refused.
- A rule acts on `times` telegrams (default 1), then it is used up. Several rules: the first that matches acts.
  Setting `rules` replaces the PLC's rules; `[]` clears them, and so does a fresh demo run.
- `GET /state` lists each PLC's rules that are not used up, with what is left of `times` and an `id` the Mock PLC
  gave the rule; no two rules share one, also not across PLCs. In a list that is set, a rule with the id of a rule
  that PLC has stays that rule; any other gets a new id.
- One rule at a time, without touching the others: `POST /plcs/CONS/faults/rules` with the rule adds it after
  those there and answers `{ "id": … }`; `DELETE /plcs/CONS/faults/rules/<id>` takes it out and answers
  `{ "removed": true }`, or `false` when it is used up already. Prefer these to reading the list and setting it
  again: a rule that acted in between would come back.
- Rules only act on telegrams the PLC sends. What EWM sends is untouched; `dropAcks` withholds acknowledgements.
- A telegram that stays unacknowledged after the last resend (`maxResends`, 3 by default) ends the connection, on
  either side, as EWM does: a side that acknowledges nothing counts as gone. The telegram is not lost: it goes out
  again, first, once the two are connected anew. Unacknowledged there too, it is given up (logged, `notSent`)
  and the connection stays: a telegram the other side never takes would otherwise end one connection after
  another. The Mock PLC reports a telegram it gave up as the event `telegram-given-up`: against a real EWM,
  `{ "event": { "kind": "telegram-given-up" }, "count": 0 }` in `expect` shows that EWM took every report. In
  the demo, `{ "ewm": "dropAcks", "plc": "SRM1", "count": 8 }` makes the simulated EWM withhold its
  acknowledgement of the next telegrams from that PLC (life telegrams aside), across connections, until a reset;
  the scenario `confirmation-never-acknowledged` runs it. `dropAcks` of more than the resends (4 or more by default) shows
  it; the scenario `acknowledgement-never-comes` runs it.
- A dropped telegram appears in the log marked `notSent`, and telegram conditions do not count it. A delayed one
  that was not sent when the connection ends goes out after the reconnect, without further delay. A fresh demo
  run drops the delayed ones still held, and stops sending again what EWM has not acknowledged yet.
- A telegram goes through the rules once. Sent again after a reconnect, it goes out as it was first sent.
- The app's Mock PLC page sets rules in its card "Telegram faults": PLC, telegram, what happens and how often.
  It offers what `GET /setup` lists under `sends`: the telegrams a PLC sends, with their fields and the codes of
  their result field, each kind of message apart. The page adds one rule and removes one by its `id`.
- `sendTelegram` makes a PLC send what no device reported: a telegram built from type and fields (it goes through
  the rules and waits for its acknowledgement), or `raw` text exactly as given, start and end characters included,
  broken on purpose if need be.

## Scenarios

A scenario is a named script on top of a warehouse setup: what happens physically, and what EWM should do about
it. Files: `scenarios/<name>.json`, checked on load (`scenario.mts`). The Mock PLC runs them itself, so the same file
serves the app (choose one on the start card, or run one on a running Mock PLC), tests and demos.

```json
{
  "title": "Bin occupied on putaway",
  "description": "The stacker crane finds the destination bin full …",
  "setup": "sap-example",
  "modes": ["demo"],
  "steps": [{ "enter": "A", "binOccupied": true }, { "wait": { "hu": "A", "at": "bin" } }],
  "expect": [{ "hu": "A", "at": "A1-*", "notAt": "A1-01-01", "ewm": "stored" }]
}
```

| Step                                                                                    | Does                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `{ "enter": "A", "idPoint": "CONT", "binOccupied": true, "at": "GR-IN" }`               | HU A arrives (all but `enter` optional)          |
| `{ "wait": <condition>, "timeout": "30s", "since": "last-step" }`                       | waits until the condition holds                  |
| `{ "check": <condition> }`                                                              | fails the run if the condition does not hold now |
| `{ "device": "SRM1", "status": "DOWN" }`                                                | a device fails or runs again                     |
| `{ "faults": "CONS", "dropAcks": 1, "stopLife": true, "disconnect": true }`             | protocol faults on a PLC                         |
| `{ "faults": "CONS", "rules": [ … ] }`                                                  | fault rules on a PLC (`[]` clears them)          |
| `{ "send": "CONS", "type": "WTCO", "fields": { … } }`, `{ "send": "CONS", "raw": "…" }` | the PLC sends a telegram no device reported      |
| `{ "ewm": "retrieve", "hu": "A", "to": "GI" }`, `{ "ewm": "picked", "hu": "A" }`        | what a clerk does in EWM (demo only)             |
| `{ "ewm": "dropAcks", "plc": "SRM1", "count": 8 }`                                      | EWM withholds acknowledgements (demo only)       |
| `{ "ewm": "restart", "down": "20s" }`                                                   | EWM's communication is restarted (demo only)     |
| `{ "pause": "5s" }`                                                                     | warehouse time, shortened by the speed           |

Conditions: `{ "hu": "A", "at": "bin" | "<point or bin>" | "A1-*", "notAt": …, "movingOn": "TCAR", "left": true,
"ewm": "stored" }`, `{ "telegram": { "type": "WTCO", "from": "SRM1", "fields": { "hu": "{A}", "result": "OCCU" } },
"count": 1 }`, `{ "event": { "kind": "task-taken", "hu": "A", "from": "IP", "to": "A1-IN" }, "count": 1 }`. Every
step can have a `"title"`; otherwise one is written from the step.

An event condition matches what the Mock PLC did, by the event's kind and fields, never by its text: the text in
"What happened" is for people and may change. `count` means exactly that many since the scenario started; without
it, at least one. `hu` is the scenario's HU name; `from`, `to` and `point` take an id, `bin` or a pattern with `*`,
as in HU conditions. `result` is the emulator's name, not the telegram's code, so the condition holds with any
telegram layout. A condition may name only the fields its kind has (table below) and only the results it reports;
anything else is refused when the scenario is checked, because it could never match and a `"count": 0` with it
would always pass. The event's own `count` (how many telegrams were kept or dropped) cannot be matched.

| Kind                                                                                                   | Fields                                                                     |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `hu-entered`, `hu-left`                                                                                | `hu`, `point`                                                              |
| `task-taken`, `delivered`, `bin-occupied`                                                              | `plc`, `device`, `hu`, `from`, `to`, `task` (as in the telegram)           |
| `task-refused`                                                                                         | `plc`, `hu`, `from`, `to`, `task`, `result`: `noRoute`, `wrongPlc`, `noHu` |
| `task-repeated`                                                                                        | `plc`, `hu`, `from`, `to`, `task`                                          |
| `scanned`                                                                                              | `plc`, `device`, `hu`, `point`, `result`: `OK`, `NORD`, `CONT`, `WGHT`     |
| `device-status`                                                                                        | `plc`, `device`, `status`: `UP`, `DOWN`                                    |
| `ewm-connected`, `ewm-disconnected`, `connection-refused`, `connection-replaced`, `connection-dropped` | `plc`                                                                      |
| `telegram-queued`, `telegram-not-sent`, `telegram-ignored`, `telegram-given-up`                        | `plc`, `telegram` (its type)                                               |
| `telegrams-kept`, `telegrams-dropped`                                                                  | `plc`, `count`                                                             |
| `no-telegram`                                                                                          | `plc`, `message` (the report the layout has no telegram for)               |
| `reset`                                                                                                |                                                                            |

`GET /events` and `events()` return the same fields, with `n`, `at` (time) and `text`.

- HUs are named A, B, …; `{A}` in a text stands for A's number. In the demo each run gives them numbers (300001
  upward) unless the caller gives some. Against a real EWM the caller must give every number: EWM has to know an
  HU before it arrives, so the HU is created in EWM first.
- Waits react to every event and telegram, not to a poll: "when A is on its way, the crane fails" happens at the same
  moment at any speed.
- Telegram and event conditions count from the start of the scenario. A wait with `"since": "last-step"` counts only
  from when the step before it began: after a disconnect step, the reconnect, not the connect before the run.
- `{A}` also works in the field values of fault rules and sent telegrams. Set rules for an HU after it has entered,
  or give the HU its number when starting the run.
- `{ "ewm": "restart" }` ends every connection from EWM's side, keeps EWM away for `down` (default 5s, warehouse
  time) and connects it to every PLC again. As in EWM nothing is forgotten: tasks stay open, and telegrams not yet
  sent or not acknowledged go out after the restart. A task the PLC had taken already then comes a second time; the
  Mock PLC recognises it (by its task number, or by HU, source and destination in a layout whose tasks carry none
  and only while the task is not finished), reports `task-repeated` and runs it once. A task with neither number
  nor HU (an HU that could not be read) always counts as new, and so does one that ended with "bin occupied":
  it was not delivered and may be given again. The scenario `ewm-restart` shows it; `all-connections-lost` is the same loss seen from the PLCs' side.
- Expectations get a short settling time after the last step: EWM learns from telegrams a moment after the warehouse
  acted.
- `"modes": ["demo"]` scenarios start from an empty warehouse (`"fresh"`, default true). Against a real EWM
  nothing is reset: its stock must match the Mock PLC's. A scenario with `"ewm"` in `modes` therefore only uses
  HUs that enter during the run (`scenarios/putaway-ewm.json` is the first), states no EWM status (the test
  checks that in EWM) and refuses an HU number that still stands in the Mock PLC's warehouse. Stock that is
  already in EWM's bins cannot be loaded into the Mock PLC yet, so retrieval scenarios against a real EWM have to
  put their HUs away first.
- `scenarios/retrieval-ewm.json` does that: it puts HU A away, then waits up to five minutes at a step of its own
  until EWM calls the HU off to goods issue, and follows it out. The scenario cannot act in EWM, so the outbound
  warehouse task is created there while it waits: by the tester, or by the test (see below).

Control API: `GET /scenarios` (what this Mock PLC can run), `GET /scenario` (current or last run),
`POST /scenario/start {"name":…, "hus": {"A": "<HU number>"}}` (`hus` is optional in the demo), `POST /scenario/pause`, `/resume`, `/stop`.

A Mock PLC runs one scenario at a time, and the run belongs to whoever started it, so that several people can
share one Mock PLC (one per EWM system on the cluster):

- `POST /scenario/start` answers with the run and a `token`. Only this answer carries it; `GET /scenario` does not.
  A caller may choose the token itself and send it with the start as `x-mfs-run` (16 to 128 letters, digits, `-`
  or `_`; a random one, like a UUID). It then knows the token before the answer, and can stop a run whose start
  was carried out but not answered in time. The fixture and the app do this.
- While the run goes on (running or paused), every request that changes something needs the header
  `x-mfs-run: <token>`: pause, resume, stop, and also HUs, device states, faults, telegrams and the fake EWM's
  actions. Without it the answer is `423`, also for a second `POST /scenario/start`. Reading is open to all.
- Once the run has ended, the Mock PLC is free for all again.
- `GET /scenario` with the header says in `own` whether the current run is the caller's. `GET /scenario/own`
  answers with the caller's run also after the next one has started (the last 20 runs are kept).
- A lost token (the test process was killed, the app restarted with a paused run):
  `POST /scenario/stop {"force": true}` stops the run without it. The app's page offers this as "Stop anyway" for
  a run it did not start.

The `mfs` fixture and the app do this by themselves. Both must be at least as new as the Mock PLC: an older
fixture or app sends no run token, so its own stop and pause are refused, and the old fixture does not show
that. On a shared Mock PLC, update the app and the branches that test against it first, or together with it.

Two runs against the same EWM still share its HUs and warehouse tasks: the token keeps the Mock PLC to one
scenario, not EWM.

## In tests: the `mfs` fixture

```ts
import { test, expect } from '../../sap-plugin/mfs';

test('crane failure: the waiting HU is stored once the crane runs again', async ({ mfs, page }) => {
  const result = await mfs.runScenario('crane-down');
  // result.hus.A is the HU number the scenario used: check in EWM what became of it.
});

test('putaway against EWM Dev', async ({ mfs, page }) => {
  // A real EWM takes its time: room for creating the HU, the run and the checks.
  test.setTimeout(300_000);
  const hu = '…'; // created in EWM first, in the test
  await mfs.runScenario('putaway-ewm', { hus: { A: hu }, timeout: 180_000 });
  // then check in EWM: the tasks of this HU are confirmed, its stock is in the bin.
});
```

A scenario that waits for something to happen in EWM (`retrieval-ewm`) is started without `await`, so that the test
can act in EWM while it runs:

```ts
test('retrieval against EWM Dev', async ({ mfs, page }) => {
  test.setTimeout(600_000);
  const hu = '…'; // created in EWM first, in the test
  const run = mfs.runScenario('retrieval-ewm', { hus: { A: hu }, timeout: 540_000 });
  // … wait in EWM until the HU is in its bin, then create the outbound warehouse task there …
  await run;
  // then check in EWM: the HU is booked out at goods issue.
});
```

- `runScenario(name | scenario, { timeout, expectPass, hus })` starts the scenario (a file in `scenarios/`, or one written
  in the test), follows it and returns the run: status, steps, expected results, HU numbers.
- `hus` gives the scenario's HUs their numbers. Against a real EWM every HU needs one, and the whole run is
  refused at the start when one is missing or does not fit the telegram's HU field.
- `timeout` (default 120 s) is for the whole run. A wait step's own `timeout` in the scenario should fit within
  it, and the test's timeout (`test.setTimeout`) must leave room for both. `retrieval-ewm` waits up to 480 s in
  its steps (90 s, 300 s, 90 s), hence 540 s for the run and 600 s for the test above: with less, a slow run ends
  in the fixture's timeout and not with the scenario's own result.
- A run started without `await` needs no `try … finally`: when the test fails before `await run`, the fixture
  stops the scenario at the end of the test and waits until the run has ended, and the test fails with its own
  error only. A test that ends without ever waiting for the run fails: its scenario was stopped half-way.
- Each scenario step is a step in the Playwright report. The run is attached to the test.
- The test fails with the failed step or the unmet expectation. `{ expectPass: false }` returns the failed run
  instead.
- When the Mock PLC is running someone else's scenario, `runScenario` waits for it to end (a step in the report),
  within `timeout`.
- A scenario of this test still running when the test ends is stopped.
- Which Mock PLC: `MFS_EMULATOR_URL` (and `MFS_EMULATOR_TOKEN` when it needs one), the same settings the app uses.
  With `MFS_MOCK=1` (`bun run test:mfs`), Playwright starts a local one with the simulated EWM. Without either, tests
  with the fixture are skipped.

## Next steps

See the plan for the full design (device types, mock setups generated from EWM Customizing for all warehouses,
app UI, Kubernetes). Concretely, the next steps are:

1. A real telegram layout and the channel settings of one EWM test channel. Then connect the emulator to a real
   EWM Dev system.
2. EWM as TCP server (the emulator connects out), if that's how the channels are set up.
3. More device types (lift, sorter, in-line stations) and setups generated from Customizing.
4. Scenarios against a real EWM that start from stock: load what is in EWM's bins into the Mock PLC. (Scenarios
   whose HUs enter during the run work: the caller gives the HU numbers.)
