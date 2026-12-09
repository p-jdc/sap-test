// Die Texte der App auf Deutsch. Angesprochen wird mit „du“. Fehlt ein Text, zeigt die App ihn auf
// Englisch, und catalogue.test.ts nennt ihn.
import type { Catalogue, Translation } from './catalogue.js';
import { cap, prepDe, quoteDe, targetDe, valueDe, type Target, type Value } from './grammar.js';

/** Eine Zahl mit deutschem Dezimalkomma: 1,5. */
const num = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 });
const nom = (t: Target) => targetDe(t, 'nom');
const acc = (t: Target) => targetDe(t, 'acc');
const Nom = (t: Target) => cap(nom(t));

/** Playwright's names for what a test leaves behind. */
const ATTACHMENTS: Record<string, string> = {
	screenshot: 'Screenshot',
	video: 'Video',
	trace: 'Trace'
};

export const de: Translation<Catalogue> = {
	common: {
		counts: (n) => `${n.passed} bestanden · ${n.failed} fehlgeschlagen · ${n.skipped} übersprungen`,
		countsMarked: '{passed} bestanden · {failed} fehlgeschlagen · {skipped} übersprungen',
		underSecond: 'unter einer Sekunde',
		underSecondCap: 'Unter einer Sekunde',
		save: 'Sichern',
		cancel: 'Abbrechen',
		refresh: 'Aktualisieren',
		test: 'Test',
		tests: 'Tests',
		result: 'Ergebnis',
		took: 'Dauer',
		duration: 'Dauer',
		lastResult: 'Letztes Ergebnis',
		showError: 'Fehlermeldung anzeigen',
		notFinished: 'Dieser Test wurde nicht erfolgreich beendet.',
		stoppedAt: (step) => `Der Test hielt bei diesem Schritt an: ${step}`,
		resultGone: 'Dieses Ergebnis gibt es nicht mehr',
		seeAllResults: 'Alle Ergebnisse anzeigen',
		allTests: 'alle Tests',
		playwrightResult: 'Playwright-Ergebnis',
		playwrightResultTitle: 'Dieser Testfall im HTML-Bericht von Playwright',
		line: (line) => `Zeile ${line}: `
	},

	status: {
		passed: 'Bestanden',
		failed: 'Fehlgeschlagen',
		timedOut: 'Zu lange gedauert',
		error: 'Konnte nicht laufen',
		interrupted: 'Gestoppt',
		running: 'Läuft',
		skipped: 'Übersprungen',
		pending: 'Wartet',
		notRun: 'Noch nicht ausgeführt'
	},

	format: {
		ms: (ms) => `${ms} ms`,
		seconds: (s) => `${s} s`,
		minutes: (min, s) => `${min} min ${s} s`,
		allTests: 'Alle Tests',
		folder: (name) => `Tests in ${name}`,
		testsIn: (count, file) => `${count === 1 ? 'Ein Test' : `${count} Tests`} in ${file}`,
		surface: {
			fiori: 'Fiori / UI5',
			webgui: 'SAP WebGUI',
			api: 'SAP-Services (API)',
			demo: 'Demo',
			other: 'Sonstige'
		}
	},

	shell: {
		subtitle: 'SAP-Tests ausführen und prüfen',
		menu: 'Menü ein- oder ausblenden',
		showBrowser: 'Browser anzeigen',
		showBrowserHint: 'Beim Testlauf ein Browserfenster öffnen, damit du zusehen kannst',
		technical: 'Technische Details',
		technicalHint: 'Auch Dateinamen, Code und Protokolle anzeigen',
		language: 'Sprache',
		signOut: (name, admin) => `Abmelden: ${name}${admin ? ' (Admin)' : ''}`,
		pageTitle: (page) => `${page} · SAP Test Lab`
	},

	nav: {
		home: 'Start',
		tests: 'Tests',
		runs: 'Ergebnisse',
		processes: 'Prozesse',
		recorder: 'Test aufzeichnen',
		import: 'Tests übernehmen',
		octane: 'Aus Octane importieren',
		uft: 'Von UFT umziehen',
		signavio: 'Prozesse aus Signavio',
		tools: 'Werkzeuge',
		mfs: 'Mock PLC',
		idoc: 'Mock IDoc',
		odata: 'Mock OData',
		settings: 'Einstellungen'
	},

	home: {
		title: 'Start',
		runAll: 'Alle Tests ausführen',
		runAllHint: 'Führt die Tests deiner SAP-Systeme aus. Die Demo hat einen eigenen Knopf.',
		runEverything: 'Alles ausführen',
		runEverythingHint:
			'Führt auch die Demo und die Tests des Plugins, der Mocks und des Recorders aus',
		demo: 'Demo ausprobieren',
		running: 'Gerade laufen Tests.',
		watch: 'Fortschritt ansehen',
		systemsError:
			'Die Liste der Systeme, bei denen sich die Tests anmelden, kann nicht gelesen werden. Bis sie korrigiert ist, kann kein Test laufen.',
		startTitle: 'Erste Schritte',
		startSubtitle:
			'Ein Test klickt sich durch SAP wie ein Mensch und prüft, dass alles funktioniert.',
		demoText:
			'Drei Beispieltests, die kein SAP-System brauchen. Einer schlägt absichtlich fehl, damit du siehst, wie ein Problem aussieht.',
		demoAgain: 'Noch einmal ausführen',
		sapTitle: 'Verbinde dein SAP-Testsystem',
		sapText:
			'Gib einmal seine Adresse und einen Testbenutzer ein. Bis dahin werden Tests übersprungen, die SAP brauchen.',
		change: 'Ändern',
		openSettings: 'Einstellungen öffnen',
		askConnect: 'Bitte einen Admin, es zu verbinden.',
		recordTitle: 'Nimm deinen eigenen Test auf',
		recordText:
			'Klicke dich einmal durch eine Aufgabe in SAP; die App speichert deine Schritte als Test, den du wiederholen kannst.',
		record: 'Test aufzeichnen',
		setupTitle: 'Einrichtung',
		setupSubtitle: 'Was die Tests zum Laufen brauchen',
		testTools: 'Testwerkzeuge',
		ready: 'Bereit',
		notInstalled: 'Nicht installiert',
		notSetUp: 'Nicht eingerichtet',
		optional: '(optional)',
		toolsMissing:
			'Bitte die Person, die diese App installiert hat, die Einrichtung erneut auszuführen.',
		changeConnection: 'Verbindung ändern',
		setUpConnection: 'Verbindung einrichten',
		askConnection: 'Bitte einen Admin, die Verbindung einzurichten.',
		playwright: (version, plugin) =>
			`Playwright ${version}${plugin ? ' mit SAP-Plugin' : ', SAP-Plugin fehlt'}`,
		playwrightMissing: 'Playwright nicht installiert',
		recorder: (version) => `Recorder: Playwright-SAP ${version}`,
		recorderMissing: 'Recorder nicht installiert',
		node: (version) => `Node ${version ?? 'unbekannt'}`,
		envFound: '.env gefunden',
		noEnv: 'keine .env',
		settingsWhere:
			'Festgelegt unter Einstellungen (Anmeldedatenspeicher des Systems) oder in sap-tests/.env. Die Werte erreichen nie den Browser.',
		yourTests: 'Deine Tests',
		testsInFiles: (tests, files) => `${tests} Tests in ${files} Dateien`,
		testCount: (tests) => `${tests} Tests`,
		warnings: (n) =>
			n === 0
				? 'Keine Qualitätswarnungen'
				: `${n} ${n === 1 ? 'Qualitätswarnung' : 'Qualitätswarnungen'}`,
		warningsText:
			'Qualitätswarnungen zeigen auf Schritte, die anfällig geschrieben sind, oder auf Tests, die noch niemand freigegeben hat. Die Tests laufen trotzdem.',
		seeAll: 'Alle Tests anzeigen',
		latestTitle: 'Letztes Ergebnis',
		nothingYet: 'Bisher ist nichts gelaufen',
		took: (duration) => `Dauer: ${duration}`,
		stillRunning: 'Läuft noch…',
		skippedNeedSap: 'Übersprungene Tests brauchen die SAP-Verbindung.',
		openResult: 'Dieses Ergebnis öffnen',
		startWithDemo: 'Beginne mit „Demo ausprobieren“, um zu sehen, wie ein Testlauf aussieht.',
		reliability: (stable, total, target, technical) =>
			`Zuverlässigkeit: ${stable} von ${total} Tests ${target}-mal in Folge bestanden${technical ? ' (Leitfaden §4.8)' : ''}`,
		reliabilityText: (target) =>
			`Ein Test gilt als zuverlässig, sobald er ${target}-mal in Folge bestanden hat. Jeder Punkt ist ein Lauf, der älteste zuerst: grün bestanden, rot fehlgeschlagen. Klicke auf einen Punkt, um den Lauf zu öffnen.`,
		passesInARow: 'In Folge bestanden',
		history: 'Verlauf',
		streak: (n, target) => `${n} von ${target}`,
		noneFinished:
			'Bisher ist nichts fertig gelaufen. Tests, die wegen der fehlenden SAP-Verbindung übersprungen wurden, zählen nicht.'
	},

	tests: {
		title: 'Tests',
		filter: 'Nach System filtern',
		all: 'Alle',
		search: 'Tests suchen',
		searchName: 'Tests nach Namen suchen',
		lookForNew: 'Nach neuen Tests suchen',
		noMatch: (q) => `Kein Test passt zu „${q}“`,
		searchLooks: (group) =>
			group === undefined
				? 'Die Suche durchsucht die Namen der Tests.'
				: `Die Suche durchsucht die Namen der Tests in ${group}.`,
		showAll: 'Alle Tests anzeigen',
		noTests: 'Hier gibt es keine Tests',
		getStarted: (technical) =>
			technical
				? '{record}, um loszulegen, oder lege eine Spec unter sap-tests/tests an.'
				: '{record}, um loszulegen.',
		record: 'Zeichne einen Test auf',
		runFile: (n) => (n === 1 ? 'Diesen Test ausführen' : `Diese ${n} Tests ausführen`),
		parseError: (error) =>
			`Dieser Test konnte nicht gelesen werden und wird deshalb nicht aufgeführt. Jemand, der die Tests schreibt, muss ihn korrigieren${error === undefined ? '.' : `: ${error}`}`,
		lineOf: (line, dynamic) => `Zeile ${line}${dynamic ? ' · Titel wird beim Lauf erzeugt' : ''}`,
		steps: 'Schritte',
		quality: 'Qualitätsprüfung',
		actions: 'Aktionen',
		noIssues: 'Keine Befunde',
		viewSteps: 'Schritte ansehen',
		run: 'Ausführen',
		hidden: (n) =>
			n === 1
				? '1 Datei mit Tests der eigenen Werkzeuge der App wird nicht aufgeführt. „Technische Details“ in der oberen Leiste zeigt sie.'
				: `${n} Dateien mit Tests der eigenen Werkzeuge der App werden nicht aufgeführt. „Technische Details“ in der oberen Leiste zeigt sie.`
	},

	runs: {
		title: 'Ergebnisse',
		nothingYet: 'Bisher ist nichts gelaufen',
		empty: 'Starte Tests auf der {home} oder der {tests}; danach steht hier jeder Lauf.',
		homePage: 'Startseite',
		testsPage: 'Seite „Tests“',
		run: 'Lauf',
		tests: 'Tests',
		whatRan: 'Was lief',
		showing: (shown, total) => `${shown} von ${total} Ergebnissen angezeigt`,
		older: 'Ältere Ergebnisse anzeigen'
	},

	run: {
		from: (when) => `Lauf vom ${when}`,
		rename: (named) => (named ? 'Namen ändern' : 'Diesen Lauf benennen'),
		stop: 'Stoppen',
		again: 'Erneut ausführen',
		summary: 'Zusammenfassung zum Drucken',
		playwrightReport: 'Playwright-Bericht',
		fullReport: 'Vollständiger Bericht',
		name: 'Name',
		namePlaceholder: 'Zum Beispiel: Regressionstest vor dem Dezember-Transport',
		note: 'Notiz',
		notePlaceholder: 'Was die Person wissen sollte, der du das übergibst',
		detailsRemoved:
			'Dieser Lauf ist älter, deshalb wurden die Schritte und Fehlermeldungen seiner Tests entfernt, um Platz zu sparen. Welche Tests bestanden haben und welche fehlgeschlagen sind, bleibt erhalten.',
		artifactsRemoved:
			'Bericht, Screenshots, Videos und Traces dieses Laufs wurden entfernt, um Platz zu sparen. Seine Ergebnisse bleiben erhalten.',
		progress: 'Fortschritt',
		progressValue: (done, total) => `${done} von ${total} Tests`,
		exit: (code) => ` · Exit-Code ${code}`,
		expectedFailure: (technical) =>
			technical ? 'wie erwartet fehlgeschlagen (test.fail)' : 'wie erwartet fehlgeschlagen',
		signOutText:
			'Beendet die SAP-Sitzung, die die Tests dieses Laufs benutzt haben, und löscht die gespeicherte Sitzung. So kann nichts, was ein fehlgeschlagener Test aufgezeichnet hat, zum Anmelden benutzt werden.',
		signInText:
			'Meldet sich einmal für die Tests dieses Laufs an, die angemeldet starten. Dieser Schritt läuft ohne Trace und Video, damit das Passwort nicht in die Aufzeichnungen des Laufs gelangt.',
		viewSteps: 'Schritte ansehen',
		inFullReport: 'Dieser Test im vollständigen Bericht',
		traceTitle: 'Öffnet den Trace Viewer von Playwright',
		replayTechnical: 'Schritt für Schritt abspielen (Trace Viewer)',
		replay: 'Test abspielen',
		runTestAgain: 'Diesen Test erneut ausführen',
		reportProblem: 'Problem melden',
		copied:
			'Der Text unten ist kopiert. Füge ihn in ein Ticket oder eine Nachricht an die Entwicklung ein.',
		copyIt: 'Kopiere den Text unten in ein Ticket oder eine Nachricht an die Entwicklung.',
		setupSkipped: (system) =>
			`Die Anmeldung wurde ausgelassen, weil die Verbindung zu ${system} nicht eingerichtet ist; die Tests, die sie brauchen, wurden ebenfalls übersprungen.`,
		setItUp: 'In den Einstellungen einrichten',
		askSetUp: 'Ein Admin dieser App kann das in den Einstellungen einrichten.',
		signOutFailed:
			'Die Abmeldung wurde nicht abgeschlossen. Die Tests sind gelaufen und ihre Ergebnisse gelten; die SAP-Sitzung endet nach der Zeitgrenze des Systems.',
		signInFailed: (picture) =>
			picture
				? 'Die Anmeldung ist fehlgeschlagen, deshalb liefen die Tests nicht, die sie brauchen. Prüfe Benutzer und Passwort in den {settings}; das Bild unten zeigt den Bildschirm in diesem Moment.'
				: 'Die Anmeldung ist fehlgeschlagen, deshalb liefen die Tests nicht, die sie brauchen. Prüfe Benutzer und Passwort in den {settings}.',
		settings: 'Einstellungen',
		whereStopped: (picture) =>
			picture
				? '„Schritte ansehen“ zeigt, wo der Test anhielt, und das Bild unten zeigt den Bildschirm in diesem Moment.'
				: '„Schritte ansehen“ zeigt, wo der Test anhielt.',
		timeline: 'Zeitleiste der Schritte',
		attachment: (name, title) => `${ATTACHMENTS[name] ?? name} von ${title}`,
		download: (name) => `${ATTACHMENTS[name] ?? name} herunterladen`,
		log: 'Technisches Protokoll'
	},

	summary: {
		back: 'Zurück zum Ergebnis',
		print: 'Drucken oder als PDF sichern',
		started: 'Gestartet',
		whatRan: 'Was lief',
		testedOn: 'Getestet auf',
		notFinal: 'Dieser Lauf ist noch nicht beendet; die Ergebnisse unten sind noch nicht endgültig.',
		signingIn: 'Anmeldung',
		expectedFailure: ' (wie erwartet fehlgeschlagen)',
		signInFailed:
			'Die Anmeldung ist fehlgeschlagen, deshalb liefen die Tests nicht, die sie brauchen.',
		screen: (title) => `Der Bildschirm, als ${title} anhielt`,
		detailsRemoved:
			'Dieser Lauf ist älter: Die Schritte und Fehlermeldungen seiner Tests wurden entfernt, um Platz zu sparen.',
		made: (when) => `SAP Test Lab · Zusammenfassung erstellt am ${when}`
	},

	flow: {
		gone: 'Diesen Test gibt es nicht mehr',
		back: 'Zurück zu allen Tests',
		subtitle: (withRun) =>
			withRun
				? 'Was dieser Test tut, Schritt für Schritt von oben nach unten, und wie jeder Schritt lief'
				: 'Was dieser Test tut, Schritt für Schritt von oben nach unten',
		generatedTitle: 'erzeugter Titel',
		showRun: 'Lauf anzeigen vom',
		live: '● live',
		runThis: 'Diesen Test ausführen',
		detailsRemoved:
			'Der gewählte Lauf ist älter, deshalb wurde entfernt, wie jeder Schritt lief, um Platz zu sparen. Das Ergebnis des Tests bleibt erhalten. Wähle einen neueren Lauf oder klicke auf „Diesen Test ausführen“.',
		notInRun:
			'Dieser Test war nicht Teil des gewählten Laufs, deshalb zeigen die Schritte keine Ergebnisse. Wähle einen anderen Lauf oder klicke auf „Diesen Test ausführen“.',
		retry: (n) => ` · Wiederholung ${n}`,
		openRun: 'Ganzen Lauf öffnen',
		stoppedRed:
			'Der Test hielt bei dem rot markierten Schritt an. Die Schritte danach wurden nicht erreicht.',
		screen: 'Der Bildschirm, als der Test anhielt',
		replay: 'Schritt für Schritt abspielen',
		screenshot: 'Screenshot',
		hookStep: 'Dieser Schritt läuft vor jedem Test dieser Gruppe.',
		notReached: 'Nicht erreicht',
		tookStep: (duration) => `Dauer: ${duration}`,
		runToSee: 'Führe den Test aus, um zu sehen, wie dieser Schritt läuft.',
		kind: 'Art',
		locator: 'Locator',
		via: (helper) => ` über helpers/${helper}`,
		value: 'Wert',
		lines: 'Zeilen',
		calls: 'Playwright-Aufrufe',
		clickTechnical:
			'Klicke auf einen Schritt, um seinen Locator, die Befunde der Regeln und die Playwright-Aufrufe zu sehen.',
		click: 'Klicke auf einen Schritt, um zu sehen, was er tut und wie er lief.',
		quality: (counts, what) => `Qualitätsprüfung: ${counts}, an den Schritten markiert. ${what}`,
		end: (status) => (status ? `Test: ${status}` : 'Ende'),
		beforeEvery: 'Vor jedem Test',
		stepRunning: 'läuft…',
		stepFailed: 'Fehlgeschlagen',
		stepDone: 'Erledigt',
		stepNotReached: 'nicht erreicht'
	},

	history: {
		label: 'Verlauf der Läufe, vom ältesten zum neuesten',
		dot: (status) => `${status} – diesen Lauf öffnen`,
		dotLabel: (id, status) => `Lauf ${id}: ${status}`
	},

	settingsLink: {
		open: 'Einstellungen öffnen',
		ask: 'Bitte einen Admin, das einzurichten.'
	},

	reviews: {
		title: 'Warten auf ein Review',
		subtitle:
			'Tests, die ein KI-Assistent geschrieben oder repariert hat. Sie laufen erst, wenn jemand, der Testcode liest, sie gelesen hat; alle anderen Tests laufen.',
		nobodyAsked: 'Bisher hat niemand um ein Review gebeten.',
		note: 'Um den Code zu lesen, muss „Technische Details“ an sein. Wenn du keinen Code liest, öffne ihn und bitte um ein Review: Dann erscheint er hier für deine Kolleginnen und Kollegen.',
		asked: (by, when) =>
			by
				? `${by} hat am ${when} um ein Review gebeten.`
				: `Am ${when} wurde um ein Review gebeten.`,
		generated: (plan) => `Tests, die die KI aus dem Plan ${plan} geschrieben hat`,
		repair: (title) => `Die Reparatur des Healers an „${title}“`
	},

	quality: {
		title: 'Qualitätsprüfung',
		help: 'Was die Qualitätsprüfung bedeutet',
		intro:
			'Die App liest, wie jeder Test geschrieben ist, und sucht nach Gewohnheiten, durch die Tests brechen oder wenig beweisen. Sie sagt nichts über SAP und nichts darüber, ob der Test bestanden hat.',
		label: { error: 'Problem', warning: 'Warnung', info: 'Tipp' },
		what: {
			error:
				'Der Test bricht wahrscheinlich, oder er besteht, ohne etwas zu beweisen. Gib ihn an die Person weiter, die den Test pflegt, bevor du dich auf sein Ergebnis verlässt.',
			warning:
				'Der Test funktioniert, aber etwas darin macht später gern Ärger. Du kannst ihn ausführen; erwähne es bei der Person, die den Test pflegt.',
			info: 'Ein Vorschlag, der den Test robuster machen würde. Du kannst ihn ignorieren.'
		},
		none: 'Die Prüfung hat nichts zu verbessern gefunden.',
		noIssues: 'Keine Befunde',
		lead: {
			error: 'Problem für die Person, die diesen Test pflegt',
			warning: 'Warnung für die Person, die diesen Test pflegt; du kannst ihn trotzdem ausführen',
			info: 'Tipp für die Person, die diesen Test pflegt; du kannst ihn ignorieren'
		},
		count: (level, n) => {
			const [one, many] = {
				error: ['Problem', 'Probleme'],
				warning: ['Warnung', 'Warnungen'],
				info: ['Tipp', 'Tipps']
			}[level] ?? [level, level];
			return `${n} ${n === 1 ? one : many}`;
		}
	},

	skip: {
		system: (system) =>
			`Dieser Test lief nicht, weil die Verbindung zu ${system} nicht eingerichtet ist.`,
		settings: (settings) =>
			`Dieser Test lief nicht, weil eine Einstellung fehlt, die er braucht: ${settings}.`,
		signIn: (system) =>
			system
				? `Dieser Test lief nicht, weil die Anmeldung bei ${system} fehlgeschlagen ist.`
				: 'Dieser Test lief nicht, weil die Anmeldung fehlgeschlagen ist.',
		notReady:
			'Dieser Test ist als „noch nicht fertig“ markiert und lief deshalb nicht. Ein Test, der aus einem anderen Werkzeug übernommen wurde, bleibt so, bis seine Schritte ausgefüllt sind.',
		testData: (entry) =>
			`Dieser Test lief nicht, weil in den Testdaten für dieses System ${entry ? `„${entry}“ fehlt` : 'ein Wert fehlt, den er braucht'}. Gib das an die Person weiter, die die Tests pflegt.`,
		mockPlc: 'Dieser Test lief nicht, weil für ihn keine Mock PLC lief.',
		other: (reason) => `Dieser Test wurde übersprungen. Der Grund, den der Test angibt: ${reason}`,
		likelySystem: (system) =>
			`Dieser Test wurde übersprungen. Der Lauf hat nicht festgehalten, warum; die Verbindung zu ${system} ist gerade nicht eingerichtet, das ist wahrscheinlich der Grund.`,
		unknown: 'Dieser Test wurde übersprungen, und der Lauf hat nicht festgehalten, warum.'
	},

	handover: {
		runFrom: (when) => `Lauf vom ${when}`,
		problem: (title) => `Problem im Test „${title}“`,
		result: 'Ergebnis',
		what: 'Was passiert ist',
		step: 'Schritt',
		system: 'System',
		when: 'Wann',
		run: 'Lauf',
		page: 'Ergebnisseite',
		developer: 'Für die Entwicklung',
		test: 'Test',
		error: 'Fehlermeldung'
	},

	step: {
		demoPage: 'Öffne die eingebaute Demoseite',
		reload: 'Lade die Seite neu',
		back: 'Gehe eine Seite zurück',
		forward: 'Gehe eine Seite vor',
		openAny: 'Öffne eine Seite',
		openHost: (host) => `Öffne ${host}`,
		openValue: (v: Value) => `Öffne ${valueDe(v, 'acc')}`,
		waitSeconds: (seconds) => `Warte ${num(seconds)} ${seconds === 1 ? 'Sekunde' : 'Sekunden'}`,
		waitReady: 'Warte, bis die Seite bereit ist',
		click: (t) => `Klicke auf ${acc(t)}`,
		dblclick: (t) => `Doppelklicke auf ${acc(t)}`,
		fill: (v, t) => `Gib ${valueDe(v, 'acc')} ${prepDe('in', t, 'acc')} ein`,
		clear: (t) => `Leere ${acc(t)}`,
		check: (t) => `Hake ${acc(t)} an`,
		uncheck: (t) => `Entferne den Haken ${prepDe('bei', t, 'dat')}`,
		choose: (v, t) => `Wähle ${valueDe(v, 'acc')} ${prepDe('in', t, 'dat')} aus`,
		hover: (t) => `Zeige mit der Maus auf ${acc(t)}`,
		focus: (t) => `Gehe ${prepDe('zu', t, 'dat')}`,
		blur: (t) => `Verlasse ${acc(t)}`,
		upload: (t) => `Lade eine Datei ${prepDe('in', t, 'acc')} hoch`,
		drag: (t) => `Ziehe ${acc(t)}`,
		press: (key) => (key ? `Drücke die Taste ${key}` : 'Drücke eine Taste'),
		type: (v) => `Tippe ${valueDe(v, 'acc')}`,
		action: (action, t) => `${cap(action)}: ${nom(t)}`,
		url: (negated) =>
			negated
				? 'Prüfe, dass sich die richtige Seite nicht geöffnet hat'
				: 'Prüfe, dass sich die richtige Seite geöffnet hat',
		pageTitle: (v, negated) =>
			`Prüfe, dass der Seitentitel ${negated ? 'nicht ' : ''}${valueDe(v, 'nom')} ist`,
		states: {
			toBeVisible: ['angezeigt wird', 'nicht angezeigt wird'],
			toBeHidden: ['nicht angezeigt wird', 'angezeigt wird'],
			toBeAttached: ['vorhanden ist', 'nicht vorhanden ist'],
			toBeEnabled: ['bedienbar ist', 'nicht bedienbar ist'],
			toBeDisabled: ['nicht bedienbar ist', 'bedienbar ist'],
			toBeEditable: ['bearbeitbar ist', 'nicht bearbeitbar ist'],
			toBeChecked: ['angehakt ist', 'nicht angehakt ist'],
			toBeFocused: ['ausgewählt ist', 'nicht ausgewählt ist'],
			toBeEmpty: ['leer ist', 'nicht leer ist']
		},
		state: (t, state) => `Prüfe, dass ${nom(t)} ${state}`,
		says: (t, v, negated) =>
			`Prüfe, dass ${nom(t)} ${valueDe(v, 'acc')} ${negated ? 'nicht anzeigt' : 'anzeigt'}`,
		contains: (t, v, negated) =>
			`Prüfe, dass ${nom(t)} ${valueDe(v, 'acc')} ${negated ? 'nicht enthält' : 'enthält'}`,
		hasValue: (t, v, negated) =>
			'text' in v
				? `Prüfe, dass ${nom(t)} ${negated ? 'nicht ' : ''}den Wert ${quoteDe(v.text)} hat`
				: `Prüfe, dass ${nom(t)} ${negated ? 'nicht ' : ''}${valueDe(v, 'acc')} als Wert hat`,
		count: (t, n, negated) =>
			`Prüfe, dass ${nom(t)} ${negated ? 'nicht ' : ''}genau ${n}-mal vorkommt`,
		checkThis: (t) => `Prüfe ${acc(t)}`,
		service: {
			'odata.getAll': 'Lies Daten aus dem SAP-Service',
			'odata.getByKey': 'Lies einen Eintrag aus dem SAP-Service',
			'odata.create': 'Lege einen Eintrag im SAP-Service an',
			'odata.update': 'Ändere einen Eintrag im SAP-Service',
			'odata.delete': 'Lösche einen Eintrag im SAP-Service',
			'odata.batch': 'Sende mehrere Anfragen auf einmal an den SAP-Service',
			'odata.request': 'Rufe den SAP-Service auf'
		},
		serviceOn: (call, what) => `${call}: ${what}`,
		boundData: (t) => `Lies die Einträge, die ${prepDe('in', t, 'dat')} geladen sind`,
		modelProperty: (t) => `Lies einen Wert hinter ${targetDe(t, 'dat')}`,
		pendingChanges: 'Suche nach ungesicherten Änderungen',
		repeat: 'Wiederhole die nächsten Schritte',
		depending: 'Je nach Situation',
		tryNext: 'Versuche die nächsten Schritte',
		other: 'Anderer Schritt',
		login: 'Melde dich bei SAP an',
		group: 'Gruppe von Schritten'
	},

	failure: {
		readForbidden: (received) =>
			`Der Test las ${received}, genau den Wert, den er nicht haben durfte.`,
		expectedGot: (expected, received) =>
			`Der Test erwartete ${expected}, erhielt aber ${received}.`,
		pageSame: (received) =>
			`Die Seite hat sich nicht geändert: Ihre Adresse war weiterhin ${received}.`,
		pageWrong: (received) =>
			`Die erwartete Seite hat sich nicht geöffnet. Die Adresse war ${received}.`,
		titleNot: (expected) => `Der Seitentitel sollte nicht ${expected} sein, war es aber.`,
		title: (expected, received) =>
			`Der Seitentitel sollte ${expected} sein, ${received === null ? 'war aber leer' : `war aber ${received}`}.`,
		notAppeared: (t) => `${Nom(t)} erschien nicht.`,
		notAppearedCheck: (t) => `${Nom(t)} erschien nicht und konnte deshalb nicht geprüft werden.`,
		textNot: (t, how, expected) =>
			how === 'pattern'
				? `${Nom(t)} sollte nicht zum Muster ${expected} passen, tat es aber.`
				: `${Nom(t)} sollte ${expected} nicht ${how === 'say' ? 'anzeigen' : 'enthalten'}, tat es aber.`,
		text: (t, how, expected, received) => {
			const shown =
				received === null ? 'aber es war nichts zu sehen' : `aber angezeigt wurde ${received}`;
			return how === 'pattern'
				? `${Nom(t)} sollte zum Muster ${expected} passen, ${shown}.`
				: `${Nom(t)} sollte ${expected} ${how === 'say' ? 'anzeigen' : 'enthalten'}, ${shown}.`;
		},
		valueNot: (t, expected) => `${Nom(t)} sollte nicht den Wert ${expected} haben, hatte ihn aber.`,
		value: (t, expected, received, pattern) => {
			const had = received === null ? 'aber der Wert war leer' : `aber der Wert war ${received}`;
			return pattern
				? `Der Wert ${prepDe('von', t, 'dat')} sollte zum Muster ${expected} passen, ${had}.`
				: `${Nom(t)} sollte den Wert ${expected} haben, ${had}.`;
		},
		times: (n) => (n === '1' ? 'einmal' : `${n}-mal`),
		countNot: (t, times) => `${Nom(t)} sollte nicht ${times} vorkommen, tat es aber.`,
		count: (t, expected, received) =>
			`${Nom(t)} sollte ${expected} vorkommen, kam aber ${received} vor.`,
		states: {
			visible: 'sichtbar',
			hidden: 'nicht sichtbar',
			checked: 'angehakt',
			unchecked: 'nicht angehakt',
			enabled: 'bedienbar',
			disabled: 'ausgegraut',
			editable: 'bearbeitbar',
			readOnly: 'schreibgeschützt',
			focused: 'ausgewählt',
			inactive: 'nicht ausgewählt',
			empty: 'leer',
			attached: 'auf der Seite',
			detached: 'nicht auf der Seite'
		},
		stateNot: (t, state) => `${Nom(t)} sollte nicht ${state} sein, war es aber.`,
		state: (t, expected, received) => `${Nom(t)} sollte ${expected} sein, war aber ${received}.`,
		net: {
			notFound: 'die Adresse wurde nicht gefunden',
			noAnswer: 'das System hat nicht geantwortet',
			certificate: 'sein Zertifikat wurde nicht akzeptiert',
			offline: 'dieser Computer hat keine Netzwerkverbindung'
		},
		page: (host) => (host ? `Die Seite auf ${host}` : 'Die Seite'),
		tooLong: (page) => `${page} hat zu lange zum Öffnen gebraucht.`,
		notOpened: (page, why) => `${page} konnte nicht geöffnet werden${why ? `: ${why}` : ''}.`,
		several: (t, n) =>
			`${Nom(t)} ist ${n}-mal auf dem Bildschirm, deshalb konnte der Test nicht erkennen, welches Element gemeint ist.`,
		stepNotAppeared: (t) =>
			`${Nom(t)} erschien nicht, deshalb konnte der Schritt nicht ausgeführt werden.`,
		greyedOut: (t) =>
			`${Nom(t)} war ausgegraut, deshalb konnte der Schritt nicht ausgeführt werden.`,
		covered: (t) => `${Nom(t)} war von etwas anderem auf dem Bildschirm verdeckt.`,
		notShown: (t) =>
			`${Nom(t)} war auf der Seite, aber nicht sichtbar, deshalb konnte der Schritt nicht ausgeführt werden.`,
		notInTime: (t) =>
			`${Nom(t)} war da, aber der Schritt konnte nicht rechtzeitig ausgeführt werden.`,
		timeout: (seconds) =>
			`Der Test dauerte länger als die erlaubten ${seconds >= 120 ? `${Math.round(seconds / 60)} Minuten` : `${seconds} Sekunden`} und wurde gestoppt.`
	}
};
