# IDocs: model, mock receiver and sender

Everything for testing IDocs without a partner system:

- **The IDoc model:** one model for IDocs, used by the tests, the sample data, the receiver and later the app. It doesn't depend on how an IDoc travels.
- **The IDoc receiver:** plays the partner system SAP sends IDocs to, and keeps what it got.
- **The `idocInbox` fixture:** lets a test wait for the IDoc a business step produced.
- **The IDoc sender:** sends IDocs into SAP over HTTPS the way SAP Cloud Integration (CPI) does. It runs in the receiver, which holds the SAP system and its login, like CPI.
- **The `idocSender` fixture:** lets a test send an IDoc into SAP and get the IDoc number SAP gave it.
- **IDoc types:** the structure of an IDoc type, read from the XML schema SAP exports for it (WE60). It checks IDocs against the type and gives the RFC form its field lengths.

In the test app, the **Mock IDoc** page starts the receiver, shows what it got and sets its answers. It also sends sample IDocs into SAP and lists what was sent. Its **IDoc editor** (`/idoc/samples`) imports IDoc types and builds the samples from them. Tests started from the app reach that receiver through `idocInbox` and `idocSender`.

Still to come: tRFC with SNC, for the connections that don't go through CPI.

## Try it

From `sap-tests`:

```sh
bun run test:idoc     # the tests: Playwright starts a local receiver (no browser, no SAP system)
bun run idoc:server   # the receiver alone: IDoc endpoint on port 47200, control API on 47201
bun run idoc:certs    # test certificates for HTTPS and mutual TLS, in idoc/certs/ (needs openssl)
```

## How it fits together

- **`idoc.mts`** defines the model.
  - The control record holds the fields of `EDI_DC40`.
  - The segments form a tree. Each segment has a type, its fields and its child segments.
  - Field values are always strings, so numbers keep their leading zeros. Empty fields are left out.
  - `findSegments(idoc, 'E1EDP19')` returns every segment of a type at any depth.
- **`xml.mts`** reads and writes IDoc-XML: `parseIdocXml(xml)` and `toIdocXml(idocs, { soap, pretty })`.
  - This is the format of SAP's XML ports (WE21) and of `/sap/bc/idoc_xml`.
  - It reads both plain IDoc-XML and IDoc-XML inside a SOAP envelope, as sent by an XML HTTP port with "SOAP Protocol" ticked. It reports which of the two it got.
- **`rfc.mts`** handles the RFC form: the tables `IDOC_CONTROL_REC_40` and `IDOC_DATA_REC_40` of `IDOC_INBOUND_ASYNCHRONOUS`, which a tRFC port calls.
  - Nothing sends these tables yet. They are ready for tRFC with SNC, through a JCo sidecar or through open-rfc once it supports SNC and tRFC.
  - A data record carries the segment's fields in `SDATA`: one fixed-width string. Reading and writing it therefore needs the field lengths of each segment, a `SegmentLayout`.

- **`inbox.mts`**: what the receiver keeps, in memory: each IDoc with its partner and the reply it got, the raw request bodies, the reply mode per partner, and the requests it refused. It keeps the newest 1,000 IDocs and up to 50 MB of raw bodies.
- **`receiver.mts`**: the receiver, with two listeners like the Mock PLC (it reuses `mfs/http.mts`).
  - **The IDoc endpoint**, which SAP posts to: `POST /idoc/<partner>`. It accepts IDoc-XML plain or in SOAP, in the encoding its XML declaration names. It answers 200, or a SOAP envelope for SOAP.
  - **The control API**, for tests and the app: see below.
- **`sender.mts`**: posts IDocs into SAP. `sendToSap(target, idocs)` writes them as IDoc-XML, fills in `TABNAM` and `DIRECT 2`, and reads SAP's answer: whether SAP took them, the IDoc numbers it gave them, or why it refused. See [Sending into SAP](#sending-into-sap).
- **`types.mts`**: IDoc types. `parseIdocXsd(xsd)` reads an IDoc type's XML schema into its segments (with their parent, how often they occur, and their fields with lengths and descriptions). `checkIdoc(type, idoc)` lists where an IDoc doesn't fit it, and `segmentLayout(type)` gives the field lengths the RFC form needs. See [IDoc types and the editor](#idoc-types-and-the-editor).
- **`fake-sap.mts`**: a stand-in for SAP's two inbound services, for testing the sender without SAP. It numbers the IDocs it takes and can refuse them. It knows nothing of what SAP does with an IDoc after that.
- **`server.mts`**: runs the receiver as a service, set up by environment (the list is at the top of the file). Once ready it prints `IDOC_READY {"idocUrl":…,"controlUrl":…}`, so the app can start it the way it starts the Mock PLC.
- **`certs.mts`**: makes a test CA, a server certificate and a client certificate standing in for SAP's, with openssl. For local use and the tests only.
  - The CA may only vouch for the hosts it was made for (name constraints), and its private key is deleted once both certificates are signed. Trusting it in STRUST therefore can't let it stand in for another server SAP talks to.
  - The private keys are readable by their owner only.

Reading refuses anything that isn't IDoc-XML and says why. It refuses a `DOCTYPE` outright: IDoc-XML never has one, and this rules out entity expansion attacks on the receiver.

## The receiver

### Connecting SAP

1. **SM59:** a type G destination to the receiver's host and port, path prefix `/idoc/<partner>`, for example `/idoc/PWMOCK`. With SSL active and the receiver's CA in STRUST. Either a user and password (`IDOC_USER`, `IDOC_PASSWORD`), or SAP's client certificate: `IDOC_TLS_CA` for the CA that signed it, and `IDOC_TLS_CLIENT_FINGERPRINT` for the certificate itself. The fingerprint matters: without it, every certificate that CA signed would get in. The fingerprint needs the receiver to run on Node (`node idoc/server.mts`): Bun checks the certificate against the CA but cannot read it, so a receiver run by Bun (also the one the app starts) refuses to start with a fingerprint set.
2. **WE21:** an XML HTTP port using that destination, with or without "SOAP Protocol".
3. **WE20:** the partner profile with outbound parameters for the message types, using that port.

The receiver refuses to start in a way that would open it to the network unprotected. Beyond this computer, the IDoc endpoint needs a TLS certificate and a login: a user and password, or SAP's pinned client certificate. The control API needs a token, and runs over HTTPS with the receiver's certificate.

On this computer without a login, the receiver answers only requests addressed to this computer by name (`localhost`, `127.0.0.1`, `::1`). The IDoc endpoint then also takes only XML (`text/xml`, `application/xml` or `application/soap+xml`). So a web page open in a browser can neither read the IDocs nor send a fake one.

### How it answers

Per partner, set through the control API or `idocInbox.reply`:

| Mode     | SAP sees                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accept` | HTTP 200. The default.                                                                                                                                                          |
| `reject` | The given HTTP error (default 500) and message. A SOAP fault for SOAP.                                                                                                          |
| `slow`   | HTTP 200, after the given delay. For testing SAP's timeout. Until the answer has gone out, the IDoc has `answered: false`; if SAP hangs up first, it is marked as not accepted. |

Requests that aren't IDoc-XML get 400 with the reason, and are listed under `GET /failures`.

### Control API

All JSON. With `IDOC_CONTROL_TOKEN` set, every request needs `Authorization: Bearer <token>`, except `GET /health`.

| Request                     | Does                                                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /idocs`                | The IDocs received, oldest first, the `cursor` (the newest `seq`) and the `instance` (new at every start). Filters below.                                               |
| `GET /idocs/<seq>`          | One IDoc.                                                                                                                                                               |
| `GET /idocs/<seq>/raw`      | The request it came in: the bytes as SAP sent them, with their encoding.                                                                                                |
| `DELETE /idocs`             | Clears the inbox. Numbering goes on, so a cursor stays valid.                                                                                                           |
| `GET /replies`              | The partners whose reply isn't `accept`, each with `setBy`: `test` while a running test's reply is in effect, otherwise `person`.                                       |
| `PUT /replies/<partner>`    | Sets a partner's reply, for example `{"mode":"reject","status":503,"message":"Partner down"}`. With `?owner=<id>`, the reply holds only until that owner takes it back. |
| `DELETE /replies/<partner>` | Takes back the reply set without an owner; with `?owner=<id>`, only that owner's.                                                                                       |

A partner gets the newest reply an owner set, otherwise the one set without an owner, otherwise `accept`. Tests use owners, so runs that overlap on a shared receiver don't overwrite each other's replies, or a reply a person set.
| `GET /failures` | The newest 100 requests the receiver refused. |
| `GET /info`, `GET /health` | The IDoc endpoint's address; whether the receiver is up. |

Filters for `GET /idocs`: `partner`, `messageType` (MESTYP), `idocType` (IDOCTYP or CIMTYP), `after` (a `seq`), `limit`.

### In tests

Import `test` from `sap-plugin/idoc` and use `idocInbox`. It reads `IDOC_HUB_URL` (the control API) and `IDOC_HUB_TOKEN`, and skips the test without them. `bun run test:idoc` sets both to the local receiver.

```ts
const { idoc } = await idocInbox.waitFor({ partner: 'PWMOCK', messageType: 'ORDRSP' });
expect(findSegments(idoc, 'E1EDK01')[0].fields.BELNR).toBe(orderNumber);
```

- `waitFor` only sees IDocs received since the test started, so IDocs from earlier tests never match. It waits up to 60 s by default, because SAP may send IDocs from a scheduled job. On timeout it lists what did arrive.
  - If the receiver restarts during the test, it numbers from 1 again. The fixture notices by the new `instance`, and then counts everything the restarted receiver holds.
- `where` narrows by anything in the IDoc, for example a document number in a segment.
- `received(match)` returns what has arrived so far.
- `reply(partner, mode)` sets how the receiver answers, until the test ends. The reply belongs to the test: afterwards, whatever applies without it is back, even if other tests set replies meanwhile.

The inbox is shared by everyone using the receiver. Tests that run in parallel against one receiver should match on something unique to them, such as the document number.

## Sending into SAP

The receiver sends IDocs straight into S/4HANA or EWM, each set when it starts (`server.mts` lists the settings). CPI is not involved: the receiver calls the same service on the SAP system that CPI's IDoc adapter calls. One set of settings per system, `IDOC_S4_*` for S/4HANA and `IDOC_EWM_*` for EWM (here for S/4HANA):

| Setting                               | Means                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `IDOC_S4_URL`                         | The system, `https://host:port`, no path. Without it, nothing goes into that system (see the stand-in).  |
| `IDOC_S4_CLIENT`                      | The client (`sap-client`).                                                                               |
| `IDOC_S4_SERVICE`                     | `soap` (default) or `xml`, see below.                                                                    |
| `IDOC_S4_USER`, `IDOC_S4_PASSWORD`    | A user in SAP, for basic authentication.                                                                 |
| `IDOC_S4_TLS_CERT`, `IDOC_S4_TLS_KEY` | A client certificate SAP maps to a user (mutual TLS), instead of or besides the user.                    |
| `IDOC_S4_TLS_CA`                      | A CA to trust for SAP's server certificate, besides the usual ones.                                      |
| `IDOC_S4_TIMEOUT_MS`                  | How long to wait for SAP's answer (default 60 s).                                                        |
| `IDOC_FAKE_SAP=1`                     | Each system without an address gets a stand-in in the receiver's process. `bun run test:idoc` does this. |

The app's Settings page has the address, client, user and password of both systems ("IDocs into S/4HANA", "IDocs into EWM"); the other settings come from the app's environment or `sap-tests/.env`. The app hands them to the receiver it starts, never to a test run: tests send through the receiver. A run gets them empty, and `playwright.config.ts` drops them after loading `sap-tests/.env`. The app starts the receiver with the stand-ins on, so the Mock IDoc page can send without SAP; `IDOC_FAKE_SAP=0` turns them off. After changing a setting, start the receiver again. The single system of earlier versions (`IDOC_SAP_URL` and the rest) is gone: with any of those set, the receiver refuses to start and names what replaces them.

The two services on the SAP side:

- **`soap`: `/sap/bc/srt/idoc`**, IDoc-XML in a SOAP envelope. This is what CPI's IDoc receiver adapter calls. Register the service with SRTIDOC (or the report `SRT_REGISTER_SERVICE`) and make sure it is active in SICF. SAP answers with the IDoc numbers.
- **`xml`: `/sap/bc/idoc_xml`**, plain IDoc-XML. Active in SICF. Its answer doesn't name the IDoc numbers.

In SAP, the IDocs also need a partner profile (WE20) with inbound parameters for the sender in `SNDPRT`/`SNDPRN` and the message type, and a port matching `SNDPOR` (WE21).

Over `http://` the sender only goes to this computer. A login for SAP needs `IDOC_CONTROL_TOKEN`: otherwise anything on this computer could send IDocs in that user's name. The control API says which kind of login is used, never the login itself.

Control API:

| Request                        | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /send`                   | Sends `{"xml": "<IDoc-XML>"}` or `{"idocs": [...]}` (all of one type) into the system in `to`, `s4` (default) or `ewm`; 409 when that system isn't set, or when the body has `"standInOnly": true` and the system is not a stand-in. Answers with the send: the IDocs as sent, `standIn` (a stand-in took them, not SAP) and `result` (`ok`, `status`, `idocNumbers`, `reason`, SAP's `body`). An IDoc marked outbound (`DIRECT 1`) or anything that isn't IDoc-XML gets 400 and isn't sent. If SAP can't be reached or doesn't answer in time, the send is recorded with status 0. |
| `GET /sent`                    | The newest 200 sends, oldest first; `?after=<seq>` for the newer ones.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `DELETE /sent`                 | Clears the list of sends. Clearing the inbox leaves it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `PUT /fake-sap/<system>/reply` | Only for a system with a stand-in: how it answers, `{"mode":"reject","status":500,"message":"…"}` or `{"mode":"accept"}`. For testing a refusal from SAP.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET /info`                    | Also gives `sap`: per system set (`system`, `title`), the address, client, service, kind of login and whether it is a stand-in (`standIn`). Empty when none is set.                                                                                                                                                                                                                                                                                                                                                                                                                 |

In tests:

```ts
const { result } = await idocSender.send(readFileSync('…/orders05-inbound.xml', 'utf8'));
const [idocNumber] = result.idocNumbers;
// into EWM instead of S/4HANA:
await idocSender.send(idoc, { to: 'ewm' });
// then check the IDoc in SAP (WE02 or BD87: status 53) and the document made from it
```

`send` takes IDoc-XML, one IDoc or several of one type. It fails unless SAP took the IDocs, and when a stand-in took them, except in `bun run test:idoc`: a stand-in's IDoc numbers are made up. With `{ expectOk: false }` it returns SAP's refusal instead, for negative tests. The sends are marked as made by a test on the Mock IDoc page.

## IDoc types and the editor

An IDoc type's structure comes from the XML schema SAP exports for it: in WE60, enter the basic type (and the extension, if there is one), then Documentation → XML Schema. The schemas live in `types/`, one file per type, named after it (`ORDERS05.xsd`; `/PWM/ZORD01` as `_-PWM_-ZORD01.xsd`).

`parseIdocXsd` reads both layouts such a schema comes in: each segment in place with its fields and the segments under it (WE60), or segments that name a type defined elsewhere in the file (schemas from SAP's integration tools). A field's length is the `maxLength` (or `length`) of its type; a field without one has length 0, and its values aren't checked.

| File            | What it is                                                                                                                                                                                                                         |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORDERS05.xsd`  | A WE60 export of `ORDERS05`, unchanged from [daviburg/Sap-Samples](https://github.com/daviburg/Sap-Samples) under the MIT licence (`ORDERS05.LICENSE`). Its SAP release is not stated: an export from your own system replaces it. |
| `ZPWMOCK01.xsd` | Made up: the schema of the made-up type `ZPWMOCK01`, laid out as WE60 writes it. Its lengths are those of `samples/zpwmock01.layout.json`.                                                                                         |

The **IDoc editor** in the app (Mock IDoc → IDoc editor) works on these files:

- **Import a schema (WE60)** saves an exported schema in `types/`, replacing one of the same type. The page sends it compressed, since a schema can be larger than a request.
- **New sample** builds an IDoc of an imported type: the control record, and the segments the type requires. Segments are added only where the type allows them and as often as it allows; a field takes no more characters than its length.
- **Edit** opens a sample of one IDoc. Saving checks it against its type first; where it doesn't fit, the page lists the problems and nothing is saved. A sample is written as indented IDoc-XML with its description as the leading comment, which the sample lists show.
- **Delete** removes a sample.

What the editor writes is checked in like a test: review it in the pull request.

## Samples

Everything in `samples/` is made up. The editor builds and changes them; tests read them with `readFileSync`. Whether a sample goes into SAP or comes from it is `DIRECT` in its control record (2: into SAP).

| File                    | What it is                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `orders05.xml`          | An order confirmation (`ORDRSP`) of the standard type `ORDERS05`, from SAP to the partner `PWMOCK`. Indented.             |
| `orders05-inbound.xml`  | A purchase order (`ORDERS`) of type `ORDERS05` from the partner `PWMOCK` into SAP, as CPI would send it. `DIRECT 2`.      |
| `orders05-soap.xml`     | The same IDoc in a SOAP envelope, compact, with `ü` and `ö` written as character references.                              |
| `zpwmock01.xml`         | A custom type: two IDocs in one document, three segment levels, a namespaced segment, CDATA, a value with leading spaces. |
| `zpwmock01.layout.json` | The field lengths of `ZPWMOCK01`, needed for the RFC form.                                                                |

## Still to check against a real system

These follow SAP's conventions as far as they are documented, but haven't been compared with IDocs from a real system yet:

- **Extended IDocs:** the root element is the extension (`CIMTYP`), not the basic type.
- **Namespaced names:** `/PWM/Z1NOTE` is written `_-PWM_-Z1NOTE` in XML.
- **SOAP envelope:** the exact form an XML HTTP port sends with "SOAP Protocol" ticked. Reading accepts any prefix and an optional header. Writing uses SOAP 1.1 with an empty header.
- **`HLEVEL`:** top-level segments have level `02` in the RFC form.
- **IDoc type schemas:** the WE60 layout is read from a real export of `ORDERS05`, and the three ORDERS05 IDocs of SAP's TechEd exercises fit it. Not seen yet: the schema of an extension, and a schema in the other layout (named types) from a real tool.
- **SAP's answer from `/sap/bc/srt/idoc`:** that it names each IDoc's number in a `DbId` element (CPI passes it on as the header `SapIDocDbId`), and that a refusal is a SOAP fault. The stand-in answers that way. What `/sap/bc/idoc_xml` answers is not known either.
- **The receiver's answers:** that SAP sets status 03 on HTTP 200 whatever the body says, accepts an empty SOAP envelope as the answer to SOAP, and sets an error status on any HTTP error.

A captured IDoc from the RISE dev system settles the first four. Add it to `samples/` once its data is anonymised. The receiver's answers need a test send from SAP to the receiver (WE19, or a business step), with the IDoc statuses checked in WE02. SAP's answer needs one send into the RISE dev system with `IDOC_S4_URL` or `IDOC_EWM_URL` set; keep the answer from the Mock IDoc page (technical view) or `GET /sent`.

## Not built yet

- **Shared storage:** the inbox lives in memory, so it's lost when the receiver stops, and one receiver can't run as several instances.
