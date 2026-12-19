# Regeln für SAP-Tests

Dieses Projekt nutzt Standard-Playwright mit dem SAP-Plugin in sap-plugin/ (Locators aus Playwright-SAP). Tests importieren `test` und `expect` aus sap-plugin (z. B. '../../sap-plugin'), nicht aus '@playwright/test'.
Fiori wird mit dem Recorder des Plugins aufgezeichnet (`bun run record <url>` oder „Record a test“ in der App). Playwright-SAP selbst dient nur noch dem Aufzeichnen von WebGUI: Es ist im Projektstamm als Paket `playwright-sap-recorder` installiert, recorder/codegen.cjs startet es. sap-tests hat keine eigene Installation; alle Skripte laufen im Projektstamm (`bun run …`). Systeme, die sich nicht mit der SAP-Anmeldung anmelden (z. B. Ariba), werden mit dem `codegen` von Standard-Playwright aufgezeichnet. Welche Ordner und welcher Recorder je System, ergibt sich aus systems.json (README, „Adding a system“).
Neue Tests folgen dem Aufbau von tests/_reference/gold-standard.spec.ts.

## Locators in dieser Reihenfolge

1. Fiori/UI5: page.getByRoleUI5(controlType, { eigenschaft: wert }). Mehrere Eigenschaften in einem Aufruf müssen alle zutreffen; so wenige wie nötig angeben, damit das Control eindeutig ist.
   Bestimmen auch mehrere Eigenschaften das Control nicht eindeutig (Zeile einer Liste, gleichlautende Links): page.locateUI5Control({ ... }) mit `bindingPath` oder `ancestor`, so wie der Recorder es schreibt. Aufgezeichnete locateUI5Control-Schritte bleiben, wie sie sind. Ein Selektor mit `bindingPath` braucht immer auch `controlType` (z. B. 'sap.m.ColumnListItem'); ohne scheitert UI5 daran.
   Ein UI5-Locator steht für das Control selbst: eine Zeile (ColumnListItem, StandardListItem) ist die ganze Zeile mit ihrem Text, also funktionieren `.filter({ hasText })` und `toContainText` darauf. Ein Feld (Input, SearchField, SmartField, Filterfeld einer Filterleiste) bleibt das Element, in das getippt wird. Grenze: Spalten, die eine schmale sap.m.Table unter die Zeile umbricht (Pop-in), liegen nicht im Element der Zeile; ihr Text und Controls darin werden über die Zeile nicht gefunden.
   Die UI5-Locators gibt es auch auf einem Locator; sie suchen dann nur darin: `zeile.getByRoleUI5('ObjectNumber')`, ebenso `locateUI5Control`. Das ist der Weg zu einem Control in einer bestimmten Zeile oder einem bestimmten Dialog.
2. WebGUI: page.getByRoleSID(role, { name, pos, sub, wnd }). Für Tabellenzellen und eigene Controls: page.locateSID('<vollständiger SID-Pfad>').
3. Ariba und Nicht-SAP-Seiten: getByRole, getByLabel, getByText.

Auf SAP-Bildschirmen nie CSS-Selektoren, XPath oder generierte IDs. .nth() nur, wenn keine Eigenschaft das Control eindeutig bestimmt.

## Aufbau

- Geschäftsschritte als Bausteine aus blocks/ aufrufen, wenn es einen passenden gibt (Seite „Blocks“, auf Deutsch „Bausteine“, der Test-App): `await createSalesOrderInFiori({ page, sapApi, salesOrder, cleanup }, { soldToParty })`. Ein Baustein (sap-plugin/block.ts) ist ein Schritt im Bericht, mit Namen, Beschreibung, Prozess, System und Kanal, Ein- und Ausgaben als zod-Objekt mit `.describe()` je Feld, und `checkedOn` (SAP-Release) erst, wenn er auf SAP lief. Er sichert, liest das Gespeicherte nach und meldet seine `cleanup`-Schritte selbst an; der Test prüft die Ausgaben (`expect(auftrag.soldToParty).toBe(…)`) oder das Bild, auf dem der Baustein endet. Ein Geschäftsschritt, den mehr als ein Test braucht, wird ein Baustein unter blocks/<prozess>/ (o2c, p2p, r2r), keine Funktion im Test; was nur Locators kapselt, bleibt in helpers/. Name, Ein- und Ausgaben eines Bausteins nicht ändern, ohne die Tests anzupassen, die ihn nutzen. Vorbild: tests/_reference/gold-standard.spec.ts und blocks/o2c/sales-order.ts. tests/_plugin/blocks.spec.ts prüft jeden Baustein (`bun run test:plugin`).
- Hilfsfunktionen aus helpers/ verwenden, wenn es eine passende gibt.
- Anmeldung mit page.SAPLogin und Umgebungsvariablen. Die Systeme, an denen Tests angemeldet starten, und ihre Ordner stehen in systems.json; setup/sign-in.setup.ts meldet sich je Lauf einmal ohne Trace an und speichert die Sitzung. Tests unter tests/fiori (außer demokit), tests/webgui und tests/_reference starten so an SAP angemeldet; page.SAPLogin öffnet dann nur die Adresse. Tests anderer Systeme (z. B. tests/ariba) öffnen nur die Adresse und melden sich nicht selbst an. Ein neues System ist eine Zeile in systems.json und ein Ordner unter tests/.
- Testbenutzer je Rolle (Berechtigungen, Sperren) stehen unter `users` des Systems in systems.json, mit Rollenschlüsseln wie `sales`, nie mit Benutzernamen. Der Test wählt sie über die Rolle: `test.use({ user: { role: 'sales' } })` für die Seite, `await userPage({ role: 'sales', without: true })` für eine zweite Seite als anderer Benutzer; `sapUser` bzw. `.user` nennt Kennung und Benutzernamen. Nur ein Test, der jeden Benutzer durchgeht (Smoke), wählt ihn über seine Kennung: `test.use({ user: { id: 'sales-1' } })`. Kein Test meldet sich selbst an. Vorbild: tests/webgui/authorization-sales-order.spec.ts, für Sperren tests/webgui/lock-sales-order.spec.ts, für Entwürfe in Fiori elements tests/fiori/draft-locked-sales-order.spec.ts (README, „Test users per role“). Ein Test, der einen Beleg in einer Transaktion offen hält, meldet nach dem Löschen des Belegs einen `cleanup`-Schritt an, der die Transaktion verlässt (`runTransaction(page, '')`): Er läuft vor dem Löschen, und einen gesperrten Beleg kann SAP nicht löschen.
- Die Anmeldesprache gehört zum Testbenutzer: Ein Benutzer in systems.json mit `"language": "DE"` meldet sich in dieser Sprache an, und Seiten dieses Benutzers öffnen Adressen des Systems in ihr. Ein Test wählt ihn mit Rolle und Sprache (`test.use({ user: { role: 'sales', language: 'DE' } })`, `userPage({ role: 'sales', language: 'EN' })`); ein Test ohne `language` erhält nie einen solchen Benutzer. Texte, die von der Sprache abhängen, nicht als feste Zeichenfolge prüfen, sondern den Meldungstyp und Werte wie die Belegnummer. Vorbild: tests/webgui/logon-language.spec.ts (README, „Logon language“).
- Passwörter mit `fillSecret(locator, wert)` aus sap-plugin eintippen, nie mit `fill`: `fill` schreibt den Wert in den Bericht und die Laufdaten der Test-App. page.SAPLogin tut das bereits.
- Ein Geschäftsablauf je Test. Nach jedem datenverändernden Schritt prüfen. Nach dem Sichern eines Belegs in der UI das Gespeicherte nachlesen: über die API (z. B. `findSalesOrderByReference`) oder indem der Test den Beleg mit der gelesenen Nummer erneut öffnet (VA03). Eine Erfolgsmeldung zeigt nur, dass SAP ihn angenommen hat.
- Keine Kunden-, Material- oder Belegnummern in den Test schreiben. Belegnummern bleiben Zeichenketten: nie mit `Number()` oder `parseInt` umwandeln, sonst gehen die führenden Nullen verloren. Belege legt der Test selbst an (über die API, z. B. helpers/sales-order.ts) und meldet sie mit `cleanup` zum Löschen an. Stammdaten, die er nicht anlegen kann (gesperrter Kunde, Material ohne Bestand), holt er mit `await testData('<schlüssel>')` aus dem Katalog test-data/catalog.ts. Fehlt ein Eintrag, ihn dort mit Beschreibung ergänzen und in test-data/example.json erfundene Werte eintragen; echte Werte nie einchecken (das Repository ist öffentlich). Lassen sich die Daten über eine Standard-API in SAP finden, erhält der Eintrag zusätzlich `lookup` und eine Funktion in test-data/lookups.ts, die nur liest und sortiert die erste passende nimmt; der Wert aus der Datei geht immer vor (README, „Test data“). Lässt sich über eine Standard-API prüfen, ob ein Wert noch stimmt (Kunde noch gesperrt, Material noch ohne Bestand), erhält der Eintrag eine Prüfung unter demselben Schlüssel in test-data/checks.ts: Sie liest nur und antwortet mit einem Code aus sap-plugin/preflight-problems.ts, nie mit einem Wert. Stimmt der Wert nicht mehr, überspringt die Fixture den Test als „system not ready“ (README, „Is the system ready?“); der Wert in odata/mock/test-data.json muss die Prüfung gegen die Daten des Mocks bestehen.
- `cleanup(label, undo)` hat jeder Test aus sap-plugin, nicht nur mit '../../sap-plugin/odata'. Den Schritt gleich nach dem Anlegen anmelden; bei einem Beleg, der in der UI gesichert wird, schon vor dem Sichern (für Kundenaufträge `deleteByReferenceAfterTest`). Die Schritte laufen auch nach einem Fehler, einer Zeitüberschreitung und „Stop“ in der App, solange die Seite noch offen ist; ein Schritt darf also in der UI stornieren. Was hart abgebrochene Läufe zurücklassen, listet `bun run test:leftovers` (README, „Cleaning up“).
- Tests laufen nebeneinander: die Mock-Suiten immer, gegen SAP mit `SAP_TEST_WORKERS`. Ein Test hängt daher weder von der Reihenfolge noch von Daten eines anderen Tests ab. Eigene Belege mit einer Referenz aus `newReference()` anlegen und über sie finden, nicht als „neuesten Beleg“: keine Zeile einer Liste nach ihrer Stelle öffnen (`.first()`, `.last()`, `rows[0]`), sondern die Zeile mit der Referenz oder Nummer (`.filter({ hasText: referenz })`). Was Tests nebeneinander dennoch teilen (Bestand und Sperren eines Materials, die gespeicherte Sitzung, IDoc-Antworten je Partner), steht im README unter „Running tests in parallel“.
- Keine festen Wartezeiten (waitForTimeout). Auf ein Control oder eine Statusmeldung warten.
- Kein `force: true` an eine Aktion setzen und kein `dispatchEvent` statt einer Aktion: Beide übergehen die Prüfung, ob das Control sichtbar, aktiviert und nicht verdeckt ist, und der Test besteht dann, wo ein Benutzer nicht klicken könnte. Ist ein Control verdeckt oder deaktiviert, auf den Zustand warten, in dem es bedienbar ist (Dialog geschlossen, Busy-Anzeige weg), oder den Fehler melden. Ein `click({ force: true })`, das der Recorder geschrieben hat, bleibt: Es steht an einem Teil eines UI5-Controls, den UI5 als deaktiviert kennzeichnet (`aria-disabled`) und dennoch bedient, etwa einem Tag im Kalender; ohne `force` wartet der Klick bis zur Zeitüberschreitung. Ausgenommen sind auch die Tests des Plugins selbst (tests/_plugin).
- Datums- und Zahlenwerte, die ein Test in SAP eintippt oder auf dem Bild erwartet, mit `page.userFormats()` schreiben (`date('2031-03-17')`, `number(wert, stellen)`, `amount(wert, währung)`), nicht in einem festen Format: SAP zeigt und liest sie im Format, das der Benutzer in SU01 hat (README, „User formats“). Vorbild: tests/webgui/user-formats-sales-order.spec.ts.
- `await page.waitForUI5()` nur vor Abfragen, die nicht selbst warten (Modell lesen, count(), Screenshot). Vor Klicks und `expect` auf Locators ist es unnötig.

## WebGUI

- Transaktionen mit `runTransaction(page, tcode)` aus helpers/webgui.ts starten, Tasten, die das Bild an SAP senden (Enter, F8, Strg+S), mit `pressKey(page, taste)`. Beide warten, bis SAP geantwortet und WebGUI das neue Bild gezeichnet hat. Für einen Klick, der das Bild sendet: `roundTrip(page, () => locator.click())`, wenn danach eine Abfrage folgt, die nicht selbst wartet (count(), Screenshot, `readStatusBar`).
- Meldungen der Statusleiste mit `expectStatusBar(page, typ, text?)` prüfen (S, W, E, A, I). Der Typ kommt aus den Daten der Statusleiste und gilt in jeder Anmeldesprache; den Text nur mit einem festen Teil prüfen. Die Belegnummer aus einer Erfolgsmeldung mit `(await readStatusBar(page)).text` lesen.
- Popups (modale Fenster) mit `popup(page)` (wnd[1]) bzw. `popup(page, 2)`: `toHaveAccessibleName(titel)` prüft den Titel, `toBeHidden()` das Schließen. Buttons und Felder im Popup mit `getByRoleSID(role, { name, wnd: 1 })`.
- ALV-Listen (GuiGridView, z. B. Ergebnislisten von Reports) mit `expectGridRow(page, gridSid, { SPALTE: wert })` prüfen; die Spalten heißen nach ihrem technischen Namen (VBELN, nicht „Verkaufsbeleg“), ein String muss dem ganzen Zelltext entsprechen, ein RegExp darauf passen. `readGrid(page, gridSid)` liefert die gezeichneten Zeilen (`rows[i].values`) und mit `rows[i].cell(spalte)` den Locator einer Zelle zum Klicken. WebGUI zeichnet nur die sichtbaren Zeilen (`totalRows` nennt alle): die Selektion so eng wählen, dass die gesuchte Zeile darunter ist. Table Controls (GuiTableControl) liest `readGrid` nicht; dort Zellen mit `page.locateSID` ansprechen.
- Schlägt ein Test auf einem WebGUI-Bild fehl, hängt sap-plugin `webgui-state` an den Bericht: die Meldung der Statusleiste und die offenen Popups am Ende des Tests.

## UI5-Modell lesen (Fiori)

- `page.ui5BoundData(locator)`: die Einträge, die eine Liste oder Tabelle geladen hat ('rows' als zweites Argument für sap.ui.table).
- `page.ui5ModelProperty(locator, pfad)`: ein Wert aus dem Modell. Pfad mit '/' ab der Wurzel, sonst relativ zum Eintrag, den das Control zeigt.
- `page.ui5HasPendingChanges(locator)`: ob das OData-Modell ungespeicherte Änderungen hält.
- Diese Abfragen wiederholen sich nicht: vorher `page.waitForUI5()` aufrufen. Sie ergänzen die Prüfung der sichtbaren Oberfläche, ersetzen sie aber nicht.

## API-Tests (OData)

- Tests, die SAP-Services aufrufen, importieren `test` und `expect` aus '../../sap-plugin/odata'. Die SAP-Locators bleiben verfügbar.
- Aufrufe nur über die typisierten Clients der Fixtures (z. B. `gwsample`) mit `.execute(sapApi)`. Keine selbst gebauten OData-URLs mit fetch.
- Erzeugte Daten sofort nach dem Anlegen mit `cleanup(label, undo)` zum Löschen anmelden.
- Testdaten bevorzugt über die API anlegen und prüfen, den Geschäftsablauf selbst in der UI.
- Die Clients unter odata/clients nie von Hand ändern und nicht einchecken. Sie werden bei jedem `bun install` (oder mit `bun run odata:generate`) aus odata/metadata erzeugt.
- Neue API-Tests müssen auch gegen den lokalen Mock laufen (`bun run test:api:mock`). Fehlende Testdaten unter odata/mock/data ergänzen; Werte aus dem Katalog, die der Mock kennen soll, in odata/mock/test-data.json, außer für Einträge mit `lookup`: Die findet der Test in den Stammdaten des Mocks (odata/mock/data/API_BUSINESS_PARTNER, API_PRODUCT_SRV).
- Negativfälle: den Aufruf mit `.then(…, (error: unknown) => odataError(error))` auffangen, nicht mit try/catch (einen abgelehnten Teil eines `$batch` mit `odataBatchError(teil)` lesen), und Status, Schweregrad der Meldungen (`details`) und dass nichts gespeichert wurde prüfen. Vorbild: tests/api/sales-order-negative.spec.ts, das denselben Beleg mit gültigen Daten gegenprüft, damit die Ablehnung vom geprüften Wert kommt, und die Meldungsnummer prüft, wenn der Katalogeintrag sie nennt (`message`).
- Was das OData-Protokoll verlangt (Changeset im `$batch` ganz oder gar nicht gesichert, veraltetes ETag → 412, 404 im Fehlerformat von Gateway, leere Ergebnisse von `$filter` und `$expand`, Paging mit `$top` und `$skip`), prüft tests/api/odata-protocol.spec.ts am Dienst GWSAMPLE_BASIC. Ein Test auf eine Änderung liest das Objekt vorher, damit der Client das ETag mitsendet.

## Lagerautomatik (Mock PLC, MFS)

- Tests, die Fördertechnik, Regalbediengeräte oder I-Punkt brauchen, importieren `test` und `expect` aus '../../sap-plugin/mfs'. Die SAP-Locators bleiben verfügbar.
- Abläufe der Automatik nur mit `await mfs.runScenario(name)` (Datei in mfs/scenarios) oder einem im Test geschriebenen Szenario, nicht mit selbst gebauten Aufrufen der Steuer-API. Jeder Szenarioschritt erscheint als Schritt im Bericht.
- Das Ergebnis enthält die HU-Nummern (`result.hus.A`). Damit in EWM prüfen, was aus den HUs wurde (Lagertask quittiert, Bestand im Platz).
- Ohne Mock PLC (MFS_EMULATOR_URL, ggf. MFS_EMULATOR_TOKEN) werden diese Tests übersprungen. Lokal und in CI startet `bun run test:mfs` (MFS_MOCK=1) eine Mock PLC mit simuliertem EWM.
- Szenarien mit `"modes": ["demo"]` laufen nur mit dem simulierten EWM. Gegen ein echtes EWM nur Szenarien mit "ewm" in `modes`.
- Gegen ein echtes EWM braucht jede HU des Szenarios eine Nummer, die EWM kennt: die HU zuerst im Test in EWM anlegen und mit `mfs.runScenario(name, { hus: { A: nummer } })` übergeben. Keine erfundenen HU-Nummern.
- Negativfälle mit `{ expectPass: false }` und dem zurückgegebenen Ergebnis prüfen, nicht mit try/catch.
- Wartet ein Szenario darauf, dass in EWM etwas geschieht (`retrieval-ewm`: die Auslagerung), wird es ohne `await` gestartet (`const run = mfs.runScenario(…)`), der Test handelt in EWM und wartet danach mit `await run`. Ohne dieses `await` endet der Test, bevor das Szenario fertig ist; die Fixture stoppt es dann und lässt den Test fehlschlagen. Beide Zeitgrenzen müssen für das Warten auf EWM reichen, sonst bricht der Test nach 120 s ab: die des Szenarios (`mfs.runScenario(name, { timeout: 540_000 })`, über der Summe der Wartezeiten seiner Schritte (bei `retrieval-ewm` 480 s)) und darüber die des Tests (`test.setTimeout(600_000)`). Schlägt der Test vor `await run` fehl, stoppt die Fixture das Szenario; ein `try … finally` ist dafür nicht nötig. Beispiel in mfs/README.md.

## IDoc-Tests

- Tests, die von SAP gesendete IDocs prüfen oder IDocs an SAP senden, importieren `test` und `expect` aus '../../sap-plugin/idoc'. OData-Fixtures und SAP-Locators bleiben verfügbar.
- Auf das IDoc mit `idocInbox.waitFor({ partner, messageType })` warten, nicht mit festen Wartezeiten. Mit `where` auf etwas Eindeutiges des Tests einschränken, z. B. die Belegnummer aus der Erfolgsmeldung: Der Empfänger wird geteilt.
- Fehlerfälle mit `idocInbox.reply(partner, { mode: 'reject' })` oder `{ mode: 'slow', delayMs }` testen und danach den IDoc-Status in SAP prüfen. Die Antwort gilt nur bis zum Ende des Tests.
- IDocs, die SAP empfangen soll, mit `idocSender.send(xml oder idoc)` senden (wie CPI über HTTPS), nicht mit selbst gebauten Aufrufen. Das Ziel ist S/4HANA; für EWM `{ to: 'ewm' }`. Mit der zurückgegebenen IDoc-Nummer (`result.idocNumbers`) den Status in SAP prüfen (WE02/BD87, Status 53) und den Beleg, der daraus entstand. Negativfälle mit `{ expectOk: false }` und dem Ergebnis prüfen, nicht mit try/catch.
- Neue IDoc-Tests müssen auch gegen den lokalen Empfänger laufen (`bun run test:idoc`).

## Was abgedeckt sein muss

Jeder kritische Geschäftsablauf braucht Tests für diese Fälle. Beim Schreiben eines Tests prüfen, welche Fälle für den Ablauf noch fehlen, und sie melden.

1. Smoke: Anmeldung je Testbenutzer, Launchpad lädt, jede kritische App und Transaktion öffnet ihr erstes Bild. Die kritischen Transaktionen und Apps stehen in smoke.ts, je mit einem Feld bzw. Control ihres ersten Bilds; tests/webgui/smoke.spec.ts und tests/fiori/smoke.spec.ts gehen sie durch. Eine neue kritische Transaktion oder App dort ergänzen.
2. Prozesskette statt Einzelbild: z. B. Auftrag → Lieferung → Warenausgang → Faktura oder Bestellanforderung → Bestellung → Wareneingang → Rechnung. Belegnummer aus der Erfolgsmeldung lesen, den Beleg in der Anzeige öffnen (VA03, ME23N) und Belegfluss und gespeicherte Werte prüfen.
3. Berechtigungen: Ein Benutzer mit der Rolle kann den Schritt ausführen, ein Benutzer ohne sie erhält eine Berechtigungsmeldung. Je Rolle mindestens zwei Testbenutzer.
4. Negativfälle: Pflichtfeld leer, ungültiger Wert, gesperrter Kunde oder Lieferant, Kreditlimit überschritten, Material nicht im Werk angelegt, kein Bestand. Den Meldungstyp prüfen (E/W/S in der WebGUI-Statusleiste, MessageStrip oder MessageBox in Fiori), wenn möglich die Meldungsnummer statt des Texts.
5. Benutzereinstellungen: Datums- und Zahlenformat aus SU01, Währungen mit 0 oder 3 Nachkommastellen (JPY, KWD), Mengeneinheiten, Anmeldesprache.
6. Sperren und Entwürfe: Eine zweite Sitzung auf demselben Objekt erhält "gesperrt durch Benutzer …". In Fiori Elements: Entwurf anlegen, verwerfen, fortsetzen und von einem anderen Benutzer gesperrt; der Hinweis auf ungesicherte Änderungen (`page.ui5HasPendingChanges`).
7. OData: Ein Changeset im `$batch` ist atomar (schlägt eine Operation fehl, wird keine ausgeführt), ein veraltetes ETag liefert 412, Fehlerantworten haben das erwartete Format, `$filter` und `$expand` mit leerem Ergebnis, Paging mit `$top` und `$skip`.
8. Zeitabhängiges: geschlossene Buchungsperiode, Geschäftsjahreswechsel, Fabrikkalender, Gültigkeit von Preisen und Konditionen. Datumswerte im Test ausdrücklich setzen, nicht vom Lauftag abhängen.
9. Asynchrone Schritte: IDoc (tRFC mit SNC oder HTTPS über CPI), Ausgabe (Druck, E-Mail), Workflow-Freigaben, Hintergrundjobs. Auf den Status warten (z. B. IDoc-Status 53, Workitem erledigt).

Die meisten SAP-Belege lassen sich nicht löschen, nur stornieren. `undo` in `cleanup` storniert dann den Beleg (z. B. VF11, MBST, FB08). Solche Tests laufen nur im Testmandanten mit eigenen Nummernkreisen.

## Beim Reparieren eines fehlgeschlagenen Tests

- Zuerst den Trace öffnen und die Ursache nennen, dann Code ändern. Bei WebGUI-Tests zuerst die Anlage `webgui-state` lesen: Eine Fehlermeldung oder ein offenes Popup erklärt den Abbruch oft schon.
- Liegt der Fehler in der Anwendung: melden, den Test nicht ändern.
- SAP-Locators beibehalten. Nicht auf Standard-Locators ausweichen.

## Was der Linter prüft

`bun run lint` schlägt bei diesen Regeln fehl. Die Test-App zeigt verwandte Befunde je Test an, erkennt Passwörter aber etwas anders (siehe tools/oxlint/sap-rules/README.md): Ein Befund kann in nur einem der beiden Werkzeuge erscheinen.

- `waitForTimeout` (feste Wartezeit).
- `test` oder `expect` aus '@playwright/test' in einer Datei unter tests/. Typen und andere Exporte (z. B. `chromium`) sind erlaubt.
- `fill`, `type` oder `pressSequentially` auf einem Passwortfeld oder mit einem Passwort als Wert (`sap/no-secret-fill`), auch als `page.fill(selektor, wert)`.
- Ein in den Code geschriebenes Passwort bei `fillSecret` oder `page.SAPLogin`, auch über eine Konstante (`sap/no-literal-secret`).

Die beiden Passwortregeln erkennen Passwörter am Namen (Beschriftung des Felds, Name der Variable). Ein Passwortfeld mit anderem Namen erkennen sie nicht, und ein Feld, das nur „Password“ im Namen trägt (z. B. „Password policy“), halten sie für eines; dann die Zeile mit `// oxlint-disable-next-line sap/no-secret-fill -- <Grund>` ausnehmen. Außerdem gilt: `fillSecret` selbst prüft beim Lauf, dass das Feld ein Passwortfeld ist. Alle anderen Regeln dieser Datei prüft der Linter nicht; einige davon meldet die Qualitätsprüfung der Test-App (nächster Abschnitt).

## Was die Qualitätsprüfung der Test-App meldet

Die Seite Tests zeigt je Test, was die Qualitätsprüfung der Test-App (src/lib/server/spec-parser.ts) im Code findet; ein Lauf scheitert daran nicht. Zu den Regeln oben gehören diese Befunde:

- auf SAP-Bildschirmen (tests/fiori, tests/webgui) eine SAP-Nummer (mit führenden Nullen ab sieben Stellen oder zehnstellig), die der Test eintippt, in einer Adresse öffnet oder in einem Locator sucht, auch im Locator einer Prüfung; der erwartete Wert einer Prüfung zählt nicht (`literal-number`);
- auf SAP-Bildschirmen eine Zeile einer Liste, die nach ihrer Stelle geöffnet wird: `.first()` oder `.last()` auf allen Zeilen (`getByRoleUI5('ColumnListItem')`, `getByRole('row')` ohne `.filter`, Text oder Namen) oder `rows[0]` (`latest-row`);
- auf SAP-Bildschirmen ein Sichern (Klick auf Save, Post, Submit, Sichern, Speichern, Buchen), nach dem weder die API noch eine Adresse oder Transaktion das Gespeicherte nachliest (`read-back`); Tests einer öffentlichen Seite, die sie mit ihrer Adresse öffnen (UI5-Demos), sind ausgenommen;
- in jedem Test eine Belegnummer, die mit `Number()`, `parseInt` oder `parseFloat` (auch `Number.parseInt`) umgewandelt wird (`number-as-number`).

## KI-Rollen (Planner, Generator, Healer)

- Die drei Rollen liegen in .claude/agents/playwright-test-*.md (aus `playwright init-agents` erzeugt und um diese Regeln ergänzt). Sie arbeiten über den MCP-Server playwright-test aus .mcp.json.
- Pläne der Rolle Planner liegen in specs/. Eine Person prüft den Plan, bevor daraus Code entsteht.
- Startpunkt der Rollen ist tests/_agents/seed.spec.ts (leere Seite) oder tests/_agents/seed-signed-in.spec.ts (als Projekt die id des Systems aus systems.json, z. B. sap: startet mit dessen Sitzung aus setup/sign-in.setup.ts). Beide importieren aus sap-plugin, damit die SAP-Locators im Browser der Rollen funktionieren.
- Die Rolle Healer führt eigene Korrekturen nicht zusammen. Jeder von der KI geschriebene oder reparierte Test wird von einer Person geprüft; dabei kontrollieren, dass keine Prüfung entfernt oder gelockert wurde.

## Kennzeichnung

- Deckt ein Test einen Schritt eines aus Signavio importierten Prozesses ab, nennt er ihn in seinen Details: `test('…', { annotation: { type: 'signavio', description: '<Modell-ID>#<BPMN-ID des Schritts>' } }, async …)`. Die Zeile liefert „Copy link“ am Schritt auf der Seite „Processes from Signavio“. Die Beschreibung steht als Text in der Datei (keine Funktion, keine importierte Konstante), sonst kann die Test-App sie nicht lesen. IDs nie raten: fehlt die Angabe, den Test ohne Verknüpfung lassen.

- Ein Test, der auf einem geschützten System (Vorproduktion: ein Ziel mit `protected` in systems.json) auch nach Bestätigung nie laufen darf, trägt das Tag `@destructive`: `test('…', { tag: '@destructive' }, async …)`, für einen ganzen Block am `test.describe`. Das gilt für alles, was sich nicht zurücknehmen lässt oder viele Daten ändert: Buchungen ohne Storno, Periodenabschluss und -öffnung, Massenänderungen, Löschläufe, Änderungen am Customizing. Ein Lauf auf einem geschützten Ziel lässt solche Tests aus, auch von Hand mit `SAP_TEST_TARGET` (README, „Tests that never run on a protected target“). Das Tag steht als Text in der Datei, sonst kann die Test-App es nicht lesen. Im Zweifel setzen; nie entfernen, damit ein Test auf der Vorproduktion läuft.
- Testsets (gespeicherte Auswahlen wie „Smoke“) stehen in test-sets.json; die App legt sie an und ändert sie (Seite „Test sets“). Eine Regel nennt Tests über Tag, Ordner, Datei, verknüpften Prozess, Text im Namen oder einen einzelnen Test über seinen Schlüssel (Datei und Titel). Ein umbenannter oder verschobener Test fällt aus den Sets, die ihn so nennen, und die App zeigt die Regel als ohne Treffer: Beim Umbenennen die Sets in test-sets.json mit anpassen. Wer die Datei von Hand ändert, schreibt sie so, wie die App sie schreibt (`JSON.stringify(…, null, '\t')`); `bun run pregate` prüft Inhalt und Form.

- Neue Tests erhalten den Kommentar "// KI-generiert, geprüft von: <Name>".
- Aus UFT übersetzte Tests (Seite „Move from UFT“) tragen stattdessen "// Aus UFT übersetzt, geprüft von: <Name>". Schreibt eine KI darin Schritte (Zeilen `// TODO UFT`), kommt der Kommentar "// KI-generiert, geprüft von: <Name>" dazu.
