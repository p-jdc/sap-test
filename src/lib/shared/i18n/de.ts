// Die Texte der App auf Deutsch. Angesprochen wird mit „du“. Fehlt ein Text, zeigt die App ihn auf
// Englisch, und catalogue.test.ts nennt ihn.
import type { LinkAbout } from '../signavio.js';
import type { AiSwitch } from '../types.js';
import type { Catalogue, Translation } from './catalogue.js';
import {
	cap,
	ended,
	prepDe,
	quoteDe,
	targetDe,
	valueDe,
	type Target,
	type Value
} from './grammar.js';

/** Eine Zahl mit deutschem Dezimalkomma: 1,5. */
/** Das Ziel eines Laufs (systems.json, `targets`), und dass ein geschütztes bestätigt wurde. */
const aufZiel = (e: { target?: string; confirmed?: boolean }) =>
	e.target === undefined ? '' : ` auf ${e.target}${e.confirmed ? ' (geschützt, bestätigt)' : ''}`;
const num = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 });
const nom = (t: Target) => targetDe(t, 'nom');
const acc = (t: Target) => targetDe(t, 'acc');
const Nom = (t: Target) => cap(nom(t));

/** Wie ein Lauf ausging, nach seinem Status. */
const STATUS: Record<string, string> = {
	passed: 'Bestanden',
	failed: 'Fehlgeschlagen',
	timedOut: 'Zu lange gedauert',
	error: 'Konnte nicht laufen',
	interrupted: 'Gestoppt',
	running: 'Läuft',
	skipped: 'Übersprungen',
	pending: 'Wartet',
	notRun: 'Noch nicht ausgeführt'
};

/** Die Arten von Schritten in einem Prozess. */
const PROCESS_KIND = {
	task: 'Aufgabe',
	subprocess: 'Teilprozess',
	gateway: 'Entscheidung',
	start: 'Start',
	end: 'Ende',
	event: 'Ereignis'
};
/** Ein Schritt ohne Bezeichnung, wo der Ablauf zu ihm weitergeht: „die Entscheidung“. */
const THE_KIND = {
	task: 'die Aufgabe',
	subprocess: 'der Teilprozess',
	gateway: 'die Entscheidung',
	start: 'der Start',
	end: 'das Ende',
	event: 'das Ereignis'
};
const testsDe = (n: number) => (n === 1 ? '1 Test' : `${n} Tests`);
const stepsDe = (n: number) => (n === 1 ? '1 Schritt' : `${n} Schritte`);
const tasksDe = (n: number) => (n === 1 ? '1 Aufgabe' : `${n} Aufgaben`);
const scenariosDe = (n: number) => (n === 1 ? '1 Szenario' : `${n} Szenarien`);

/** Mit wem Tests verknüpft sind, im Dativ: „dem Schritt „Prüfen“ des Prozesses „Auftrag““. */
const linkedToDe = (about: LinkAbout) =>
	about.step === undefined
		? `dem Prozess „${about.process}“`
		: `dem Schritt ${about.step.labelled ? `„${about.step.name}“` : about.step.name} des Prozesses „${about.process}“`;
/** Die KI-Assistenten als Subjekt und im Genitiv. */
const AGENT_DE: Record<AiSwitch, string> = {
	planner: 'Der Planner',
	generator: 'Der Generator',
	healer: 'Der Healer'
};
const AGENT_OF_DE: Record<AiSwitch, string> = {
	planner: 'des Planners',
	generator: 'des Generators',
	healer: 'des Healers'
};

/** Mitten im Satz, als Subjekt und als Objekt. */
const AGENT_IN_DE: Record<AiSwitch, string> = {
	planner: 'der Planner',
	generator: 'der Generator',
	healer: 'der Healer'
};
const AGENT_ACC_DE: Record<AiSwitch, string> = {
	planner: 'den Planner',
	generator: 'den Generator',
	healer: 'den Healer'
};

/** Ein Name nach einem Verb, in Anführungszeichen; ohne Namen nichts. */
const quotedDe = (name?: string) => (name ? ` „${name}“` : '');

/** Die Rollen in der Aktivitätsliste. */
const ROLE_DE: Record<string, string> = { admin: 'Admin', member: 'Mitglied' };
/** Eine Rolle, die diese Version nicht kennt (von einer neueren), wie sie ist. */
const roleDe = (role: string) => ROLE_DE[role] ?? role;

/** Was ein Admin an einer Person geändert hat. */
const PERSON_CHANGE_DE: Record<string, string> = {
	madeAdmin: 'Zum Admin gemacht',
	madeMember: 'Zum Mitglied gemacht',
	blocked: 'Gesperrt',
	unblocked: 'Entsperrt',
	removed: 'Entfernt'
};

const SSO_HINT_DE =
	'Wo der Workspace Personen per Single Sign-on anmeldet, braucht die API einen technischen Benutzer mit der Lizenz API Edition und einem eigenen Signavio-Passwort.';

const CODEGEN_CHECK =
	'Wähle in der Werkzeugleiste des Recorders oben im Browserfenster einen der „Assert“-Knöpfe (Text, Wert oder Sichtbarkeit) und klicke dann auf das, was der Test prüfen soll.';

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
		line: (line) => `Zeile ${line}: `,
		range: (from, to, total) => `${from}–${to} von ${total}`,
		previous: 'Zurück',
		next: 'Weiter',
		search: 'Suchen'
	},

	status: STATUS,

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
		target: 'Laufen auf',
		targetHint: 'Das System jeder Landschaft, auf dem die Tests laufen (systems.json, „targets“)',
		signOut: (name, admin) => `Abmelden: ${name}${admin ? ' (Admin)' : ''}`,
		pageTitle: (page) => `${page} · SAP Test Lab`
	},

	runTarget: {
		confirmTitle: 'Auf einem geschützten System laufen?',
		confirmText: (target) =>
			`${target} ist geschützt. Die Tests legen dort Daten an und ändern sie. Auf ${target} laufen lassen?`,
		confirm: 'Dort laufen lassen',
		cancel: 'Abbrechen',
		protectedTag: 'geschützt',
		leftOut: (count) =>
			count === 1
				? 'Ein Test dieses Laufs ist mit @destructive gekennzeichnet: Er wird dort ausgelassen.'
				: `${count} Tests dieses Laufs sind mit @destructive gekennzeichnet: Sie werden dort ausgelassen.`
	},

	nav: {
		home: 'Start',
		tests: 'Tests',
		blocks: 'Bausteine',
		runs: 'Ergebnisse',
		sets: 'Testsets',
		processes: 'Prozesse',
		recorder: 'Test aufzeichnen',
		workflows: 'Workflows',
		import: 'Tests übernehmen',
		octane: 'Aus Octane importieren',
		uft: 'Von UFT umziehen',
		bestPractices: 'Skripte aus SAP Best Practices',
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
		running: (n) => (n === 1 ? 'Gerade laufen Tests.' : `Gerade laufen ${n} Läufe.`),
		watch: 'Fortschritt ansehen',
		watchRun: (n) => `Lauf ${n} ansehen`,
		waiting: (n) =>
			n === 1 ? 'Ein Lauf wartet in der Warteschlange.' : `${n} Läufe warten in der Warteschlange.`,
		openQueue: 'Warteschlange ansehen',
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
		checkSystems: 'Systeme prüfen',
		checking: 'Wird geprüft…',
		checkHint:
			'Meldet sich als jeder Testbenutzer an, fragt die SAP-Services ab und prüft, ob die Testdaten noch stimmen, ohne etwas zu ändern.',
		checkedAt: (when) => `Geprüft ${when}`,
		checkReady: 'Bereit für die Tests',
		checkProblems: (n) => (n === 1 ? '1 Problem' : `${n} Probleme`),
		checkNothing:
			'Nichts zu prüfen: Weder ein System mit der SAP-eigenen Anmeldung noch die SAP-Services sind eingerichtet.',
		checkFailed: {
			broken:
				'Die Prüfung konnte nicht laufen: Das Testprojekt meldet einen Fehler. Starte einen Lauf, um ihn im Protokoll zu sehen.',
			unavailable:
				'Die Prüfung hat nicht geantwortet. Versuch es noch einmal oder frag die Person, die diese App installiert hat.'
		},
		checkWhat: {
			service: (name) => (name ? `Service ${name}` : 'Die Adresse der SAP-Services'),
			user: (name) => (name ? `Testbenutzer ${name}` : 'Sein eigener Benutzer'),
			order: 'Ein Kundenauftrag, von dem die Tests ihre Schlüssel übernehmen',
			testData: (name) => (name ? `Testdaten „${name}“` : 'Die Datei mit den Testdaten')
		},
		checkStatus: (status) => `(HTTP ${status})`,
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
		destructive: 'zerstörend',
		destructiveHint:
			'Mit @destructive gekennzeichnet: läuft nie auf einem geschützten System (Vorproduktion), auch nicht, wenn der Lauf dort bestätigt wurde.',
		viewSteps: 'Schritte ansehen',
		run: 'Ausführen',
		hidden: (n) =>
			n === 1
				? '1 Datei mit Tests der eigenen Werkzeuge der App wird nicht aufgeführt. „Technische Details“ in der oberen Leiste zeigt sie.'
				: `${n} Dateien mit Tests der eigenen Werkzeuge der App werden nicht aufgeführt. „Technische Details“ in der oberen Leiste zeigt sie.`,
		pick: 'Diesen Test für ein Testset auswählen',
		pickFile: 'Alle Tests dieser Datei für ein Testset auswählen',
		picked: (n) => (n === 1 ? '1 Test ausgewählt' : `${n} Tests ausgewählt`),
		saveAsSet: 'Als Testset speichern',
		clearPicks: 'Leeren'
	},

	sets: {
		title: 'Testsets',
		intro:
			'Ein Testset ist eine Auswahl von Tests, die immer wieder läuft: die Smoke-Tests, die Regression eines Prozesses, die Tests eines Release. Es liegt bei den Tests (sap-tests/test-sets.json), daher wird eine Änderung daran geprüft wie eine Änderung an einem Test.',
		new: 'Neues Testset',
		none: 'Noch kein Testset',
		noneHint: 'Lege hier eines an, oder wähle auf der {tests} Tests aus und speichere sie als Set.',
		testsPage: 'Seite „Tests“',
		fileBroken: (problem) =>
			`sap-tests/test-sets.json kann nicht gelesen werden, daher wird kein Testset angezeigt: ${problem}`,
		name: 'Name',
		description: 'Beschreibung',
		tests: 'Tests',
		file: 'Datei',
		lastRun: 'Letzter Lauf',
		actions: 'Aktionen',
		count: (n) => (n === 1 ? '1 Test' : `${n} Tests`),
		unmatched: (n) =>
			n === 1 ? 'Eine Regel findet keinen Test' : `${n} Regeln finden keinen Test`,
		notRun: 'Noch nicht gelaufen',
		run: 'Ausführen',
		edit: 'Ändern',
		delete: 'Löschen',
		deleteConfirm: (name) =>
			`Das Testset „${name}“ löschen? Seine Läufe bleiben in den Ergebnissen.`,
		gone: 'Dieses Testset gibt es nicht mehr: Es wurde vielleicht inzwischen gelöscht.',
		all: 'Alle Testsets',
		takes: 'Nimmt die Tests',
		leavesOut: 'Lässt die Tests aus',
		or: 'oder',
		picks: (n) => (n === 1 ? 'Wählt zurzeit diesen Test' : `Wählt zurzeit diese ${n} Tests`),
		picksNone: 'Wählt zurzeit keinen Test und kann daher nicht laufen.',
		tooMany: (entries, max) =>
			`Wählt ${entries} Dateien und Tests, ein Lauf nimmt höchstens ${max}: Grenze seine Regeln ein.`,
		lost: 'Diese Regeln finden zurzeit keinen Test: Ein Test wurde vielleicht umbenannt, verschoben oder gelöscht.',
		results: (n) =>
			n === 0
				? 'Noch kein Lauf'
				: n === 1
					? 'Sein Lauf in den Ergebnissen'
					: `Seine ${n} Läufe in den Ergebnissen`,
		rule: {
			test: (title) => `den Test „${title}“`,
			file: (file) => `in der Datei ${file}`,
			folder: (folder) => `im Ordner ${folder}`,
			tag: (tag) => `mit dem Tag ${tag}`,
			process: (process) => `verknüpft mit dem Prozess „${process}“`,
			step: (step, process) => `verknüpft mit dem Schritt „${step}“ von „${process}“`,
			name: (text) => `deren Name „${text}“ enthält`
		},
		editor: {
			newTitle: 'Neues Testset',
			editTitle: (name) => `Das Testset „${name}“ ändern`,
			name: 'Name',
			namePlaceholder: 'Smoke, O2C-Regression, Release 2026.12',
			description: 'Beschreibung',
			takes: 'Die Tests nehmen, die zu einer dieser Regeln passen',
			leavesOut: 'Dann die Tests auslassen, die zu einer dieser Regeln passen',
			noneLeftOut: 'Keiner ausgelassen.',
			add: 'Regel hinzufügen',
			remove: 'Diese Regel entfernen',
			kind: 'Art der Regel',
			value: 'Wert',
			kinds: {
				test: 'Dieser Test',
				file: 'Tests in der Datei',
				folder: 'Tests im Ordner',
				tag: 'Tests mit dem Tag',
				process: 'Tests verknüpft mit dem Prozess',
				name: 'Tests, deren Name enthält'
			},
			placeholder: {
				test: 'Test wählen',
				file: 'Datei wählen',
				folder: 'Ordner wählen',
				tag: '@smoke',
				process: 'Importierten Prozess wählen',
				name: 'Text im Namen des Tests oder seiner Datei'
			},
			wholeProcess: 'Der ganze Prozess',
			step: 'Schritt',
			noProcess: 'Noch kein Prozess importiert: Importiere einen unter „Prozesse aus Signavio“.',
			picks: (n) => (n === 1 ? 'Wählt zurzeit 1 Test.' : `Wählt zurzeit ${n} Tests.`),
			picksNone: 'Wählt zurzeit keinen Test.',
			needName: 'Gib dem Set einen Namen.',
			needRule: 'Füge eine Regel hinzu, die Tests nimmt.',
			save: 'Speichern',
			cancel: 'Abbrechen',
			saved:
				'Gespeichert. Verwaltet die App Git, wird die Änderung wie ein gespeicherter Test committet.'
		}
	},

	blocks: {
		title: 'Bausteine',
		plain:
			'Die Geschäftsschritte, aus denen Tests bestehen, etwa „Create sales order in Fiori“. Jeder Baustein nimmt Eingaben, gibt Ausgaben an den nächsten Baustein weiter und wird einmal für alle Tests korrigiert, die ihn nutzen. Die {tests} verwenden sie.',
		technical:
			'Die Bausteine in sap-tests/blocks (sap-tests/sap-plugin/block.ts): je ein benannter Schritt mit Ein- und Ausgaben, mit zod deklariert, gelesen durch Laden der Dateien (sap-plugin/blocks-report.ts), ohne einen Baustein auszuführen. „Genutzt von“ ergibt sich aus den Imports der Spec-Dateien.',
		testsLink: 'Tests',
		lookAgain: 'Bausteine neu lesen',
		emptyTitle: 'Noch keine Bausteine',
		emptyText: 'Wer Tests schreibt, legt Bausteine unter sap-tests/blocks an.',
		broken:
			'Die Bausteine lassen sich nicht lesen: Der Teil des Testprojekts, der sie deklariert, lädt nicht. Wer die Tests schreibt, muss das beheben.',
		unavailable:
			'Die Bausteine ließen sich gerade nicht lesen. Bitte erneut versuchen; bleibt es so, steht der Grund im Log der App.',
		waiting: (reason: string) =>
			`Die Bausteine werden gerade nicht gelesen: Dabei läuft ihr Code, und dort wartet Code darauf, dass eine Person ihn liest. ${reason}`,
		problems: (n: number) =>
			n === 1
				? 'Eine Baustein-Datei hat ein Problem und fehlt oder ist unvollständig. Wer die Tests schreibt, muss es beheben.'
				: `${n} Baustein-Dateien haben Probleme und fehlen oder sind unvollständig. Wer die Tests schreibt, muss sie beheben.`,
		count: (n: number) => (n === 1 ? '1 Baustein' : `${n} Bausteine`),
		checkedOn: (release: string) => `Geprüft auf ${release}`,
		notChecked: 'Noch nicht auf SAP geprüft',
		notCheckedHint:
			'Niemand hat ein SAP-Release eingetragen, auf dem dieser Baustein lief. Seine Schritte müssen vielleicht auf den echten Bildern neu aufgezeichnet werden.',
		inputs: 'Eingaben',
		outputs: 'Ausgaben',
		noInputs: 'Nimmt keine Eingaben',
		noOutputs: 'Gibt nichts zurück; der Test prüft das Bild, auf dem er endet.',
		field: 'Feld',
		kind: 'Art',
		required: 'Pflicht',
		optional: 'Optional',
		alwaysThere: 'Immer vorhanden',
		mayBeEmpty: 'Kann leer sein',
		defaultValue: (value: string) => `Vorgabe: ${value}`,
		kinds: {
			text: 'Text',
			number: 'Zahl',
			integer: 'Ganze Zahl',
			boolean: 'Ja oder nein',
			choice: 'Eines von',
			list: 'Liste',
			object: 'Gruppe von Werten',
			other: 'Wert'
		},
		listOf: (kind: string) => `Liste: ${kind}`,
		usedBy: 'Genutzt von',
		notUsed: 'Noch kein Test nutzt diesen Baustein.',
		source: (file: string, name: string) => `${file} · Export ${name}`
	},

	runs: {
		title: 'Ergebnisse',
		failedAgain: 'Fehlgeschlagene erneut ausführen',
		nothingYet: 'Bisher ist nichts gelaufen',
		empty: 'Starte Tests auf der {home} oder der {tests}; danach steht hier jeder Lauf.',
		homePage: 'Startseite',
		testsPage: 'Seite „Tests“',
		run: 'Lauf',
		tests: 'Tests',
		whatRan: 'Was lief',
		target: 'Lief auf',
		allTargets: 'Alle Systeme',
		set: 'Testset',
		allSets: 'Alle Testsets',
		ofSet: (name) => `Testset „${name}“`,
		noneOfSet: (name) => `Noch kein Lauf des Testsets „${name}“`,
		noneOnTarget: (target) => `Noch kein Lauf auf ${target}`,
		showing: (shown, total) => `${shown} von ${total} Ergebnissen angezeigt`,
		older: 'Ältere Ergebnisse anzeigen',
		queue: {
			title: 'Wartet auf den Start',
			place: 'Platz',
			queued: 'Eingereiht',
			by: 'Gestartet von',
			waitsFor: 'Wartet auf',
			cancel: 'Aus der Warteschlange nehmen',
			clear: 'Entfernen',
			notStarted: 'Nicht gestartet',
			next: 'Startet gleich',
			turn: 'Läufe auf demselben System, die länger warten',
			full: (runs) =>
				runs === 1
					? 'Den Lauf, der gerade läuft'
					: `Einen freien Platz: ${runs} Läufe laufen gerade`,
			system: 'Einen Lauf auf demselben System: {system}, {run}',
			theRun: 'der laufende Lauf',
			healer: (title) => `Den Healer, der an „${title}“ arbeitet`,
			assistant: 'Den Planner oder den Generator, der gerade arbeitet',
			workflow: 'Einen Workflow, der länger wartet: seine KI-Sitzung startet, wenn kein Lauf läuft'
		},
		queuedNow: (place) =>
			place === 1
				? 'Der Lauf wartet in der Warteschlange und startet, sobald er kann.'
				: `Der Lauf wartet in der Warteschlange, auf Platz ${place}.`
	},

	run: {
		from: (when) => `Lauf vom ${when}`,
		testsAt: (commit, changed) =>
			`Tests auf Stand ${commit}${changed === 0 ? '' : `, ${changed} ${changed === 1 ? 'Datei' : 'Dateien'} geändert`}`,
		rename: (named) => (named ? 'Namen ändern' : 'Diesen Lauf benennen'),
		stop: 'Stoppen',
		again: 'Erneut ausführen',
		failedAgain: (n) =>
			n === 1
				? 'Fehlgeschlagenen Test erneut ausführen'
				: `Die ${n} fehlgeschlagenen Tests erneut ausführen`,
		repeats: 'Führt die Tests erneut aus, die in {run} fehlgeschlagen sind.',
		repeatsGone:
			'Führt die Tests erneut aus, die in einem früheren Lauf fehlgeschlagen sind; dieser Lauf ist nicht mehr gespeichert.',
		repeatedIn: 'Seine fehlgeschlagenen Tests liefen erneut in {runs}.',
		tooManyFailed: (n, max) =>
			`${n} Tests sind fehlgeschlagen, und ein Lauf startet höchstens ${max} mit Namen. Starte sie dateiweise auf der Seite „Tests“.`,
		noneFailed:
			'Kein Test ist fehlgeschlagen, nur die Anmeldung. Führe den ganzen Lauf erneut aus.',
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
		target: 'Landschaft',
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

	preflight: {
		refused:
			'der Benutzer wurde abgewiesen: falsches Passwort, gesperrt oder sein Passwort ist abgelaufen',
		refusedBefore:
			'der Benutzer wurde bei einer früheren Prüfung abgewiesen, und seine Einstellungen haben sich seitdem nicht geändert, deshalb wird er eine halbe Stunde lang nicht noch einmal versucht: Jeder Versuch zählt in SAP bis zur Sperre',
		forbidden: 'der Benutzer ist angemeldet, darf ihn aber nicht nutzen',
		inactive: 'er ist nicht da: Der Service ist in SAP Gateway nicht aktiviert',
		answered: 'er hat mit einem unerwarteten Status geantwortet',
		redirected:
			'er leitet die Anmeldung auf eine andere Seite weiter (Single Sign-on), der diese Prüfung nicht folgen kann',
		noAnswer: 'keine Antwort: Das System ist von hier nicht erreichbar oder hat zu lange gebraucht',
		unexpected:
			'die Prüfung ist an etwas Unerwartetem gescheitert: an einer Antwort, die sie nicht lesen kann, oder an einem Fehler der Prüfung selbst',
		mockOtherFile:
			'die API ruft den OData-Mock auf, der nur die Werte seiner eigenen Datei kennt, nicht die dieser',
		notAllowed:
			'seine Adresse gehört nicht zu denen, auf denen die Tests laufen dürfen, deshalb wurde nichts gesendet',
		insecure:
			'seine Adresse beginnt mit http://, das Passwort ginge also unverschlüsselt durchs Netz; es wurde nichts gesendet',
		noOrderToCopy:
			'es gibt keinen ungesperrten Standardauftrag mit Material, den nicht ein Test angelegt hat',
		templateNoStock: 'sein Material hat in seinem Werk keinen frei verwendbaren Bestand',
		valuesFile:
			'die Datei mit den Werten ist nicht lesbar oder passt nicht zum Katalog, deshalb wurde kein Wert geprüft',
		customerMissing:
			'der Kunde ist nicht in seinem Vertriebsbereich angelegt oder dort oder insgesamt zum Löschen vorgemerkt',
		customerBlocked: 'der Kunde hat eine Auftragssperre, in seinem Vertriebsbereich oder insgesamt',
		customerNotBlocked: 'der Kunde hat in seinem Vertriebsbereich keine Auftragssperre mehr',
		materialMissing:
			'das Material gibt es nicht, es ist insgesamt gesperrt oder zum Löschen vorgemerkt',
		materialNotSold:
			'das Material wird im Vertriebsbereich nicht verkauft oder ist dort gesperrt oder zum Löschen vorgemerkt',
		materialNotInPlant: 'das Material hat in seinem Werk keine Werksdaten',
		materialInPlant: 'das Material hat jetzt Werksdaten im Werk',
		materialHasStock: 'das Material hat jetzt frei verwendbaren Bestand in seinem Werk',
		materialLowStock:
			'das Material hat in keinem seiner Werke so viel frei verwendbaren Bestand, wie der Test bestellt'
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
		environment: (entry, problem) =>
			`Dieser Test lief nicht, weil seine Testdaten im System nicht mehr stimmen: „${entry}“, ${problem}. Gib das an die Person weiter, die die Testdaten pflegt.`,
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
		group: 'Gruppe von Schritten',
		changed: (n, now, was) => `Schritt ${n} jetzt: ${ended(now)} Vorher: ${was}`,
		added: (n, now) => `Neuer Schritt ${n}: ${now}`,
		removed: (was) => `Schritt entfernt: ${was}`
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
	},

	recorder: {
		title: (way) =>
			way === 'plan'
				? 'Einen Test planen'
				: way === 'write'
					? 'Tests aus einem Plan schreiben'
					: 'Test aufzeichnen',
		how: 'Wie der Test entsteht',
		wayRecord: 'Selbst aufzeichnen',
		wayPlan: 'Von der KI planen lassen',
		wayWrite: 'Von der KI schreiben lassen',
		kinds: { ui5: 'Fiori / UI5', webgui: 'WebGUI', web: 'Webseiten' },
		technical:
			'Die Systeme und ihre Ordner kommen aus `sap-tests/systems.json`. Fiori / UI5 zeichnet mit dem Recorder aus `sap-tests/sap-plugin` auf unverändertem Playwright auf: UI5 beschreibt jedes Control selbst, daher nennt der Test eine Zeile nach ihren Daten und nicht nach ihrer Position. WebGUI (ein Ordner namens `webgui`) zeichnet mit `codegen` aus dem Playwright-SAP-Recorder auf (Leitfaden §4.4), die Systeme, die sich nicht über die SAP-Anmeldung anmelden, etwa Ariba, mit Playwrights eigenem `codegen`. So oder so läuft der aufgezeichnete Test auf unverändertem Playwright. Der Browser öffnet sich auf dem Rechner, auf dem diese App läuft; zeichne also von einer lokalen Installation aus auf. Fiori und WebGUI melden sich automatisch mit den Zugangsdaten des Systems aus den {settings} oder aus `sap-tests/.env` an. Andere Systeme starten mit der Sitzung, die der letzte Testlauf für sie gespeichert hat; ohne eine meldest du dich von Hand an und löschst danach die Anmeldeschritte aus dem Test.',
		settings: 'Einstellungen',
		intro: 'Zeig der App einmal, was zu tun ist, und sie kann es als Test wiederholen. So geht es:',
		steps: [
			'Wähle das System und gib dem Test einen Namen.',
			'Drücke „Aufzeichnung starten“. Auf diesem Rechner öffnet sich ein Browserfenster und meldet dich bei SAP an (andere Systeme, etwa Ariba, starten angemeldet, sobald sich ein Testlauf bei ihnen angemeldet hat; bis dahin meldest du dich selbst an).',
			'Erledige die Aufgabe wie gewohnt. Jeder Klick und jede Eingabe wird notiert; bei Fiori zählt sie eine rote Markierung „Recording“ oben auf der Seite.',
			'Lass den Test mindestens ein Ergebnis prüfen; der Hinweis unten sagt, wie.',
			'Schließ das Browserfenster, wenn du fertig bist. Der Test ist dann gespeichert.'
		],
		checkFirstTitle: 'Zeichne mindestens eine Prüfung auf.',
		checkFirst:
			'Ein Test ohne Prüfung zeigt nur, dass die Klicks durchgingen. Über das Ergebnis, etwa die Auftragsnummer oder die Meldung von SAP, sagt er nichts.',
		howToCheck: {
			ui5: 'Drücke „Check“ auf der roten Markierung „Recording“ oben auf der Seite und klicke dann auf den Wert, den Text oder das Kästchen, das der Test prüfen soll. Dieser Klick wird als Prüfung notiert und bewirkt nichts in der App.',
			webgui: CODEGEN_CHECK,
			web: CODEGEN_CHECK
		},
		system: 'System',
		name: 'Name des Tests',
		namePlaceholder: 'Kundenauftrag anlegen',
		withoutLogin: 'Ohne Anmeldung',
		withoutLoginHint: 'Für eine Seite, die keine SAP-Anmeldung braucht, etwa eine Demo-App',
		startPage: 'Startseite',
		pageToRecord: 'https://… die Seite, die aufgezeichnet wird',
		defaultsTo: (setting, sameHost) =>
			`Standard: ${setting}${sameHost ? ' (nur auf demselben Host)' : ''}`,
		usualStart: 'Optional: leer lassen, um auf der üblichen Startseite zu beginnen',
		start: 'Aufzeichnung starten',
		stop: 'Aufzeichnung beenden',
		enterStartPage: 'Gib die Startseite ein, um aufzuzeichnen.',
		notSetUp: 'Die Verbindung zu diesem System ist noch nicht eingerichtet.',
		nameFirst: 'Gib dem Test zuerst einen Namen.',
		recording:
			'Die Aufzeichnung läuft. Erledige deine Aufgabe im geöffneten Browserfenster und schließ dann das Fenster, um den Test zu speichern. Prüfe vor dem Schließen mindestens ein Ergebnis.',
		saved: 'Dein Test ist gespeichert.',
		openSteps: '{steps}, um sie anzusehen und ihn auszuführen.',
		stepsLink: 'Öffne seine Schritte',
		findIt: '{tests}, um seine Schritte anzusehen und ihn auszuführen.',
		testsLink: 'Du findest ihn unter Tests',
		cleanUp: 'Räum ihn vorher mit dem KI-Assistenten auf (Leitfaden §4.7).',
		noCheckTitle: 'Diese Aufzeichnung hat keine Prüfung.',
		noCheck:
			'Der Test wiederholt deine Klicks und Eingaben, schaut sich aber kein Ergebnis an. Er besteht also auch dann, wenn SAP etwas anderes antwortet. Zeichne ihn noch einmal auf und prüfe mindestens ein Ergebnis.',
		again: 'Noch einmal aufzeichnen',
		againAs: (name) =>
			`Die neue Aufzeichnung wird als „${name}“ gespeichert; die ohne Prüfung bleibt unter Tests.`,
		checks: (n) =>
			n === 1 ? 'Eine Prüfung wurde aufgezeichnet.' : `${n} Prüfungen wurden aufgezeichnet.`,
		notSaved:
			'Die Aufzeichnung wurde nicht gespeichert. Das passiert, wenn der Browser geschlossen wird, bevor etwas getan wurde; sonst steht unten, was schiefging.',
		log: (file) => (file ? `Technisches Protokoll · ${file}` : 'Technisches Protokoll')
	},

	ai: {
		status: {
			running: 'arbeitet',
			finished: 'fertig',
			failed: 'nicht abgeschlossen',
			stopped: 'gestoppt'
		},
		working: (time) => `arbeitet · ${time}`,
		after: (status, time, usd) =>
			`${status} nach ${time}${usd === undefined ? '' : ` · etwa ${usd.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`}`,
		askReview: 'Um ein Review bitten',
		discard: 'Verwerfen'
	},

	planner: {
		introWrite:
			'Wähle einen Plan, den du gelesen und korrigiert hast. Der KI-Generator geht seine Szenarien in einem eigenen Browser in der Anwendung durch und schreibt für jedes einen Test. Wo die App einen Test innerhalb einer Grenze des Betriebssystems halten kann (unter macOS, für eine Anwendung ohne Anmeldung), führt der Generator jeden Test dort aus und korrigiert ihn, und die App prüft, dass ein bestandener Test fehlschlägt, wenn sein letzter erwarteter Wert geändert wird; anderswo läuft nichts. So oder so liest sie zuerst jemand, der Testcode liest, und bis dahin laufen sie in dieser App nicht.',
		introWriteTechnical:
			'Der Generator ist der Agent aus `.claude/agents/playwright-test-generator.md`; seine Tests landen in `sap-tests/tests`.',
		introPlan:
			'Beschreibe einen Geschäftsprozess. Der KI-Planer klickt sich in einem eigenen Browser durch die Anwendung und schreibt einen Testplan: die Szenarien, ihre Schritte und was zu prüfen ist. Testcode schreibt er nicht. Du liest den Plan und korrigierst ihn, bevor ein Test daraus geschrieben wird. Er kann auch von einem vorhandenen Plan ausgehen, etwa einem aus einem Signavio-Prozess, und ihn vervollständigen.',
		introPlanTechnical:
			'Der Planer ist der Agent aus `.claude/agents/playwright-test-planner.md`; seine Pläne landen in `sap-tests/specs`.',
		askAdmin: 'Bitte einen Admin, ihn einzuschalten.',
		plan: 'Plan',
		noPlan: 'In sap-tests/specs gibt es noch keinen Plan.',
		letAiPlan: 'Lass die KI einen planen',
		startFrom: 'Grundlage',
		fromDescription: 'Eine Beschreibung des Geschäftsprozesses',
		fromPlan: (name) => `Der Plan ${name}`,
		application: 'Anwendung',
		noSignIn: 'Eine Seite ohne Anmeldung',
		signedIn: (system) => `${system} (angemeldet)`,
		address: 'Adresse',
		addressOptional: 'Optional: die Seite des Systems, auf der es losgeht',
		scenarios: 'Szenarien',
		scenariosPlaceholder:
			'Optional: welche Szenarien des Plans, zum Beispiel 1.1 und 1.3. Leer: alle',
		readToWrite:
			'Ich habe diesen Plan, wie er hier steht, gelesen und korrigiert, was falsch war oder fehlte',
		notes: 'Hinweise für den Planer',
		process: 'Geschäftsprozess',
		notesPlaceholder:
			'Optional: was der Plan nicht sagt, zum Beispiel welcher Kunde und welches Material',
		processPlaceholder:
			'Zum Beispiel: ein Produkt in den Warenkorb legen, die Menge ändern und als Gast bestellen',
		readToComplete:
			'Ich habe diesen Plan, wie er hier steht, gelesen. Der Planer ersetzt ihn durch den Plan, den er vervollständigt',
		imported:
			'Dieser Plan wurde importiert (aus Octane, UFT oder Signavio): Sein Text ist, was die Quelle enthielt, nicht was eine Planer-Sitzung oder du geschrieben hast. Lies ihn auf Zeilen hin, die keine Testschritte sind.',
		start: (writing) => (writing ? 'Tests schreiben' : 'Tests planen'),
		busy: (generator) => (generator ? 'Der Generator arbeitet.' : 'Der Planer arbeitet.'),
		stop: (writing) => (writing ? 'Generator stoppen' : 'Planer stoppen'),
		did: (writing, n) =>
			`Was der ${writing ? 'Generator' : 'Planer'} getan hat (${n === 1 ? '1 Schritt' : `${n} Schritte`})`,
		kept: (files) => `Behalten, weil seit dem Generator geändert: ${files}`,
		rewritten:
			' · nach dem Lauf des Generators neu geschrieben: dieser Code ist noch nicht gelaufen',
		ran: (last, runs) =>
			` · ${last === 'passed' ? 'bestanden' : last === 'failed' ? 'fehlgeschlagen' : 'nicht beendet'} im eigenen Lauf des Generators${runs > 1 ? ` (${runs} Läufe)` : ''}`,
		canFail: ', und schlug fehl, als sein letzter erwarteter Wert geändert wurde',
		checksNothing: (line) =>
			`, bestand aber auch mit geändertem erwartetem Wert in Zeile ${line}: Diese Prüfung prüft nichts`,
		reviewed: (outcome, by) => {
			if (outcome === 'discarded') return 'Diese Tests wurden verworfen.';
			const done = outcome === 'run' ? 'ausgeführt' : 'behalten';
			return by
				? `${by} hat diese Tests gelesen und ${done}.`
				: `Du hast diese Tests gelesen und ${done}.`;
		},
		unreadTechnical: (n) =>
			n === 1
				? 'Der Generator hat einen Test geschrieben, den niemand gelesen hat. Ob der Generator ihn selbst ausgeführt hat, steht neben der Datei; bis du ihn gelesen hast, läuft er nirgends in dieser App. Lies den Code unten und führe ihn dann aus, behalte ihn oder verwirf ihn.'
				: `Der Generator hat ${n} Tests geschrieben, die niemand gelesen hat. Ob der Generator sie selbst ausgeführt hat, steht neben der Datei; bis du sie gelesen hast, laufen sie nirgends in dieser App. Lies den Code unten und führe sie dann aus, behalte sie oder verwirf sie.`,
		unreadPlain: (n) =>
			n === 1
				? 'Die KI hat einen Test geschrieben. Unten steht Schritt für Schritt, was er tut. Bevor er läuft, muss ihn jemand lesen, der Testcode liest, denn Tests laufen mit den Passwörtern der Testbenutzer. Bis dahin läuft er nicht; alle anderen Tests laufen.'
				: `Die KI hat ${n} Tests geschrieben. Unten steht Schritt für Schritt, was jeder tut. Bevor sie laufen, muss sie jemand lesen, der Testcode liest, denn Tests laufen mit den Passwörtern der Testbenutzer. Bis dahin laufen sie nicht; alle anderen Tests laufen.`,
		codeReaderOpens: 'Wer Code liest, öffnet diese Seite mit „Technische Details“ an.',
		readRun: (n) => `Ich habe ${n === 1 ? 'ihn' : 'sie'} gelesen: ausführen`,
		readKeep: (n) => `Ich habe ${n === 1 ? 'ihn' : 'sie'} gelesen: behalten, ohne auszuführen`,
		removed: ' (entfernt)',
		notRead: ' (noch nicht gelesen)',
		startedFrom:
			'Der Planer ging von {plan} aus und hat nicht gespeichert: Der Plan ist, wie er war.',
		savedTechnical:
			'Der Plan ist als {plan} gespeichert. Nichts ist committet, und es gibt noch keinen Test: Lies ihn, korrigiere mit „Plan korrigieren“, was falsch ist oder fehlt, und lass erst dann Tests daraus schreiben.',
		savedPlain:
			'Der Plan ist gespeichert, und es gibt noch keinen Test. Lies ihn, korrigiere mit „Plan korrigieren“, was falsch ist oder fehlt, und lass erst dann Tests daraus schreiben.',
		writeFromIt: 'Gelesen und korrigiert? Lass die KI Tests aus diesem Plan schreiben',
		gone: 'Den Plan {plan} gibt es nicht mehr.',
		earlier: (writing) => (writing ? 'Frühere Sitzungen' : 'Frühere Pläne'),
		tests: (n) => (n === 1 ? '1 Test' : `${n} Tests`)
	},

	workflows: {
		title: 'Workflows',
		intro:
			'Ein Workflow bringt einen Testfall Schritt für Schritt von seiner Quelle bis zu Tests. Der KI-Planner erkundet die Anwendung und schreibt den Plan, du liest ihn und gibst ihn frei oder schickst ihn mit einem Kommentar zurück, und danach werden daraus Tests geschrieben. Ohne deine Freigabe geht nichts weiter.',
		introTechnical:
			'Jeder Start des Planners in einem Workflow ist eine Planner-Sitzung wie jede andere, mit denselben Grenzen; die Pläne liegen in `sap-tests/specs`. Der Workflow hält fest, woher der Testfall kam, was zurückgeschickt wurde und wer welchen Text freigegeben hat.',
		start: 'Workflow starten',
		source: 'Quelle',
		sources: {
			address: 'Eine Adresse (URL)',
			description: 'Eine Beschreibung des Geschäftsprozesses',
			octane: 'Ein aus Octane importierter Testfall',
			uft: 'Ein aus UFT übernommener Test',
			signavio: 'Ein Prozess aus Signavio',
			plan: 'Ein anderer Plan'
		},
		sourceShort: {
			address: 'Adresse',
			description: 'Beschreibung',
			octane: 'Octane',
			uft: 'UFT',
			signavio: 'Signavio',
			plan: 'Plan'
		},
		noPlans: {
			octane: 'Noch kein aus Octane importierter Testfall hat einen Plan.',
			uft: 'Noch kein aus UFT übernommener Test hat einen Plan.',
			signavio: 'Noch wurde kein Plan aus einem Signavio-Prozess geschrieben.',
			plan: 'Es gibt keinen anderen Plan.'
		},
		bringIn: {
			octane: 'Aus Octane importieren',
			uft: 'Von UFT umziehen',
			signavio: 'Einen Plan aus einem Prozess schreiben'
		},
		goal: 'Was getestet werden soll',
		goalPlaceholder:
			'Optional. Bleibt das Feld leer, schlägt der Planner Szenarien aus dem vor, was die Anwendung bietet.',
		fromAddress:
			'Ohne Beschreibung sagt der Plan, was die Anwendung tut, nicht was sie tun soll: du bestätigst jedes erwartete Ergebnis, wenn du den Plan liest.',
		begin: 'Workflow starten',
		none: 'Noch kein Workflow',
		noneHint: 'Wähle oben eine Quelle und starte einen.',
		what: 'Testfall',
		stands: 'Stand',
		started: 'Gestartet',
		step: {
			queued: 'Wartet in der Warteschlange',
			planning: 'Der Planner arbeitet',
			review: 'Wartet auf eine Freigabe',
			unstarted: 'Der Planner ist nicht gestartet',
			stopped: 'Der Planner hat aufgehört',
			approved: 'Plan freigegeben: wähle, wie die Tests geschrieben werden',
			writing: 'Der Generator schreibt die Tests',
			reading: 'Tests warten darauf, gelesen zu werden',
			recording: 'Du zeichnest die Tests auf',
			testing: 'Die Tests laufen',
			repair: 'Tests fehlgeschlagen: repariere sie',
			done: 'Abgeschlossen',
			cancelled: 'Abgebrochen'
		},
		all: 'Alle Workflows',
		notFound: 'Diesen Workflow gibt es nicht.',
		steps: { source: 'Quelle', plan: 'Plan', approval: 'Freigabe', tests: 'Tests' },
		application: 'Anwendung',
		startedBy: (when, by) => (by ? `Gestartet ${when} von ${by}` : `Gestartet ${when}`),
		planningNow:
			'Der Planner erkundet die Anwendung und schreibt den Plan. Diese Seite zeigt, was er tut; du kannst sie verlassen und zurückkommen.',
		unstarted:
			'Der Planner ist für diesen Workflow noch nicht gestartet. Starte ihn, mit einem Hinweis, wenn du einen hast, oder brich den Workflow ab.',
		startFirst: 'Planner starten',
		stoppedNoPlan:
			'Der Planner hat ohne Plan aufgehört. Starte ihn noch einmal, mit einem Hinweis, wenn du einen hast, oder brich den Workflow ab.',
		stoppedPlan:
			'Der Planner hat aufgehört, ohne den Plan zu vervollständigen: der Plan ist, wie er war. Schick ihn mit dem zurück, was der Planner tun soll, oder gib ihn frei, wie er ist.',
		hint: 'Ein Hinweis für den Planner (optional)',
		startAgain: 'Planner noch einmal starten',
		toApprove:
			'Lies den Plan. Korrigiere ihn hier, gib ihn frei oder schick ihn an den Planner zurück.',
		readTick: 'Ich habe diesen Plan gelesen, wie er hier steht',
		approve: 'Plan freigeben',
		change: 'Was soll der Planner ändern?',
		changePlaceholder:
			'Zum Beispiel: Szenario 2 muss mit dem gebuchten Beleg enden. Den Export weglassen.',
		sendBack: 'An den Planner zurückschicken',
		sendBackHint:
			'Der Planner startet mit dem Plan, wie er hier steht, und deinem Kommentar und ersetzt ihn durch den Plan, den er vervollständigt. Den liest du wieder.',
		approvedBy: (when, by) => (by ? `Freigegeben ${when} von ${by}.` : `Freigegeben ${when}.`),
		changedSince:
			'Der Plan wurde nach der Freigabe geändert. Lies ihn und gib ihn noch einmal frei, bevor daraus Tests geschrieben werden.',
		nextHint:
			'Aus dem freigegebenen Plan werden Tests geschrieben: vom KI-Generator, dessen Tests du liest, bevor sie laufen, oder von dir, indem du die Schritte aufzeichnest.',
		write: 'Die Tests von der KI schreiben lassen',
		testData: {
			title: 'Testdaten, die der Plan braucht',
			ready: 'Alles ist da.',
			gaps: 'Tests werden geschrieben, sobald hier alles da ist. Ein Test ohne seine Testdaten wird im Lauf übersprungen, sodass nichts zeigt, ob er funktioniert.',
			noFile:
				'Es ist keine Wertedatei gewählt: Nenne sie als testData des Systems in sap-tests/systems.json, oder setze SAP_TEST_DATA für alle Systeme (README, „Test data“).',
			noFileNoSystem:
				'Es ist keine Wertedatei gewählt: Setze SAP_TEST_DATA auf ihren Namen (README, „Test data“). Dieser Workflow hat kein System, das eine eigene nennen könnte.',
			ownFile: 'Die Wertedatei ist die, die das System dieses Workflows in systems.json nennt.',
			sharedFile: 'Die Wertedatei ist die, die SAP_TEST_DATA nennt.',
			unreadable: 'Die Wertedatei lässt sich nicht lesen: Sie fehlt oder ist kein JSON.',
			invalid:
				'Die Wertedatei passt nicht zum Katalog: Sie hat einen Schlüssel, den der Katalog nicht kennt, oder einen Eintrag in falscher Form. Ein Lauf scheitert damit.',
			there: 'Werte sind da',
			missing: 'Keine Werte',
			wrong: 'Werte haben nicht die Form, die der Katalog verlangt',
			unknown: 'Werte nicht geprüft',
			lookup: 'Wird beim Lauf in SAP gesucht',
			proposed: 'Nicht im Katalog',
			howValues:
				'Fehlende Werte: Richte die Daten in SAP wie beschrieben ein und trage sie in die Wertedatei ein. Die App zeigt die Werte nicht und nimmt sie nicht entgegen.',
			howKey:
				'Ein Schlüssel, den der Plan vorschlägt: Nimm ihn in sap-tests/test-data/catalog.ts und example.json auf, oder ändere den Plan so, dass er mit einem Schlüssel des Katalogs auskommt. Die App liest den Katalog so, wie er in der Datei steht: Prüfe nach der Änderung noch einmal.',
			catalogBroken:
				'Der Testdatenkatalog (sap-tests/test-data/catalog.ts) lässt sich so, wie er jetzt ist, nicht laden. Die App kann deshalb nicht sagen, welche Testdaten dieser Plan braucht. Auch ein Lauf, der Testdaten verlangt, schlägt damit fehl. Korrigiere den Katalog und prüfe dann noch einmal.',
			catalogUnavailable:
				'Die App konnte ihre Prüfung der Testdaten (sap-tests/sap-plugin/test-data-report.ts) nicht ausführen und kann deshalb nicht sagen, welche Testdaten dieser Plan braucht. Der Katalog kann in Ordnung sein: Das Log der App nennt den Grund. Prüfe später noch einmal, oder frag, wer die App betreibt.',
			again: 'Noch einmal prüfen'
		},
		record: 'Ich zeichne sie selbst auf',
		endedDiscarded: 'Die Tests des Generators wurden verworfen. Wähle noch einmal.',
		endedNothing: 'Der Generator hat ohne Test aufgehört. Wähle noch einmal.',
		writingNow:
			'Der Generator geht den Plan in der Anwendung durch und schreibt seine Tests. Diese Seite zeigt, was er tut; du kannst sie verlassen und zurückkommen.',
		toRead:
			'Lies die Tests. Sie laufen nirgends in der App, bevor du das getan hast; „Ich habe sie gelesen: ausführen“ startet ihren Lauf.',
		recordingNow:
			'Zeichne die Tests des Plans auf der Recorder-Seite auf, komm dann zurück und schließe den Workflow ab.',
		openRecorder: 'Recorder öffnen',
		recorded: 'Die Tests sind aufgezeichnet: abschließen',
		writeInstead: 'Sie stattdessen von der KI schreiben lassen',
		finishedBy: (when, by) => (by ? `Abgeschlossen ${when}, von ${by}.` : `Abgeschlossen ${when}.`),
		doneRun: 'Die Tests wurden gelesen und ausgeführt.',
		doneKept: 'Die Tests wurden gelesen und ohne Lauf behalten.',
		doneRecorded: 'Die Tests wurden aufgezeichnet.',
		theRun: 'Der Lauf der Tests',
		testingNow: 'Die Tests wurden gelesen, und ihr Lauf ist im Gang.',
		repairNow:
			'Die Tests wurden gelesen und ausgeführt, und der Lauf ist fehlgeschlagen. Lass den Healer einen fehlgeschlagenen Test ansehen: er sagt, was nicht stimmt, und schlägt vielleicht eine Reparatur vor, die du hier liest und ausführst. Ein Test, der fehlschlägt, weil die Anwendung falsch ist, braucht keine Reparatur: schließe den Workflow ab, wie er ist, oder führe den Test noch einmal aus, wenn die Anwendung korrigiert ist.',
		failedTests: 'Die fehlgeschlagenen Tests',
		repairRun: 'Sein letzter Lauf',
		runAgain: 'Noch einmal ausführen',
		repairPassed: 'Der Test war erfolgreich, als er noch einmal lief.',
		repairRunning: 'Der Test läuft.',
		finishAsItIs: 'Abschließen, wie er ist',
		allRepaired:
			'Die Tests, die darin fehlgeschlagen sind, waren erfolgreich, als sie noch einmal liefen.',
		closedBy: (when, by) =>
			by
				? `Abgeschlossen ${when} von ${by} mit Tests, die noch fehlschlagen.`
				: `Abgeschlossen ${when} mit Tests, die noch fehlschlagen.`,
		runFailed:
			'Ein Test ist fehlgeschlagen. Auf der Seite des Laufs siehst du, was erwartet wurde, und kannst den Healer eine Reparatur vorschlagen lassen.',
		cancel: 'Workflow abbrechen',
		wasCancelled:
			'Dieser Workflow wurde abgebrochen. Sein Plan, wenn es einen gibt, bleibt, wo er ist.',
		queuedNow: (generator, ahead) =>
			`${generator ? 'Der Generator' : 'Der Planner'} startet für diesen Workflow von selbst, wenn er an der Reihe ist: ${
				ahead === 0
					? 'Er ist der nächste'
					: ahead === 1
						? 'Ein Workflow startet vor ihm'
						: `${ahead} Workflows starten vor ihm`
			}. Eine KI-Sitzung, der Healer oder ein Testlauf läuft gerade, und nur einer davon arbeitet zur selben Zeit.`,
		leaveQueue: 'Aus der Warteschlange nehmen',
		willQueue:
			'Eine KI-Sitzung, der Healer oder ein Testlauf läuft gerade. Ein Workflow, den du jetzt startest, wartet in der Warteschlange und startet von selbst.',
		notStarted: (why) =>
			`Er war in der Warteschlange an der Reihe, ist aber nicht gestartet: ${why}`,
		inbox: 'Workflows, die auf dich warten',
		inboxSubtitle: 'Jeder davon geht erst weiter, wenn jemand etwas gelesen oder entschieden hat.',
		waits: {
			plan: 'Der Plan wartet darauf, gelesen und freigegeben zu werden.',
			unstarted: 'Der Planner ist nicht gestartet. Starte ihn oder brich den Workflow ab.',
			stopped:
				'Der Planner hat ohne fertigen Plan aufgehört. Starte ihn noch einmal oder brich den Workflow ab.',
			approveAgain:
				'Der Plan wurde nach der Freigabe geändert. Lies ihn und gib ihn noch einmal frei.',
			choose: 'Der Plan ist freigegeben. Wähle, wie seine Tests geschrieben werden.',
			read: 'Die KI hat Tests geschrieben. Sie warten darauf, gelesen zu werden.',
			record: 'Die Tests werden aufgezeichnet. Schließe den Workflow ab, wenn sie da sind.',
			repair:
				'Tests sind fehlgeschlagen. Lass den Healer sie ansehen oder schließe den Workflow ab, wie er ist.'
		},
		sentBack: 'An den Planner zurückgeschickt',
		round: (when, by) => (by ? `${when}, ${by}` : when)
	},

	planEditor: {
		correct: 'Plan korrigieren',
		named: (name) => `Der Plan ${name}`,
		save: 'Plan speichern'
	},

	healer: {
		busy: 'Ein anderer Test oder ein Lauf benutzt gerade den Browser; warte, bis er fertig ist.',
		what: 'Der KI-Healer führt diesen Test aus, nennt die Ursache und repariert den Test, wenn die Ursache in ihm liegt',
		diagnose: 'Mit dem Healer untersuchen',
		title: 'Healer',
		stop: 'Healer stoppen',
		discardedExcept: (files) =>
			`Diese Änderungen wurden verworfen, außer in den Dateien, die seitdem jemand geändert hat; sie bleiben, wie sie sind: ${files}.`,
		discarded: 'Diese Änderungen wurden verworfen: Die Dateien sind, wie sie vor dem Healer waren.',
		unreadTechnical:
			'Noch nicht ausgeführt. Code, den der Healer schreibt, läuft erst, nachdem ein Mensch ihn gelesen hat, denn er liefe mit den Passwörtern der Testbenutzer: Bis diese Reparatur ausgeführt oder verworfen ist, laufen die Dateien, die sie geändert hat, nirgends in dieser App. Lies den ganzen Diff: keine Prüfung entfernt oder gelockert, und nichts, was über den Test hinausreicht (andere Hosts, Dateien, die Umgebung). „Reparierten Test ausführen“ zählt als dein Review.',
		unreadPlain:
			'Der Healer hat den Test geändert; was sich an seinen Schritten geändert hat, steht unten. Bevor der reparierte Test läuft, muss jemand, der Testcode liest, die Änderung prüfen, denn Tests laufen mit den Passwörtern der Testbenutzer. Bis dahin läuft dieser Test nicht; die anderen laufen.',
		codeReaderOpens: 'Wer Code liest, öffnet diesen Lauf mit „Technische Details“ an.',
		signed: (by) =>
			by
				? `${by} hat die Reparatur gelesen und ausgeführt; die App hat den Namen in die Zeile „KI-generiert, geprüft von:“ geschrieben.`
				: 'Trag deinen Namen in die Zeile „KI-generiert, geprüft von:“ ein.',
		notCommitted: (files) =>
			`Der Healer hat ${files === 1 ? 'diese Datei' : 'diese Dateien'} im Arbeitsverzeichnis geändert, und nichts ist committet: Prüfe, dass keine Prüfung entfernt oder gelockert wurde, und committe die Änderung, oder verwirf die Reparatur.`,
		notFinal: (by) =>
			`${by ? `${by} hat die Reparatur gelesen und ausgeführt. ` : ''}Die Änderung ist noch nicht endgültig: Jemand, der mit den Testdateien arbeitet, übernimmt sie dauerhaft. Wenn die Reparatur nicht gewünscht ist, verwirf sie.`,
		stepChanges: 'Was sich an den Schritten des Tests geändert hat:',
		runRepaired: 'Reparierten Test ausführen',
		discardRepair: 'Reparatur verwerfen',
		did: (n) => `Was der Healer getan hat (${n === 1 ? '1 Schritt' : `${n} Schritte`})`,
		readFirst:
			'Führe diese Reparatur zuerst aus oder verwirf sie: Ihr Test läuft erst, wenn sie gelesen wurde.',
		again: 'Erneut untersuchen'
	},

	imports: {
		outcome: {
			written: 'geschrieben',
			replaced: 'ersetzt',
			kept: 'unverändert behalten'
		},
		select: (name) => `${name} auswählen`,
		import: 'Importieren',
		importCount: (n) => (n === 1 ? 'Einen Test importieren' : `${n} Tests importieren`),
		selectFirst: 'Wähle oben zuerst Tests aus.',
		plansBefore: 'Früher importierte Pläne',
		imported: 'Importiert',
		openTests: 'Tests öffnen'
	},

	importedNext: {
		viewSteps: 'Schritte ansehen',
		write: 'Die KI die Schritte aus diesem Plan schreiben lassen',
		record: 'Die Schritte selbst aufzeichnen'
	},

	uft: {
		technical: (retireAfter) =>
			`Liest UFT-GUI-Tests (Action<n>/Script.mts und als XML exportierte Objekt-Repositories) aus einem hochgeladenen Ordner oder einem Git-Repository und übersetzt jeden in einen Playwright-Test: SAP GUI für Windows in SAP WebGUI mit SID-Lokatoren (den IDs aus SAP GUI Scripting, die UFT aufgezeichnet hat), Web- und SAPUI5-Objekte in UI5-Lokatoren. Was kein sicheres Gegenstück hat, bleibt als Kommentar mit der Markierung \`TODO UFT\` im Test, und der Test bleibt \`test.fixme\`, bis keiner mehr übrig ist. Jeder Test bekommt außerdem einen Plan in \`sap-tests/specs/uft-<name>.plan.md\`. Ein UFT-Test kann weg, sobald seine Übersetzung geprüft wurde und er ${retireAfter}-mal hintereinander bestanden hat.`,
		plain:
			'Bring deine UFT-Tests in diese App. SAP-GUI-Tests werden zu WebGUI-Tests im Browser, Fiori-Tests bleiben Fiori-Tests. Schritte, die der Import nicht übersetzen kann, werden für einen Menschen markiert, und die Liste unten zeigt, wann ein UFT-Test abgelöst werden kann.',
		where: 'Wo die UFT-Tests liegen',
		upload: 'Ordner auf diesem Computer',
		git: 'Git-Repository',
		uploadHint:
			'Wähle den Ordner eines UFT-Tests oder einen Ordner mit mehreren. Gesendet werden nur die Skripte und die als XML exportierten Objekt-Repositories, nicht die Binärdateien von UFT.',
		folder: 'Ordner mit UFT-Tests',
		chooseFolder: 'Ordner wählen…',
		gitNotSetUp: 'Das Git-Repository ist noch nicht eingerichtet.',
		read: 'Tests lesen',
		working: 'In Arbeit',
		notRead: 'Noch nicht gelesen: Lies zuerst die Tests aus dem Repository.',
		noScripts:
			'Der Ordner enthält keine UFT-Skripte (Script.mts). Wähle den Ordner eines UFT-Tests oder einen Ordner mit mehreren.',
		tooManyFiles: (n) => `Der Ordner enthält mehr als ${n} UFT-Dateien. Wähle einen Teil davon.`,
		reading: (n, of) => `Datei ${n} von ${of} wird gelesen`,
		readingRepository: 'Das Repository wird gelesen',
		tests: 'UFT-Tests',
		found: (n) =>
			`${n.found} gefunden${n.origin ? ` (${n.origin})` : ''} · ${n.imported} importiert · ${n.retired} ${n.retired === 1 ? 'kann' : 'können'} abgelöst werden`,
		none: 'Kein UFT-Test in dieser Quelle.',
		selectAll: 'Alle auswählen',
		drives: 'Steuert',
		translated: 'Übersetzt',
		status: 'Status',
		share: (translated, statements) => `${translated} von ${statements}`,
		shareName: (translated, statements) => `${translated} von ${statements} Anweisungen übersetzt`,
		target: {
			sapgui: 'SAP GUI → WebGUI',
			fiori: 'Fiori',
			mixed: 'SAP GUI → WebGUI und Fiori',
			other: 'Keins von beiden'
		},
		stage: {
			notImported: 'Nicht importiert',
			open: (n) => `${n} offen`,
			openHint:
				'Anweisungen, die noch nicht übersetzt sind; in der Testdatei mit TODO UFT markiert',
			ready: 'Bereit zum Ausführen',
			readyHint: 'Nichts mehr zu übersetzen: Ändere test.fixme in test und führe ihn aus',
			review: 'Review nötig',
			reviewHint: 'Wer den Test geprüft hat, schreibt den eigenen Namen in seine erste Zeile',
			done: 'UFT-Test kann weg',
			doneHint: (streak, reviewer) =>
				`${streak}-mal hintereinander bestanden, geprüft von ${reviewer}`,
			lastRun: (status) => `Letzter Lauf: ${STATUS[status] ?? status}`,
			lastRunHint: 'Siehe Ergebnisse',
			streak: (streak, target) => `${streak} von ${target} bestanden`,
			streakHint: 'So oft muss der Test hintereinander bestehen, bevor der UFT-Test abgelöst wird'
		},
		folders: (webgui, fiori) =>
			`SAP-GUI-Tests nach tests/${webgui}, Fiori-Tests nach tests/${fiori}`,
		replace: 'Durch den UFT-Test ersetzen, wie er jetzt ist',
		neverReplaced:
			'Eine Testdatei, die schon da ist, wird nie ersetzt: Vielleicht wird schon an ihr gearbeitet.',
		importedTechnical:
			'Erledige die mit TODO UFT markierten Schritte, führe jeden Test aus und prüfe einmal jede Zeile, die mit check markiert ist',
		importedPlain:
			'Jemand, der die Tests schreibt, ergänzt die Schritte, die der Import nicht übersetzen konnte',
		importedLine: (r) =>
			`{name}: ${r.translated} von ${r.statements} Anweisungen übersetzt; Test${r.technical ? 'datei' : ''} ${r.spec}, Plan ${r.plan}`
	},

	octane: {
		technical:
			'Liest manuelle und Gherkin-Tests über die REST-API aus OpenText Octane, angemeldet mit dem API-Zugriffsschlüssel aus den {settings}. Jeder Test wird zu einem Plan in `sap-tests/specs/octane-<id>-<name>.plan.md` (im Format des Planner-Agenten) und zu einer Testdatei im gewählten Ordner mit einem leeren `test.step` je Schritt, markiert als `test.fixme` und mit dem Tag `@octane-<id>`. Ein Mensch prüft den Plan; der Generator-Agent oder ein Mensch füllt die Schritte aus. Ein erneuter Import ersetzt nie eine Testdatei und einen Plan nur auf Wunsch.',
		plain:
			'Bring Testfälle aus OpenText Octane in die App. Jeder wird zu einem Plan mit seinen Schritten und einem leeren Test mit denselben Schritten, bereit, ausgefüllt und von einem Menschen geprüft zu werden.',
		notSetUp: (missing) =>
			`Die Verbindung zu Octane ist noch nicht eingerichtet${missing ? `: ${missing}` : ''}.`,
		tests: 'Tests in Octane',
		on: (server) => `Manuelle und Gherkin-Tests auf ${server}`,
		searchPlaceholder: 'Teil des Namens oder die ID',
		searchName: 'Tests nach Name oder ID suchen',
		none: 'Kein manueller oder Gherkin-Test passt.',
		selectAll: 'Alle auf dieser Seite auswählen',
		kind: 'Art',
		phase: 'Phase',
		open: 'In Octane öffnen',
		gherkin: 'Gherkin',
		manual: 'Manuell',
		saveIn: 'Tests speichern in',
		replace: 'Durch den Test ersetzen, wie er jetzt in Octane ist',
		tooMany: (n) => `Höchstens ${n} Tests auf einmal: Wähle einige ab.`,
		importedTechnical: 'Prüfe jeden Plan, bevor Code daraus geschrieben wird',
		importedPlain:
			'Ein neuer Test hat seine Schritte als Überschriften, und in ihnen passiert noch nichts',
		importedLine: (r) =>
			`{name} (${r.id}): Plan ${r.plan}, Test${r.technical ? 'datei' : ''} ${r.spec}`
	},

	bestPractices: {
		technical:
			'Liest Testskripte aus SAP Best Practices (.docx, wie aus SAP Signavio Process Navigator heruntergeladen) in diesem Browser: Die Datei verlässt ihn nicht, nur der Text der gewählten Testverfahren geht an den Server. Tabellen werden an ihren Spalten erkannt (Test Step Name, Instruction, Expected Result; Business Role; Sample Value), jedes Testverfahren an der Überschrift über seiner Tabelle der Schritte. Jedes Verfahren wird zu einem Plan in `sap-tests/specs/bp-<Scope-Item>-<nn>-<Name>.plan.md` (im Format des Planner-Agenten) und zu einer Testdatei im gewählten Ordner mit einem leeren `test.step` je Schritt, markiert als `test.fixme` und mit dem Tag `@bp-<Scope-Item>`. Die Beispielwerte von SAP (Buchungskreis 1710, Kunde 17100001) werden durch den Namen ihrer Datenzeile ersetzt, etwa [Sold-to Party]: Die Daten kommen aus diesem System. Ein erneuter Import ersetzt nie eine Testdatei und einen Plan nur auf Wunsch.',
		plain:
			'Bring die Testskripte aus SAP Best Practices in die App. Lade das Skript eines Scope Items aus SAP Signavio Process Navigator herunter und wähle es hier aus. Jedes Testverfahren wird zu einem Plan und einem leeren Test mit denselben Schritten, bereit, ausgefüllt und von einem Menschen geprüft zu werden. Die Beispieldaten von SAP bleiben draußen: Die Tests nehmen die Daten deiner Systeme.',
		scripts: 'Testskripte',
		choose: 'Testskripte auswählen',
		chooseName: 'Testskripte (.docx)',
		chooseHint:
			'Die Word-Dateien (.docx) von Testskripten aus SAP Best Practices, eine oder mehrere. Sie werden in diesem Browser gelesen und nirgends hingeschickt.',
		reading: 'Die Testskripte werden gelesen',
		problem: {
			tooLarge:
				'Die Datei oder ein Teil davon ist größer, als der Import liest (50 MB, entpackt 20 MB).',
			notZip:
				'Das ist kein Word-Dokument (.docx). Eine ältere .doc-Datei muss zuerst als .docx gespeichert werden.',
			notWord: 'Diese Datei enthält kein Word-Dokument.',
			damaged: 'Die Datei ist beschädigt und kann nicht gelesen werden.',
			encrypted: 'Die Datei ist mit einem Kennwort geschützt. Speichere sie zuerst ohne.',
			unsupported:
				'Die Datei ist auf eine Weise gepackt, die der Import nicht liest. Speichere sie in Word neu.',
			noSteps:
				'Keine Tabelle mit Testschritten gefunden: Keine Tabelle hat die Spalten Instruction und Expected Result. Ist das ein Testskript?'
		},
		scopeItem: 'Scope Item',
		scopeItemMissing: 'Das Skript nennt sein Scope Item nicht: Gib es ein, etwa BD9.',
		scopeItemHint: 'Zwei bis vier Buchstaben und Ziffern, etwa BD9',
		facts: (f) =>
			[
				f.product,
				f.language,
				`${f.procedures} Testverfahren`,
				f.roles > 0 ? `${f.roles} ${f.roles === 1 ? 'Rolle' : 'Rollen'}` : undefined
			]
				.filter(Boolean)
				.join(' · '),
		procedure: 'Testverfahren',
		steps: 'Schritte',
		selectAll: (title) => `Alle Testverfahren von ${title} auswählen`,
		remove: 'Entfernen',
		saveIn: 'Tests speichern in',
		replace: 'Durch das Testverfahren ersetzen, wie es im Skript steht',
		importedTechnical: 'Prüfe jeden Plan, bevor Code daraus geschrieben wird',
		importedPlain:
			'Ein neuer Test hat seine Schritte als Überschriften, und in ihnen passiert noch nichts',
		importedLine: (r) =>
			`{name} (${r.key}): Plan ${r.plan}, Test${r.technical ? 'datei' : ''} ${r.spec}`
	},

	process: {
		kind: PROCESS_KIND,
		unnamed: (kind) => `(${PROCESS_KIND[kind]} ohne Bezeichnung)`,
		theKind: (kind) => THE_KIND[kind],
		nextStep: 'der nächste Schritt',
		facts: {
			system: 'IT-System',
			reads: 'Liest',
			writes: 'Schreibt',
			data: 'Daten',
			note: 'Notiz',
			calls: 'Ruft den Prozess auf'
		},
		note: {
			passed: 'Bestanden',
			failed: 'Fehlgeschlagen',
			open: 'Noch nicht ausgeführt',
			gap: 'Kein Test',
			plain: ''
		},
		nodeTests: (n) => `${n} Tests`,
		open: 'In Signavio öffnen',
		imported: 'Importierte Prozesse',
		process: 'Prozess',
		whole: 'Tests für den Prozess als Ganzes'
	},

	processes: {
		technical:
			'Die aus Signavio importierten Prozesse, von der App aus ihren Schritten und Verbindungen gezeichnet (nicht mit den Positionen aus dem Editor von Signavio). Ein Schritt zeigt die Tests, deren Annotation vom Typ „signavio“ seine BPMN-ID nennt, mit dem letzten Ergebnis jedes Tests. Die Zeile zum Kopieren für einen Schritt steht auf der Seite {signavio}.',
		plain:
			'Welche Schritte eines Prozesses einen Test haben und wie diese Tests zuletzt gelaufen sind. Die Prozesse kommen aus {signavio}; eine Aufgabe mit „Kein Test“ ist eine Lücke.',
		emptyTitle: 'Noch kein Prozess importiert',
		emptyText:
			'Importiere die Prozesse, die du testest, aus Signavio; sie erscheinen hier mit ihren Schritten.',
		openSignavio: 'Prozesse aus Signavio öffnen',
		withTest: 'Aufgaben mit Test',
		latest: 'Letzte Ergebnisse',
		show: (name) => `${name} anzeigen`,
		tasksOf: (n, of) => `${n} von ${of}`,
		gaps: (n) => (n === 1 ? '1 Lücke' : `${n} Lücken`),
		noTest: 'Kein Test verknüpft',
		failed: (n) => `${testsDe(n)} fehlgeschlagen`,
		notRun: (n) => `${testsDe(n)} noch nicht ausgeführt`,
		allPassed: 'Alle bestanden',
		revision: (revision, when) => `Revision ${revision}, ${when}`,
		legend: 'Was die Farben bedeuten',
		runNone: 'Mit diesem Prozess ist noch kein Test verknüpft',
		runAll: 'Führt jeden Test aus, der mit diesem Prozess oder einem seiner Schritte verknüpft ist',
		run: (n) => (n === 1 ? 'Seinen Test ausführen' : `Seine ${n} Tests ausführen`),
		plan: 'Plan:',
		completePlan: 'Den Planner diesen Plan vervollständigen lassen',
		writeTests: 'Tests aus diesem Plan schreiben',
		rewriteHint:
			'Für Admins: ersetzt den Plan durch einen, der aus dem Diagramm geschrieben wird, wie es jetzt importiert ist',
		rewrite: 'Plan neu schreiben',
		write: 'Plan schreiben',
		writeHint: (scenarios) =>
			`Ein Plan als Ausgangspunkt in sap-tests/specs: ${scenariosDe(scenarios)}, eines je Weg durch das Diagramm, mit den Aufgaben als Schritten. Masken, Daten und erwartete Ergebnisse kommen beim Erkunden des Systems dazu.`,
		rewriteConfirm:
			'Den Plan neu aus dem Diagramm schreiben? Was von Hand oder vom Planner ergänzt wurde, geht verloren.',
		kept: (file) => `Der Plan ist schon da und wurde behalten: sap-tests/${file}.`,
		wrote: (r) =>
			`sap-tests/${r.file} ${r.replaced ? 'ersetzt' : 'geschrieben'}, mit ${scenariosDe(r.scenarios)}. Seine Schritte sind die Aufgaben des Diagramms: Lies ihn und ergänze, was das System zeigt, bevor Tests daraus geschrieben werden.`,
		state: {
			passed:
				'Jeder Test, der mit diesem Schritt verknüpft ist, hat in seinem letzten Lauf bestanden.',
			failed:
				'Ein Test, der mit diesem Schritt verknüpft ist, hat in seinem letzten Lauf nicht bestanden.',
			open: 'Ein Test, der mit diesem Schritt verknüpft ist, ist noch nicht gelaufen.',
			gap: 'Mit dieser Aufgabe ist kein Test verknüpft.',
			plain: 'Mit diesem Schritt ist kein Test verknüpft.'
		},
		runStep: (n) => (n === 1 ? 'Diesen Test ausführen' : 'Diese Tests ausführen'),
		toLink:
			'Um einen Test zu verknüpfen, kopiere die Zeile des Schritts auf der Seite {signavio} in den Test.',
		steps: 'Schritte',
		selectStep: (tasks, withTest) =>
			`Wähle einen Schritt, um seine Tests zu sehen. ${tasksDe(tasks)}, ${withTest} mit Test.`,
		lost: 'Verknüpfungen zu Schritten, die der Prozess nicht hat',
		elsewhere:
			'Tests sind mit einem Prozess verknüpft, der nicht importiert ist, und erscheinen deshalb in keiner Zeichnung:',
		elsewhereFix:
			'Importiere den Prozess auf der Seite {signavio}, oder korrigiere die Verknüpfung im Test.',
		unlinked: (n) => (n === 1 ? '1 Test nennt keinen Prozess' : `${n} Tests nennen keinen Prozess`)
	},

	signavio: {
		technical:
			'Liest Prozessmodelle über die API aus SAP Signavio Process Manager, angemeldet als der technische Benutzer aus den {settings}. Ein BPMN-Diagramm wird aus seinem BPMN-2.0-Export in eine Liste von Schritten gelesen, jeder mit seiner BPMN-ID, seiner Lane und seinen Verbindungen. „Importieren“ speichert den Export und die Schritte in der Datenbank der App; ein erneuter Import ersetzt sie und vergleicht die Schritte nach ihrer BPMN-ID. Ein Test wird mit einem Schritt über eine Playwright-Annotation vom Typ „signavio“ verknüpft, mit der Modell-ID, „#“ und der BPMN-ID des Schritts; „Link kopieren“ bei einem importierten Schritt gibt diese Zeile. In Signavio wird nichts geschrieben.',
		plain:
			'Schlag die in SAP Signavio modellierten Prozesse nach, sieh dir die Schritte jedes Prozesses an und importiere die, die du testest, in die App. Ein importierter Prozess zeigt je Schritt die damit verknüpften Tests und ihr letztes Ergebnis. Prozesse werden weiter in Signavio geändert: Zurückgeschrieben wird nichts.',
		notSetUp: (missing) =>
			`Die Verbindung zu Signavio ist noch nicht eingerichtet${missing ? `: ${missing}` : ''}.`,
		elsewhere:
			'Tests sind mit einem Prozess verknüpft, der nicht importiert ist. Importiere ihn erneut, oder korrigiere die Verknüpfung im Test:',
		importedSub: 'So, wie sie beim Import in Signavio waren',
		revision: 'Revision',
		steps: 'Schritte',
		lastChange: 'Letzte Änderung',
		actions: 'Aktionen',
		by: (name) => `von ${name}`,
		stepsTasks: (steps, tasks) => `${stepsDe(steps)}, ${tasksDe(tasks)}`,
		tasksWithTest: (n, tasks) => `${n} von ${tasksDe(tasks)} mit Test`,
		lostLinks: (n) =>
			n === 1
				? '1 Verknüpfung zu einem fehlenden Schritt'
				: `${n} Verknüpfungen zu einem fehlenden Schritt`,
		importedOnce: 'Einmal importiert',
		showImported: (name) => `Die importierten Schritte von ${name} anzeigen`,
		showSteps: 'Schritte anzeigen',
		removeName: (name) => `${name} aus der App entfernen`,
		remove: 'Entfernen',
		removeConfirm: (name) => `„${name}“ aus der App entfernen? In Signavio ändert sich nichts.`,
		changeSummary: (n) =>
			[
				n.added > 0 && `${stepsDe(n.added)} hinzugefügt`,
				n.removed > 0 && `${n.removed} entfernt`,
				n.changed > 0 && `${n.changed} geändert`
			]
				.filter(Boolean)
				.join(', '),
		revisions: (from, to) => (from === to ? `Revision ${to}` : `Revision ${from} bis ${to}`),
		differs: {
			name: 'Name',
			kind: 'Art',
			lane: 'Lane',
			flow: 'Verbindungen',
			details: 'Beschreibung, Attribute oder Daten'
		},
		models: 'Modelle in Signavio',
		workspaceOn: (server) => `Der Workspace auf ${server}`,
		searchPlaceholder: 'Teil des Namens',
		searchName: 'Modelle nach Name suchen',
		backToFolders: 'Zurück zu den Ordnern',
		matching: (text) => `Modelle, die zu „${text}“ passen`,
		folder: 'Ordner',
		workspace: 'Workspace',
		folders: 'Ordner',
		noMatch: 'Kein Modell passt.',
		openFolder: 'Öffne einen Ordner, um seine Modelle zu sehen.',
		empty: 'Dieser Ordner ist leer.',
		noModels: 'Keine Modelle direkt in diesem Ordner.',
		model: 'Modell',
		type: 'Typ',
		changed: 'Geändert',
		importedAt: (revision) => `Importiert in Revision ${revision}`,
		notBpmn: 'Kein BPMN-Diagramm',
		showStepsOf: (name) => `Die Schritte von ${name} anzeigen`,
		importedFirst: (r) =>
			`„${r.name}“ importiert${r.revision === undefined ? '' : ` in Revision ${r.revision}`}: ${stepsDe(r.steps)}.`,
		importedAgain: (name, revisions, summary) =>
			`„${name}“ erneut importiert${revisions ? ` (${revisions})` : ''}: ${summary}.`,
		noChange: (name) => `„${name}“ erneut importiert: Kein Schritt hat sich geändert.`,
		added: 'Hinzugefügt:',
		removed: 'Entfernt:',
		changedStep: 'Geändert:',
		isNow: (was, now) => `${was} heißt jetzt ${now}`,
		toCheck: 'Zu prüfende Tests:',
		stepsOf: (name) => `Schritte von ${name}`,
		asImported: 'Wie importiert',
		inSignavio: 'Jetzt in Signavio',
		tasks: (n) => tasksDe(n),
		factsApp: (r) =>
			`Revision ${r.revision}, importiert am ${r.when}${r.by ? ` von ${r.by}` : ''}.`,
		factsSignavio: (revision, when) => `Revision ${revision}, geändert am ${when}.`,
		inApp: (revision, when) => `In der App: Revision ${revision}, importiert am ${when}.`,
		importAgain: 'Erneut importieren',
		lastChangeBrought: (revisions) =>
			`Was die letzte Änderung gebracht hat${revisions ? ` (${revisions})` : ''}:`,
		lostSteps:
			'Tests sind mit Schritten verknüpft, die dieser Prozess nicht hat, zum Beispiel weil sie in Signavio entfernt wurden:',
		copied: (onClipboard, name) =>
			`${onClipboard ? 'Link kopiert' : 'Der Link'} für „${name}“. Er kommt in den Test zwischen den Titel und die Funktion:`,
		number: 'Nr.',
		step: 'Schritt',
		kind: 'Art',
		lane: 'Lane',
		goesOn: 'Geht weiter zu',
		inside: (name) => `in ${name}`,
		aSubprocess: 'einem Teilprozess',
		copyName: (title) => `Link für ${title} kopieren`,
		copyHint: 'Die Zeile kopieren, die einen Test mit diesem Schritt verknüpft',
		copy: 'Link kopieren',
		notLinkable: 'Nicht verknüpfbar: Seine ID enthält Zeichen, die ein Link nicht aufnimmt'
	},

	settings: {
		technical:
			'Hier gespeicherte Werte kommen in den Anmeldedatenspeicher dieses Computers (Schlüsselbund unter macOS, Anmeldeinformationsverwaltung unter Windows, der Schlüsselring unter Linux), nicht in eine Datei im Projekt. Sie gelten für Läufe und Aufzeichnungen, die aus dieser App gestartet werden, und werden nie wieder angezeigt. Ein hier gespeicherter Wert hat Vorrang vor `sap-tests/.env`.',
		plain:
			'Sag der App, wo dein SAP-Testsystem ist und mit welchem Benutzer sie sich anmelden soll. Alles liegt im Passwortspeicher dieses Computers und wird nie wieder angezeigt, auch hier nicht. Nimm ein Testsystem und einen Testbenutzer, nie deine persönliche Anmeldung.',
		systemsError:
			'Die Liste der Systeme, bei denen sich die Tests anmelden, lässt sich nicht lesen; bis sie korrigiert ist, kann kein Test laufen.',
		noStoreTechnical:
			'Auf diesem Rechner gibt es keinen Anmeldedatenspeicher, daher lässt sich hier nichts speichern. Trag die Werte stattdessen in `sap-tests/.env` ein.',
		noStorePlain:
			'Dieser Computer hat keinen Passwortspeicher, daher lässt sich hier nichts speichern. Bitte die Person, die diese App installiert hat, die Verbindung für dich einzutragen.',
		adminOnly: 'Nur ein Admin kann diese Einstellungen ändern.',
		hostChangedTechnical: (names) =>
			`Die URL zeigt jetzt auf einen anderen Host, daher wurden die gespeicherten Werte ${names} entfernt. Gib die Anmeldedaten für das neue System ein.`,
		hostChangedPlain:
			'Die Adresse zeigt jetzt auf ein anderes System, daher wurden der gespeicherte Benutzername und das Passwort entfernt. Gib sie für das neue System erneut ein.',
		and: ' und ',
		source: {
			keychain: 'Hier gespeichert',
			file: 'Aus .env',
			process: 'Aus der Umgebung'
		},
		saved: 'Gespeichert',
		byAdmin: 'Von deinem Admin gesetzt',
		notUsed: 'Nicht verwendet',
		notSet: 'Nicht gesetzt',
		alreadySet: 'Schon gesetzt. Tipp hier, um es zu ersetzen',
		remove: 'Entfernen',
		withheldKeychain:
			'Das wurde für eine andere Adresse gespeichert als die, die dieses System jetzt hat, und wird daher nicht verwendet. Gib es für diese Adresse erneut ein.',
		withheldTechnical: (name, where) =>
			`${name} ist ${where === 'file' ? 'in sap-tests/.env' : 'in der Umgebung'} gesetzt, wird aber nicht verwendet: Es gehört zu der dort gesetzten URL, und die hier gespeicherte URL zeigt auf einen anderen Host. Speichere es hier für diesen Host.`,
		withheldPlain:
			'Dein Admin hat das für eine andere Adresse gesetzt als die hier gespeicherte, daher wird es nicht verwendet. Gib es hier für diese Adresse ein.',
		field: {
			url: 'Webadresse',
			user: 'Benutzername',
			password: 'Passwort',
			client: 'Mandant',
			clientHint: 'Drei Ziffern, zum Beispiel 100'
		},
		system: {
			urlHint: 'https://dein-testsystem.example.com',
			userHint: 'Ein Testbenutzer, der sich nur mit einem Passwort anmeldet',
			testUser: (id: string) => `Testbenutzer ${id}`,
			testUserPassword: (id: string) => `Passwort von ${id}`,
			onTarget: (system: string, target: string, isProtected: boolean) =>
				`${system}: ${target}${isProtected ? ' (geschützt)' : ''}`,
			testUserHint: (roles: string[], language?: string) =>
				(roles.length > 0
					? `Optional: ein Benutzer mit der Rolle ${roles.join(', ')}`
					: 'Optional: ein Benutzer ohne Testrolle') +
				(language ? `, angemeldet in der Sprache ${language}` : '')
		},
		api: {
			title: 'SAP-Services (API)',
			subtitle:
				'Optional: nur für Tests, die SAP-Services direkt aufrufen. Sie legen Daten an und ändern sie, nimm also ein Entwicklungssystem',
			urlHint: 'https://dein-entwicklungssystem.example.com (ohne Pfad)'
		},
		idoc: {
			title: (system) => `IDocs nach ${system}`,
			subtitle: (system) =>
				`Optional: wohin der Mock-IDoc-Empfänger IDocs nach ${system} schickt, über HTTPS wie SAP Cloud Integration. Starte den Empfänger nach einer Änderung neu`,
			urlHint: 'https://dein-entwicklungssystem.example.com:44300 (ohne Pfad)',
			userHint: 'Ein Benutzer, der IDocs buchen darf (eingehend)'
		},
		octane: {
			title: 'OpenText Octane',
			subtitle:
				'Optional: nur um Testfälle aus Octane zu importieren (Aus Octane importieren). Nur diese App verwendet sie, nie ein Testlauf',
			urlHint: 'https://octane.example.com (ohne /ui)',
			sharedSpace: 'Shared Space',
			sharedSpaceHint: 'Die erste Zahl nach ?p= in einem Link zu Octane',
			workspace: 'Workspace',
			workspaceHint: 'Die zweite Zahl nach ?p= in einem Link zu Octane',
			clientId: 'API-Client-ID',
			clientIdHint: 'Ein API-Zugriffsschlüssel des Workspace, der Tests lesen darf',
			clientSecret: 'API-Client-Secret'
		},
		uft: {
			title: 'UFT-Tests in Git',
			subtitle:
				'Optional: nur um UFT-Tests aus einem Git-Repository in diese App zu holen (Von UFT umziehen). Nur diese App verwendet sie, nie ein Testlauf',
			repository: 'Repository',
			repositoryHint: 'https://git.example.com/org/uft-tests.git',
			branch: 'Branch',
			branchHint: 'Leer: der Standard-Branch des Repositorys',
			userHint: 'Für das Token; leer: git (GitHub: x-access-token)',
			token: 'Zugriffstoken',
			tokenHint: 'Ein Token, das das Repository lesen darf'
		},
		signavio: {
			title: 'SAP Signavio',
			subtitle:
				'Optional: nur um Prozessmodelle aus SAP Signavio Process Manager zu lesen (Prozesse aus Signavio). Nur diese App verwendet sie, nie ein Testlauf',
			urlHint: 'Der Host, auf dem du Signavio öffnest, zum Beispiel https://editor.signavio.com',
			tenant: 'Workspace-ID',
			tenantHint: 'In Signavio: Hilfe > Workspace-Informationen',
			user: 'Technischer Benutzer',
			userHint:
				'Die E-Mail-Adresse eines Benutzers mit der Lizenz „API Edition“, kein Single-Sign-on-Benutzer'
		},
		browser: {
			title: 'Browser',
			subtitle: 'Optional',
			chromium: 'Chromium-Pfad',
			chromiumHint: 'Nur wo playwright install nicht herunterladen kann',
			selfSigned: 'Das selbstsignierte Zertifikat akzeptieren von',
			selfSignedHint:
				'Host oder IP eines SAP-Testsystems (Trial), z. B. 203.0.113.10. Sein Browser überspringt dann alle Zertifikatsprüfungen (README)'
		}
	},

	aiProvider: {
		title: 'KI-Anbieter',
		off: 'Aus',
		offTechnical:
			'Die KI-Funktionen sind aus. Sie laufen nur über Vertex AI oder Microsoft Foundry der Firma: Setz `TEST_APP_AI` auf `vertex` oder `foundry`.',
		offPlain:
			'Die KI-Funktionen sind aus. Sie laufen nur über Vertex AI oder Microsoft Foundry der Firma; dein Admin kann sie einschalten.',
		model: 'Modell:',
		anthropic:
			'Nur für lokale Tests mit den Demo-Tests. Mit den Systemen der Firma läuft die KI über Vertex AI oder Microsoft Foundry.',
		missing: 'Es fehlt noch:',
		check: 'Verbindung prüfen',
		checkHint: 'Schickt eine kurze Testnachricht, nichts aus einem Test oder einem System.',
		answered: (r) =>
			`${r.model} hat in ${r.seconds} „${r.reply}“ geantwortet${r.tokens ? ` (${r.tokens.in} Tokens hinein, ${r.tokens.out} heraus)` : ''}.`,
		noAnswer: (error) => `Keine Antwort: ${error}`
	},

	aiAssistants: {
		title: 'KI-Assistenten',
		subtitle:
			'Aus, bis ein Admin sie einschaltet: Sie schicken, was die SAP-Masken zeigen, an den KI-Anbieter. Wer einen ausschaltet, stoppt, woran er gerade arbeitet',
		assistant: {
			planner: {
				title: 'Planner',
				what: 'Unter „Test aufzeichnen“: klickt sich selbst durch eine Anwendung, mit den Rechten eines Testbenutzers, und schreibt einen Testplan.'
			},
			generator: {
				title: 'Generator',
				what: 'Unter „Test aufzeichnen“: geht einen Plan in der Anwendung durch und schreibt seine Tests, die ein Mensch liest, bevor sie laufen.'
			},
			healer: {
				title: 'Healer',
				what: 'Bei einem fehlgeschlagenen Test eines Laufs: sucht die Ursache und schlägt eine Reparatur des Tests vor, die ein Mensch liest, bevor sie läuft.'
			}
		},
		fixedTechnical: (on, setting) =>
			`Durch \`${setting}\` fest ${on ? 'eingeschaltet' : 'ausgeschaltet'}, gesetzt dort, wo die App gestartet wird.`,
		fixedPlain:
			'Festgelegt von der Person, die diese App installiert hat; hier lässt es sich nicht ändern.'
	},

	people: {
		title: 'Personen',
		subtitle: 'Wer sich anmelden kann. Admins ändern diese Einstellungen und laden andere ein.',
		name: 'Name',
		role: 'Rolle',
		passkeys: 'Passkeys',
		lastSignIn: 'Letzte Anmeldung',
		never: 'nie',
		blocked: (name) => `${name} (gesperrt)`,
		roles: { admin: 'Admin', member: 'Mitglied' },
		makeMember: 'Zum Mitglied machen',
		makeAdmin: 'Zum Admin machen',
		block: 'Sperren',
		unblock: 'Entsperren',
		remove: 'Entfernen',
		removeConfirm: (who) =>
			`${who} entfernen? Die Passkeys und offenen Einladungen dieser Person funktionieren sofort nicht mehr.`,
		invite: 'Einladen',
		theirName: 'Name der Person',
		member: 'Mitglied',
		admin: 'Admin',
		createInvite: 'Einladungslink erstellen',
		sendLink: (name, until) =>
			`Schick diesen Link an ${name}. Er funktioniert einmal, bis ${until}, und wird nicht wieder angezeigt:`,
		openInvite: 'Offene Einladung',
		from: 'Von',
		worksUntil: 'Gültig bis',
		revoke: 'Zurückziehen',
		activity: 'Aktivität',
		activitySub:
			'Anmeldungen, Läufe, Aufzeichnungen und Änderungen, die neuesten zuerst. Bleibt auf diesem Computer.',
		when: 'Wann',
		who: 'Wer',
		what: 'Was'
	},

	signin: {
		title: 'Anmelden',
		byAddress:
			'Ein Passkey gehört zu einem Namen, nicht zu einer Adresse, also öffne die App als localhost.',
		openLocalhost: 'Als localhost öffnen',
		failed: 'Das hat nicht geklappt.',
		setup: 'Noch ist niemand registriert. Leg das erste Konto an: Es wird das Admin-Konto.',
		recover:
			'Admin-Zugang wiederherstellen: Das legt ein neues Admin-Konto mit einem neuen Passkey an. Entferne das alte Konto danach unter Einstellungen → Personen.',
		yourName: 'Dein Name',
		create: 'Passkey anlegen',
		welcome: (name) =>
			`Willkommen, ${name}. Leg einen Passkey an, um dich bei SAP Test Lab anzumelden.`,
		inviteInvalid: 'Dieser Einladungslink gilt nicht mehr. Bitte einen Admin um einen neuen.',
		recoverInvalid:
			'Dieser Wiederherstellungslink gilt nicht mehr. Starte die App mit TEST_APP_RECOVERY=on neu, um einen neuen zu bekommen, oder mit TEST_APP_RECOVERY=force, solange es noch einen Admin gibt.',
		needsSetup:
			'Noch ist niemand registriert. Das Log des Servers zeigt einen Link, um das erste Konto anzulegen.',
		signIn: 'Mit einem Passkey anmelden',
		noPasskey: 'Noch keinen Passkey? Bitte einen Admin um einen Einladungslink.',
		banned: 'Dein Zugang ist gesperrt. Wende dich an einen Admin von SAP Test Lab.',
		refused: {
			cancelled:
				'Der Passkey-Dialog wurde geschlossen oder ist abgelaufen. Versuche es noch einmal.',
			previouslyRegistered: 'Dieser Passkey ist schon registriert. Melde dich damit an.',
			unknownPasskey:
				'Diese App kennt den Passkey nicht. Melde dich mit einem an, den du hier erstellt hast, oder bitte einen Admin um einen Einladungslink.',
			notChecked: 'Der Passkey konnte nicht geprüft werden. Versuche es noch einmal.',
			tooLong:
				'Die Anmeldung hat zu lange gedauert, oder die Seite wurde neu geöffnet. Versuche es noch einmal.',
			notCreated: 'Der Passkey konnte nicht erstellt werden. Versuche es noch einmal.',
			noSession: 'Die Anmeldung hat nicht geklappt. Versuche es noch einmal.',
			notAllowed:
				'Dieser Passkey kann hier nicht registriert werden. Bitte einen Admin um einen neuen Einladungslink.'
		}
	},

	server: {
		run: {
			noPlace: (runs) =>
				runs === 1
					? 'Ein Lauf läuft gerade, und es läuft nur einer zugleich.'
					: `${runs} Läufe laufen gerade, so viele wie zugleich laufen (TEST_APP_MAX_RUNS).`,
			sameSystem: (system, run) =>
				`Lauf ${run} läuft auf ${system}; ein zweiter Lauf dort würde seine Anmeldung ersetzen.`,
			playwrightMissing: (dir) =>
				`Playwright ist in ${dir} nicht installiert. Führe im Hauptordner des Repositorys „bun run setup“ aus.`,
			targetUnknown: (target) =>
				`Kein System in systems.json hat das Ziel „${target}“. Wähle oben in der Leiste ein anderes Ziel.`,
			targetMissing: (target, systems) =>
				`${systems} hat in systems.json kein Ziel „${target}“, und dieser Lauf würde sich dort anmelden. Wähle ein anderes Ziel, oder starte nur Tests anderer Systeme.`,
			protectedConfirm: (target) => `${target} ist geschützt: Der Lauf dort muss bestätigt werden.`,
			protectedAdmin: 'Nur ein Admin kann einen Lauf auf einem geschützten Ziel starten.',
			checkProtectedAdmin:
				'Nur ein Admin kann die Systeme auf einem geschützten Ziel prüfen: Die Prüfung meldet sich dort als jeder Testbenutzer an.',
			onlyDestructive: (target, tests) =>
				`Jeder Test dieses Laufs ist mit @destructive gekennzeichnet, und ${target} ist geschützt: Solche Tests laufen dort nie (${tests}). Wähle ein anderes Ziel.`,
			notImported: 'Dieser Prozess ist nicht importiert.',
			noTestLinked: (about) => `Mit ${linkedToDe(about)} ist kein Test verknüpft.`,
			tooManyLinked: (max, about) =>
				`Mehr als ${max} Tests in Dateien, die nur zum Teil mit ${linkedToDe(about)} verknüpft sind: Führe einen seiner Schritte aus oder die Dateien auf der Seite Tests.`
		},
		runQueue: {
			full: (max) =>
				`Schon ${max} Läufe warten in der Warteschlange. Starte diesen, wenn weniger warten.`,
			othersWait:
				'Läufe auf demselben System warten in der Warteschlange. Starte diesen, wenn sie gelaufen sind, oder nimm sie auf der Seite „Ergebnisse“ aus der Warteschlange.',
			gone: 'Dieser Lauf ist nicht mehr in der Warteschlange.',
			yoursFull: (max) =>
				`Du hast schon ${max} Läufe in der Warteschlange. Starte diesen, wenn einer davon gelaufen ist, oder nimm einen heraus.`,
			notYours:
				'Nur die Person, die diesen Lauf gestartet hat, oder ein Admin kann ihn aus der Warteschlange nehmen.',
			queuedUnsigned:
				'Dieser Lauf wurde eingereiht, als die Anmeldung aus war, und jetzt ist sie an. Starte ihn neu.',
			queuedGone:
				'Die Person, die diesen Lauf gestartet hat, kann sich nicht mehr anmelden, daher ist er nicht gestartet.'
		},
		testSets: {
			fileBroken: (problem) =>
				`sap-tests/test-sets.json kann nicht gelesen werden, daher wird kein Testset gespeichert, bis die Datei korrigiert ist: ${problem}`,
			nameTaken: (name) => `Es gibt schon ein Testset „${name}“. Wähle einen anderen Namen.`,
			gone: 'Dieses Testset gibt es nicht mehr: Es wurde vielleicht inzwischen gelöscht.',
			noTests: (name) =>
				`Das Testset „${name}“ wählt zurzeit keinen Test, daher startet kein Lauf.`,
			tooMany: (name, entries, max) =>
				`Das Testset „${name}“ wählt ${entries} Dateien und Tests, ein Lauf nimmt höchstens ${max}. Grenze seine Regeln ein.`
		},
		review: {
			generatorWaits: (title, files) =>
				`Die Tests, die der Generator aus ${title} (${files}) geschrieben hat, wurden noch nicht gelesen. Öffne „Test aufzeichnen“, „Von der KI schreiben lassen“, lies sie und führe sie aus, behalte oder verwirf sie`,
			healerWaits: (title, files, runId) =>
				`Die Reparatur des Healers an „${title}“ (${files}) wurde noch nicht gelesen. Öffne ihren Lauf (${runId}), lies den Diff und klicke auf „Reparierten Test ausführen“, oder verwirf die Reparatur`,
			unreadable: (record, problem) =>
				`Die Liste des ungelesenen Testcodes, den ein KI-Assistent geschrieben hat (${record}), lässt sich nicht lesen, daher läuft kein Testcode: ${problem}`,
			loadedByOthers: (waiting, file) =>
				`${waiting}. Dabei wurde ${file} geändert, das auch andere Tests laden, daher läuft bis dahin kein Test.`,
			notReadYet: (file) => `${file} wurde noch nicht gelesen`,
			namedBy: (waiting, file, names) =>
				`${waiting}. ${file} nennt ${names} und könnte diesen Code also laden: Bis dahin läuft kein Test.`,
			untilThen: (waiting, file) => `${waiting}; bis dahin läuft ${file} nicht.`,
			nobodyRead: (file) =>
				`${file} enthält Code, den noch niemand gelesen hat, und läuft daher nicht.`
		},
		odata: {
			lost: 'Der OData-Mock hat aufgehört zu laufen',
			stopped: 'Der OData-Mock wurde gestoppt',
			blocked: (what) =>
				`${what}, während die API-Tests auf ihn eingestellt waren, daher startet kein Lauf: Sie würden stattdessen das SAP-System aus den Einstellungen aufrufen. Starte den Mock auf der Seite Mock OData erneut, das stellt die API-Tests wieder auf ihn um, oder lass dort einen Admin bestätigen, dass sie das SAP-System aufrufen dürfen.`,
			switchedOff:
				'Die API-Tests wurden vom OData-Mock auf das SAP-System aus den Einstellungen umgestellt, daher startet kein Lauf, bis das bestätigt ist. Lass einen Admin sie auf der Seite Mock OData wieder auf den Mock umstellen oder dort bestätigen, dass sie das SAP-System aufrufen dürfen; den Mock zu stoppen und neu zu starten, stellt die API-Tests ebenfalls wieder auf ihn um.'
		},
		ai: {
			adminsOnly:
				'Nur ein Admin kann die KI-Assistenten verwenden und ihre Sitzungen sehen: Sie zeigen, was die Masken der Anwendung enthalten.',
			healerAdminsOnly: 'Nur ein Admin kann den Healer verwenden.',
			plannerOff:
				'Der Planner ist aus. Er erkundet die Anwendung selbstständig, mit den Rechten eines Testbenutzers, und schickt, was die Masken zeigen, an den KI-Anbieter der App (TEST_APP_AI); daher schaltet ein Admin ihn ein, sobald das genehmigt ist: Einstellungen, „KI-Assistenten“ (oder TEST_APP_PLANNER=on dort, wo die App gestartet wird).',
			generatorOff:
				'Der Generator ist aus. Er geht die Anwendung selbstständig durch, mit den Rechten eines Testbenutzers, und schickt, was die Masken zeigen, an den KI-Anbieter der App (TEST_APP_AI); daher schaltet ein Admin ihn ein, sobald das genehmigt ist: Einstellungen, „KI-Assistenten“ (oder TEST_APP_GENERATOR=on dort, wo die App gestartet wird).',
			healerOff:
				'Der Healer ist aus. Er schickt den Test, seinen Fehler und was die SAP-Masken zeigen an den KI-Anbieter der App (TEST_APP_AI); daher schaltet ein Admin ihn ein, sobald das genehmigt ist: Einstellungen, „KI-Assistenten“ (oder TEST_APP_HEALER=on dort, wo die App gestartet wird).',
			healerNeedsProvider:
				'Der Healer erreicht Claude über den KI-Anbieter der App: Setz TEST_APP_AI auf vertex oder foundry. Nur eine lokale App darf die Claude-Anmeldung ihres Computers verwenden.',
			needs: (names) => `Die KI braucht noch ${names.join(' und ')}.`,
			otherProject: (name) =>
				`${AGENT_DE[name]} funktioniert nur mit dem Testprojekt in diesem Repository (SAP_TESTS_DIR zeigt woandershin).`,
			definitionMissing: (name, file) => `Die Definition ${AGENT_OF_DE[name]} fehlt: ${file}.`,
			needsBun: (name) =>
				`${AGENT_DE[name]} braucht die App auf Bun aus diesem Repository (er startet src/lib/server/healer-mask.ts).`,
			playwrightMissing:
				'Playwright ist nicht installiert. Führe im Hauptordner des Repositorys „bun run setup“ aus.'
		},
		aiStatus: {
			badProvider:
				'TEST_APP_AI muss off, vertex oder foundry sein (oder anthropic für lokale Tests). Die KI wird nur über Vertex AI oder Microsoft Foundry der Firma verwendet.',
			badModel: 'TEST_APP_AI_MODEL darf nur Buchstaben, Ziffern und . - _ @ enthalten.',
			badResource:
				'ANTHROPIC_FOUNDRY_RESOURCE muss der Name der Foundry-Ressource sein (Buchstaben, Ziffern und Bindestriche), nicht ihre Adresse.',
			anthropicLocal:
				'TEST_APP_AI=anthropic ist nur für lokale Tests: nicht mit Anmeldung und nicht mit HOST im Netzwerk. Verwende dort vertex oder foundry.',
			vertex: (project, location) => `Vertex AI, Projekt ${project}, Region ${location}`,
			foundry: (resource) => `Microsoft Foundry, Ressource ${resource}`,
			anthropic: 'Anthropic API, nur für lokale Tests'
		},
		setup: {
			octaneUrl: 'OCTANE_URL ist keine Webadresse wie https://octane.example.com.',
			octaneHttps:
				'OCTANE_URL muss mit https:// beginnen. Über http:// ginge der API-Zugriffsschlüssel unverschlüsselt durchs Netz; nur eine Adresse auf diesem Computer (localhost) darf http:// verwenden.',
			octaneNumber: (name) =>
				`${name} muss eine Zahl sein: in einem Link zu Octane ?p=<Shared Space>/<Workspace>.`,
			signavioUrl: 'SIGNAVIO_URL ist keine Webadresse wie https://editor.signavio.com.',
			signavioHttps:
				'SIGNAVIO_URL muss mit https:// beginnen. Über http:// ginge das Passwort unverschlüsselt durchs Netz; nur eine Adresse auf diesem Computer darf http:// verwenden.',
			signavioTenant:
				'SIGNAVIO_TENANT muss die Workspace-ID sein, nur Buchstaben und Ziffern: in Signavio unter Hilfe > Workspace-Informationen.',
			gitUrl:
				'UFT_GIT_URL muss die HTTPS-Adresse des Repositorys sein, z. B. https://github.com/org/uft-tests.git.',
			gitHttps:
				'UFT_GIT_URL muss mit https:// beginnen: Das Zugriffstoken ginge sonst unverschlüsselt durchs Netz.',
			gitCredentials:
				'UFT_GIT_URL darf keinen Benutzer und kein Token enthalten: Trag sie in UFT_GIT_USER und UFT_GIT_TOKEN ein.',
			correctIt: (problem) => `${problem} Korrigiere es auf der Seite Einstellungen.`,
			octaneNotSetUp: (names) =>
				`Octane ist noch nicht eingerichtet. Setz ${names} auf der Seite Einstellungen.`,
			signavioNotSetUp: (names) =>
				`Signavio ist noch nicht eingerichtet. Setz ${names} auf der Seite Einstellungen.`
		},
		notes: {
			uftNoTest:
				'Kein UFT-Test gefunden: Ein Test ist ein Ordner mit den Ordnern Action0, Action1, …, jeder mit einer Script.mts.',
			uftNoRepository:
				'Kein Objekt-Repository als XML gefunden. UFT hält sie in Binärdateien (ObjectRepository.bdb, *.tsr), die der Import nicht lesen kann: Exportiere sie in UFT (Object Repository Manager › File › Export to XML) neben die Tests, dann kennt der Import die technischen Namen der Felder.',
			uftKept: (file) =>
				`Die Testdatei wurde schon früher importiert und bleibt, wie sie ist: ${file}.`,
			octaneCalls: (calls) => `Ruft ${calls} auf: Diese Schritte werden nicht importiert.`,
			octaneNoSteps: 'Der Test hat in Octane keine Schritte.',
			octaneImportedBefore: (file) => `Seine Testdatei wurde schon früher importiert: ${file}.`,
			bpNoSteps: 'Das Testverfahren hat im Skript keine Schritte.',
			bpImportedBefore: (file) => `Seine Testdatei wurde schon früher importiert: ${file}.`
		},
		auth: {
			inviteUsed: 'Diese Einladung wurde schon verwendet.',
			recoveryUsed: 'Dieser Wiederherstellungslink wurde schon verwendet.',
			signInOff: 'Die Anmeldung ist aus.',
			inviteGone: 'Diese Einladung wurde schon verwendet, ist abgelaufen oder wurde zurückgezogen.',
			noPerson: 'Diese Person gibt es nicht.',
			adminOnly: 'Nur ein Admin kann das tun.',
			linkInvalid: 'Dieser Link ist nicht (mehr) gültig. Bitte einen Admin um eine Einladung.',
			namesFixed: 'Namen können nicht geändert werden.',
			freshForPasskey: 'Melde dich erneut an, um einen Passkey hinzuzufügen.',
			freshForAdminInvite: 'Melde dich erneut an, um einen Admin einzuladen.',
			usePeople: 'Verwende dafür die Einstellungen unter „Personen“.',
			roleValues: 'Die Rolle ist admin oder member.',
			lastAdminRole: 'Der letzte Admin behält die Rolle.',
			lastAdminAccess: 'Der letzte Admin behält den Zugang.'
		},
		commands: {
			resultGone: 'Dieses Ergebnis gibt es nicht mehr.',
			nothingWaiting: 'Davon wartet nichts darauf, gelesen zu werden.',
			onlyStarter: (name) =>
				`Nur ${name ?? 'wer sie gestartet hat,'} oder ein Admin kann diese Aufzeichnung stoppen.`,
			couldNotSave: (name, reason) => `${name} konnte nicht gespeichert werden: ${reason}`,
			couldNotRemove: (name, reason) => `${name} konnte nicht entfernt werden: ${reason}`
		},
		octane: {
			signIn: 'Anmeldung bei Octane',
			signOut: 'Abmeldung',
			search: 'Suche in Octane',
			readTests: 'Lesen der Tests',
			readSteps: (id) => `Lesen der Schritte von Test ${id}`,
			tooLarge: (what, mb) =>
				`${what}: Die Antwort von Octane ist größer als ${mb} MB und wurde nicht gelesen.`,
			keyRefused: (what) =>
				`${what}: Octane hat den API-Zugriffsschlüssel (Client-ID und Secret) nicht angenommen, oder die Sitzung ist abgelaufen.`,
			noAccess: (what) =>
				`${what}: Der API-Zugriffsschlüssel hat keinen Zugriff auf Shared Space oder Workspace (403).`,
			answered: (what, status, detail) =>
				`${what}: Octane hat mit ${status} geantwortet${detail ? `: ${detail}` : ''}`,
			unreachable: (what, origin, reason) => `${what}: ${origin} ist nicht erreichbar (${reason}).`,
			redirected: (what, target) =>
				`${what}: Octane hat auf ${target ?? 'eine andere Seite'} umgeleitet. Prüfe die Adresse in den Einstellungen: der Server selbst, ohne /ui.`,
			noCookie: 'Anmeldung bei Octane: Die Antwort enthielt kein Sitzungs-Cookie.',
			notTests: (what) => `${what}: Die Antwort von Octane ist keine Liste von Tests.`,
			idsAreNumbers: 'Octane-IDs sind Zahlen.',
			notScript: (what) => `${what}: Die Antwort von Octane ist kein Skript.`,
			noSystem: (folder) => `Kein System in systems.json zeichnet in tests/${folder} auf.`,
			unknownTests: (ids) => `Octane hat in diesem Workspace keinen Test ${ids}.`,
			onlyManual: (tests) =>
				`Nur manuelle und Gherkin-Tests haben Schritte zum Importieren, nicht ${tests}.`,
			unknownKind: 'unbekannt',
			invalidName: 'Ungültiger Dateiname.'
		},
		bestPractices: {
			noSystem: (folder) => `Kein System in systems.json zeichnet in tests/${folder} auf.`,
			noScopeItem: 'Das Scope Item fehlt, oder es ist keine ID wie BD9.',
			noProcedure: (n) => `Das Skript hat kein Testverfahren ${n}.`,
			invalidName: 'Ungültiger Dateiname.'
		},
		signavio: {
			signIn: 'Anmeldung bei Signavio',
			readFolders: 'Lesen der Ordner des Workspace',
			readFolder: 'Lesen des Ordners',
			search: 'Suche in Signavio',
			readModel: 'Lesen des Modells',
			readDiagram: 'Lesen des Diagramms',
			tooLarge: (what) => `${what}: Die Antwort ist größer, als die App liest.`,
			incomplete: (what, reason) =>
				`${what}: Die Antwort von Signavio kam nicht vollständig an (${reason}).`,
			refused: (what) =>
				`${what}: Signavio hat Benutzer und Passwort nicht angenommen, oder die Sitzung ist abgelaufen. ${SSO_HINT_DE}`,
			noAccess: (what) => `${what}: Der Benutzer hat in Signavio keinen Zugriff darauf (403).`,
			unknown: (what) => `${what}: Signavio kennt es nicht (404).`,
			answered: (what, status, said) =>
				`${what}: Signavio hat mit ${status} geantwortet${said ? `: ${said}` : ''}`,
			unreachable: (what, url, reason) => `${what}: ${url} ist nicht erreichbar (${reason}).`,
			redirected: (what, host) =>
				`${what}: Signavio hat die Anfrage an ${host ?? 'eine andere Seite'} weitergegeben, wie bei einer Anmeldung im Browser. ${SSO_HINT_DE} Prüfe auch die Adresse in den Einstellungen: nur der Host des Workspace.`,
			notEntries: (what) => `${what}: Die Antwort von Signavio ist keine Liste von Einträgen.`,
			notToken: (what) => `${what}: Die Antwort ist kein Sitzungstoken. ${SSO_HINT_DE}`,
			noCookie: (what) => `${what}: Die Antwort enthielt kein Sitzungs-Cookie.`,
			folderId: 'Eine Ordner-ID von Signavio hat nur Buchstaben und Ziffern.',
			modelId: 'Eine Modell-ID von Signavio hat nur Buchstaben und Ziffern.',
			notModel: (what) => `${what}: Die Antwort von Signavio ist kein Modell.`,
			noBpmnExport: (what) =>
				`${what}: Signavio hat für dieses Modell keinen Export als BPMN 2.0. Nur BPMN-Diagramme haben einen.`,
			notBpmn: (what) => `${what}: Die Antwort von Signavio ist kein BPMN-2.0-XML.`,
			sharedDocuments: 'Gemeinsame Dokumente',
			myDocuments: 'Meine Dokumente',
			doctype: 'Das Diagramm deklariert einen Dokumenttyp, den die App nicht liest.',
			notXml: (reason) => `Das Diagramm ist kein wohlgeformtes XML: ${reason}`,
			noDefinitions: 'Das Diagramm ist kein BPMN-2.0-XML: Es hat keine definitions.',
			noSteps:
				'Das Diagramm hat keine Schritte: Darin wurde keine Aufgabe, kein Gateway und kein Ereignis gefunden.',
			notImported: 'Dieser Prozess ist nicht importiert.',
			savedDuringImport:
				'Das Diagramm wurde während des Imports in Signavio gespeichert. Importiere es erneut.',
			noPlanName: (model) => `Nach dem Modell ${model} kann kein Plan benannt werden.`
		},
		uft: {
			tooMuch: (files, millions) =>
				`Der Ordner enthält mehr, als der Import auf einmal liest (${files} Dateien, ${millions} Millionen Zeichen). Importiere einen Teil davon.`,
			uploadGone: 'Dieser Upload ist nicht mehr da. Wähle den Ordner erneut.',
			notInUpload: (path) => `Keine Datei innerhalb des Uploads: ${path}`,
			uploadTooMuch: (files) =>
				`Der Ordner enthält mehr, als der Import auf einmal liest (${files} Dateien). Lade einen Teil davon hoch.`,
			gitMissing:
				'Git ist auf dem Server nicht installiert: Die App braucht den Befehl git in ihrem PATH.',
			readGitFirst: 'Lies zuerst die Tests aus Git.',
			noSystem: (folder) => `Kein SAP-System in systems.json zeichnet in tests/${folder} auf.`,
			noTest: (path) => `Die Quelle hat keinen UFT-Test ${path || '(ihren Hauptordner)'}.`,
			invalidName: 'Ungültiger Dateiname.'
		},
		uftNote: {
			actionsByNumber:
				'Der Ablauf ruft seine Actions über ihren Namen auf; welcher Ordner welche Action enthält, steht in der binären Datei Test.tsp, daher wurden sie in der Reihenfolge ihrer Nummern zugeordnet. Prüfe, dass jeder Schritt die richtige Action enthält.',
			repositoryNotRead: (problem) => `Objekt-Repository nicht gelesen: ${problem}`,
			iterations: (action, rows) =>
				`UFT führt die Action „${action}“ für die Zeilen ${rows} ihres Datenblatts aus; der Test führt sie einmal aus.`,
			dataSheet:
				'UFT führt einen Test einmal für jede Zeile seines globalen Datenblatts aus (außer er ist auf eine Iteration eingestellt); die Testdatei führt ihn einmal aus, mit den Werten in DATA.'
		},
		workflow: {
			giveAddress: 'Gib die Adresse der Anwendung an.',
			secretInAddress:
				'Die Adresse enthält ein Passwort aus den Einstellungen. Gib die Adresse ohne es an.',
			describe: 'Beschreibe den Geschäftsprozess, der getestet werden soll.',
			gone: 'Diesen Workflow gibt es nicht.',
			cancelled: 'Dieser Workflow wurde abgebrochen.',
			planning:
				'Der Planner arbeitet an diesem Workflow. Warte, bis er fertig ist, oder stoppe ihn.',
			noPlan: 'Dieser Workflow hat keinen Plan, der freigegeben werden könnte.',
			notAsRead:
				'Der Plan ist nicht der Text, den du gelesen hast: er wurde seitdem geändert. Er wird noch einmal gezeigt; lies ihn, bevor du ihn freigibst.',
			sayWhat: 'Sag, was der Planner ändern soll.',
			writing:
				'Der Generator schreibt die Tests dieses Workflows. Warte, bis er fertig ist, oder stoppe ihn.',
			done: 'Dieser Workflow ist abgeschlossen.',
			testing: 'Die Tests dieses Workflows laufen. Warte, bis der Lauf zu Ende ist.',
			repairFirst:
				'Die Tests dieses Workflows liefen und sind fehlgeschlagen. Repariere sie auf seiner Seite oder schließe ihn ab, wie er ist.',
			noRepair: 'Dieser Test des Workflows wartet nicht auf eine Reparatur.',
			notApproved:
				'Der Plan dieses Workflows ist nicht freigegeben, oder seine Tests sind schon in Arbeit.',
			approveAgain:
				'Der Plan wurde nach der Freigabe geändert. Lies ihn und gib ihn noch einmal frei, bevor daraus Tests geschrieben werden.',
			notRecording: 'Die Tests dieses Workflows werden nicht aufgezeichnet.',
			noTestsToRead: 'In diesem Workflow warten keine Tests darauf, gelesen zu werden.',
			readFirst:
				'Tests dieses Workflows warten darauf, gelesen zu werden. Lies oder verwirf sie zuerst.',
			queued:
				'Dieser Workflow wartet in der Warteschlange. Warte, bis er an der Reihe ist, oder nimm ihn aus der Warteschlange.',
			notQueued: 'Dieser Workflow wartet nicht in der Warteschlange.',
			queuedNoAdmin:
				'Die Person, die ihn in die Warteschlange gestellt hat, ist kein Admin der App mehr. Ein Admin startet ihn noch einmal.',
			queuedUnsigned:
				'Er kam in die Warteschlange, als die Anmeldung aus war. Mit Anmeldung startet ihn ein Admin noch einmal.',
			testDataMissing:
				'Der Plan braucht Testdaten, die noch fehlen. Der Workflow zeigt, was fehlt.',
			testDataCatalog:
				'Der Testdatenkatalog (sap-tests/test-data/catalog.ts) lässt sich so, wie er jetzt ist, nicht laden. Deshalb sagt nichts, welche Testdaten der Plan braucht. Korrigiere zuerst den Katalog.',
			testDataUnchecked:
				'Die App konnte ihre Prüfung der Testdaten nicht ausführen. Deshalb sagt nichts, welche Testdaten der Plan braucht. Das Log der App nennt den Grund.',
			queuedBefore:
				'Er kam mit einer früheren Version der App in die Warteschlange, die nicht festhielt, wer gefragt hat. Ein Admin startet ihn noch einmal.'
		},
		assistant: {
			describeProcess: 'Beschreibe den Geschäftsprozess, der geplant werden soll.',
			notAPlan: 'Das ist kein Plan aus sap-tests/specs.',
			planTooLong: 'Der Plan ist zu lang, um ihn hier zu speichern.',
			planEmptyNotSaved: 'Ein leerer Plan wird nicht gespeichert.',
			workingOnPlan: (who) =>
				`${AGENT_DE[who]} arbeitet an diesem Plan. Speichere, sobald er fertig ist.`,
			planGone: 'Der Plan ist nicht mehr da.',
			planChanged:
				'Der Plan wurde geändert, seit du ihn geöffnet hast. Dein Text steht noch im Feld: Kopiere ihn und öffne den Plan erneut.',
			choosePlan: 'Wähle einen Plan aus sap-tests/specs.',
			planUnreadable: (plan) => `Der Plan ${plan} kann nicht gelesen werden.`,
			planEmpty: (plan) => `Der Plan ${plan} ist leer.`,
			planTooLongToUse: (plan, max) =>
				`Der Plan ${plan} ist länger als ${max} Zeichen; teile ihn auf.`,
			planNotAsRead: (plan) =>
				`Der Plan ${plan} ist nicht der Text, den du gelesen hast: Er wurde geändert oder ersetzt, seit diese Seite ihn gezeigt hat. Lies ihn erneut.`,
			definitionUnreadable: (who, reason) =>
				`Die Definition ${AGENT_OF_DE[who]} kann nicht gelesen werden: ${reason}`,
			noSuchSystem: (id) => `In sap-tests/systems.json gibt es kein System „${id}“.`,
			proxyFailed: (who, reason) => `Der Proxy ${AGENT_OF_DE[who]} konnte nicht starten: ${reason}`,
			internalHosts: (hosts) =>
				`${hosts} ist eine Adresse auf dem Server der App oder in ihrem Netzwerk, die eine Sitzung nicht erreicht. Ist es die Anwendung, trägt ein Betreiber den Host in TEST_APP_PLANNER_HOSTS ein, dort, wo die App gestartet wird.`,
			hostUnknown: (hosts, who) =>
				`Dieser Computer findet keine Adresse für ${hosts}. Prüfe die Adresse; ${AGENT_IN_DE[who]} erreicht eine Anwendung nur direkt, nicht über einen Proxy der Firma.`,
			working: (who) => `${AGENT_DE[who]} arbeitet schon.`,
			healerWorking: (title) => `Der Healer arbeitet an „${title}“.`,
			healerBusy: (title) => `Der Healer arbeitet an „${title}“. Warte oder stoppe ihn zuerst.`,
			runGoing: (who) => `Ein Lauf ist im Gang; starte ${AGENT_ACC_DE[who]}, wenn er fertig ist.`,
			noSession: 'Die Sitzung konnte nicht angelegt werden.',
			boundaryFailed: (who, reason) =>
				`Die Grenzen für die Läufe ${AGENT_OF_DE[who]} konnten nicht eingerichtet werden: ${reason}`,
			notSaved: (reason) => `Die Sitzung konnte nicht gespeichert werden: ${reason}`,
			couldNotStart: (who, reason) => `${AGENT_DE[who]} konnte nicht starten: ${reason}`,
			notGenerator: 'Das ist keine Sitzung des Generators.',
			generatorWorking: 'Der Generator arbeitet noch.',
			justStopped:
				'Der Generator hat gerade erst angehalten, und vielleicht wird noch ein Test geschrieben. Versuche es in ein paar Sekunden erneut.',
			unreadRecord: (reason) =>
				`Die Liste des ungelesenen Codes kann nicht gelesen werden: ${reason}`,
			notAsShown: (files) =>
				`Nicht das, was diese Seite gezeigt hat: ${files}. Lies die Tests erneut.`,
			noTestLeft: 'Von dieser Sitzung ist kein Test mehr übrig.',
			notRemoved: (reason) => `Ein Test konnte nicht entfernt werden: ${reason}`,
			badAddress:
				'Die Adresse muss mit http:// oder https:// beginnen und darf keinen Benutzernamen und kein Passwort enthalten.',
			giveAddress: 'Gib die Adresse der Anwendung an.',
			noAddressYet: (system, setting) =>
				`${system} hat noch keine Adresse (${setting}, Seite Einstellungen).`,
			onHost: (host, system) => `Die Adresse muss auf ${host} liegen, dem Host von ${system}.`,
			startsWith: (origin, system) =>
				`Die Adresse muss mit ${origin} beginnen, der Adresse von ${system}.`,
			generatorBusy:
				'Der Generator schreibt Tests in einer Anwendung. Warte oder stoppe ihn zuerst.',
			plannerBusy: 'Der Planner erkundet eine Anwendung. Warte oder stoppe ihn zuerst.',
			unknownRunTest: 'Unbekannter Lauf oder Test.',
			detailsGone: 'Die Details dieses Laufs werden nicht mehr aufbewahrt.',
			testFileGone: (file) => `Die Testdatei ${file} gibt es nicht mehr.`,
			healerNoAddress: (system, setting) =>
				`${system} hat noch keine Adresse (${setting}, Seite Einstellungen), daher kann der Healer den Browser des Tests nicht darauf beschränken.`,
			runGone: 'Diesen Lauf gibt es nicht mehr.',
			runStillGoing: 'Der Lauf ist noch im Gang.',
			filesGone: 'Die Dateien dieses Laufs werden nicht mehr aufbewahrt.',
			notInRun: 'Dieser Test gehört nicht zum Lauf.',
			notSignIn: 'Der Healer repariert Tests, nicht die Anmeldung.',
			onlyFailed: 'Der Healer arbeitet an Tests, die fehlgeschlagen sind.',
			healerNotOnTest: 'Der Healer hat nicht an diesem Test gearbeitet.',
			healerStillWorking: 'Der Healer arbeitet noch.',
			originalsMissing:
				'Die Liste der Dateien vor der Reparatur fehlt; es wurde nichts zurückgesetzt.',
			repairDiscarded: 'Die Reparatur wurde verworfen.'
		},
		session: {
			tool: {
				reads: (path) => `Liest ${path ?? ''}`,
				searches: (path) => `Durchsucht ${path || 'die Dateien'}`,
				changes: (path) => `Ändert ${path ?? ''}`,
				runsTest: (name) => `Führt den Test${quotedDe(name)} aus`,
				debugsTest: () => 'Führt den Test aus und hält an, wo er fehlschlägt',
				listsTests: () => 'Listet die Tests auf',
				looksAtPage: () => 'Sieht sich die Seite an',
				waitsForPage: () => 'Wartet auf die Seite',
				inspectsPage: () => 'Untersucht die Seite',
				inspectsControl: () => 'Untersucht ein Steuerelement',
				asksLocator: () => 'Fragt Playwright nach einem Locator',
				readsConsole: () => 'Liest die Browserkonsole',
				readsNetwork: () => 'Liest die Netzwerkanfragen',
				opensBrowser: () => 'Öffnet den Browser',
				readsBrowserLog: () => 'Liest, was er im Browser getan hat',
				writesTest: (name) => `Schreibt den Test${quotedDe(name)}`,
				checksLocator: (name) => `Prüft einen Locator${quotedDe(name)}`,
				savesPlan: (name) => `Speichert den Plan${quotedDe(name)}`,
				opens: (name) => (name ? `Öffnet${quotedDe(name)}` : 'Öffnet eine Seite'),
				goesBack: () => 'Geht zurück',
				takesScreenshot: () => 'Macht einen Screenshot',
				clicks: (name) => (name ? `Klickt auf${quotedDe(name)}` : 'Klickt'),
				pointsAt: (name) => (name ? `Zeigt auf${quotedDe(name)}` : 'Zeigt auf ein Element'),
				typesInto: (name) => (name ? `Tippt in${quotedDe(name)}` : 'Tippt etwas ein'),
				choosesIn: (name) => (name ? `Wählt in${quotedDe(name)}` : 'Wählt etwas aus'),
				presses: (name) => (name ? `Drückt${quotedDe(name)}` : 'Drückt eine Taste'),
				drags: () => 'Zieht ein Element',
				answersDialog: () => 'Beantwortet einen Dialog',
				closesBrowser: () => 'Schließt den Browser',
				readsTestCode: () => 'Liest den Testcode',
				other: (name) => name ?? ''
			},
			notAllowed: (call, reason) => `Nicht erlaubt: ${call} (${reason})`,
			reaches: (hosts) => `Der Browser des Tests erreicht nur: ${hosts}`,
			reachesNone:
				'Der Browser des Tests erreicht keinen Host: Der Test nennt keine Adresse und startet bei keinem System angemeldet.',
			internalHosts: (hosts) =>
				`In dieser Sitzung nicht erreichbar, weil es Adressen auf dem Server der App oder in seinem Netzwerk sind: ${hosts}`,
			unresolvedHosts: (hosts) =>
				`In dieser Sitzung nicht erreichbar, weil dieser Computer keine Adresse dazu findet: ${hosts}`,
			modelFailed: (error) => `Der Aufruf des Modells ist fehlgeschlagen: ${error}`,
			diffNotSaved: (error) => `Der Diff konnte nicht gespeichert werden: ${error}`,
			notWritten: (file) =>
				`Nicht geschrieben: ${file} (der Eintrag für ungelesenen Code konnte nicht gespeichert werden)`,
			outcome: { passed: 'bestanden', failed: 'fehlgeschlagen' },
			locator: 'Locator',
			noAnswer: 'keine Antwort',
			matches: (matches, visible) => `${matches} Treffer, ${visible} sichtbar`,
			checkFailed: (error) => `Die Prüfung ist fehlgeschlagen: ${error}`,
			staticSkipped: (why) => `Typprüfung und Linter sind nicht gelaufen (${why})`,
			staticClean: 'Typprüfung und Linter haben nichts gefunden',
			staticFound: (n) =>
				`Typprüfung und Linter haben ${n} ${n === 1 ? 'Problem' : 'Probleme'} gefunden`,
			canFailUnknown: (why) => `unbekannt, ob er fehlschlagen kann (${why})`,
			canFail: (line) => `schlägt fehl, wenn der erwartete Wert in Zeile ${line} geändert wird`,
			cannotFail: (line) =>
				`besteht weiter, wenn der erwartete Wert in Zeile ${line} geändert wird`,
			problem: {
				appStopped: 'Die App wurde beendet.',
				providerError: 'Der KI-Anbieter hat mit einem Fehler geantwortet.',
				budget: (usd, setting) => `Beim Budget von ${num(usd)} $ angehalten (${setting}).`,
				turns: (max) => `Nach ${max} Runden angehalten.`,
				stoppedWithError: (who) => `${AGENT_DE[who]} hat mit einem Fehler aufgehört.`
			}
		},
		activity: {
			signedIn: () => 'Angemeldet',
			signedOut: () => 'Abgemeldet',
			registered: (e) =>
				`Registriert: ${e.as === 'recovery' ? 'als Admin mit einem Wiederherstellungslink' : `als ${roleDe(e.as)}`}`,
			recoveryLinkOpened: (e) => `Wiederherstellungslink geöffnet: gültig bis ${e.until}`,
			roleMadePlain: (e) =>
				`Zum Mitglied gemacht: ${e.name}: Die gespeicherte Rolle war keine der einfachen`,
			invited: (e) => `Eingeladen: ${e.name} als ${roleDe(e.role)}`,
			inviteRevoked: (e) => `Einladung zurückgezogen: ${e.name} als ${roleDe(e.role)}`,
			personChanged: (e) =>
				`${PERSON_CHANGE_DE[e.change] ?? e.change}: ${e.name}${e.revoked ? `; ${e.revoked === 1 ? 'eine offene Einladung' : `${e.revoked} offene Einladungen`} dieser Person zurückgezogen` : ''}`,
			runNamed: (e) => `Einen Lauf benannt: ${e.id}`,
			runStarted: (e) =>
				`Einen Lauf gestartet: ${e.about === undefined ? (e.files ?? 'alle Tests') : `${e.about}: ${e.tests ?? 0} Tests`}${aufZiel(e)}`,
			runStopped: (e) => `Einen Lauf gestoppt: ${e.id}`,
			systemsChecked: (e) =>
				`Die Systeme geprüft${e.target === undefined ? '' : ` auf ${e.target}`}`,
			runQueued: (e) =>
				`Einen Lauf in die Warteschlange gestellt; er startet, wenn er an der Reihe ist: ${e.about === undefined ? (e.files ?? 'alle Tests') : `${e.about}: ${e.tests ?? 0} Tests`}${aufZiel(e)}`,
			runQueueStarted: (e) =>
				`Ein Lauf in der Warteschlange war an der Reihe und ist gestartet: ${e.id}`,
			runQueueRefused: (e) =>
				`Ein Lauf in der Warteschlange war an der Reihe, ist aber nicht gestartet; die Seite „Ergebnisse“ nennt den Grund: ${e.id}`,
			runUnqueued: (e) => `Einen Lauf aus der Warteschlange genommen: ${e.id}`,
			octaneImported: (e) => `Tests aus Octane importiert: ${e.ids}`,
			octanePlansReplaced: (e) => `Pläne durch einen Import aus Octane ersetzt: ${e.files}`,
			uftRead: (e) => `UFT-Tests aus Git gelesen: ${e.repository} ${e.commit}`,
			uftImported: (e) => `Tests aus UFT importiert: ${e.names}`,
			uftPlansReplaced: (e) => `Pläne durch einen Import aus UFT ersetzt: ${e.files}`,
			bestPracticesImported: (e) =>
				`Testverfahren des Scope Items ${e.scopeItem} aus SAP Best Practices importiert: ${e.procedures}`,
			bestPracticesPlansReplaced: (e) =>
				`Pläne durch einen Import aus SAP Best Practices ersetzt: ${e.files}`,
			processImported: (e) => `Einen Prozess aus Signavio importiert: ${e.name} (${e.model})`,
			processRemoved: (e) => `Einen importierten Prozess entfernt: ${e.name} (${e.model})`,
			processPlanWritten: (e) =>
				`${e.replaced ? 'Einen Plan durch einen aus einem Signavio-Prozess geschriebenen ersetzt' : 'Einen Plan aus einem Signavio-Prozess geschrieben'}: ${e.name} (${e.model}): ${e.file}`,
			planCorrected: (e) => `Einen Plan korrigiert: ${e.name}`,
			plannerStarted: (e) => `Den Planner gestartet: ${e.flow}`,
			generatorStarted: (e) => `Den Generator mit einem gelesenen Plan gestartet: ${e.flow}`,
			sessionStopped: (e) => `${cap(AGENT_ACC_DE[e.who])} gestoppt: ${e.id}`,
			generatedRan: (e) => `Tests des Generators gelesen und ausgeführt: ${e.id} ${e.files}`,
			generatedKept: (e) => `Tests des Generators gelesen und behalten: ${e.id}`,
			generatedDiscarded: (e) => `Tests des Generators verworfen: ${e.id}`,
			workflowStarted: (e) => `Einen Workflow gestartet (${e.source}): ${e.what}`,
			workflowApproved: (e) => `Den Plan eines Workflows freigegeben: ${e.plan}`,
			workflowSentBack: (e) => `Den Plan eines Workflows an den Planner zurückgeschickt: ${e.plan}`,
			workflowCancelled: (e) => `Einen Workflow abgebrochen: ${e.id}`,
			workflowQueued: (e) =>
				`Einen Workflow in die Warteschlange gestellt; er startet, wenn er an der Reihe ist: ${e.id}`,
			workflowClosed: (e) =>
				`Einen Workflow mit Tests abgeschlossen, die noch fehlschlagen: ${e.plan}`,
			workflowQueueStarted: (e) =>
				`Ein Workflow in der Warteschlange war an der Reihe, und seine KI-Sitzung ist gestartet: ${e.id}`,
			workflowQueueRefused: (e) =>
				`Ein Workflow in der Warteschlange war an der Reihe, aber seine KI-Sitzung ist nicht gestartet; die Seite des Workflows nennt den Grund: ${e.id}`,
			workflowUnqueued: (e) => `Einen Workflow aus der Warteschlange genommen: ${e.id}`,
			workflowWrites: (e) =>
				`Den Generator mit dem freigegebenen Plan eines Workflows gestartet: ${e.plan}`,
			workflowRecords: (e) => `Entschieden, die Tests eines Workflows aufzuzeichnen: ${e.plan}`,
			workflowRecorded: (e) => `Einen Workflow mit aufgezeichneten Tests abgeschlossen: ${e.plan}`,
			reviewAsked: (e) =>
				`Um eine Prüfung von KI-geschriebenen Tests gebeten: ${e.runId} ${e.testId}`,
			healerStarted: (e) => `Den Healer gestartet: ${e.runId} ${e.testId}`,
			healerStopped: (e) => `Den Healer gestoppt: ${e.runId} ${e.testId}`,
			repairRan: (e) => `Eine Reparatur des Healers gelesen und ausgeführt: ${e.runId} ${e.testId}`,
			repairDiscarded: (e) => `Eine Reparatur des Healers verworfen: ${e.runId} ${e.testId}`,
			aiChecked: (e) => `Die KI-Verbindung geprüft: ${e.ok ? 'hat geantwortet' : 'fehlgeschlagen'}`,
			aiSwitched: (e) =>
				`${cap(AGENT_ACC_DE[e.who])} ${e.on ? 'eingeschaltet' : 'ausgeschaltet'}${e.stopped ? ': und seine Sitzung gestoppt' : ''}`,
			settingChanged: (e) => `Eine Einstellung geändert: ${e.name}`,
			settingRemoved: (e) => `Eine Einstellung entfernt: ${e.name}`,
			recordingStarted: (e) => `Eine Aufzeichnung gestartet: ${e.file}`,
			recordingStopped: (e) => `Eine Aufzeichnung gestoppt${e.file ? `: ${e.file}` : ''}`,
			testsCommitted: (e) =>
				`Gespeicherte Tests auf Branch ${e.branch} committet${e.pushed ? ' und gepusht' : ''}`,
			testsNotCommitted: (e) =>
				e.branch
					? `Gespeicherte Tests auf Branch ${e.branch} committet, aber nicht gepusht`
					: 'Tests gespeichert, aber nicht committet'
		},
		recorder: {
			noSystem: (folder) => `Kein System in systems.json zeichnet nach tests/${folder} auf.`,
			running: 'Es läuft schon eine Aufzeichnung.',
			giveName: 'Gib dem Ablauf einen Namen.',
			invalidName: 'Ungültiger Dateiname.',
			exists: (file) => `${file} gibt es schon.`,
			noUrl: (urlVar) =>
				`Keine URL angegeben, und ${urlVar} ist nicht gesetzt (Einstellungen oder sap-tests/.env).`,
			notWebAddress: 'Die Start-URL muss mit https:// oder http:// beginnen.',
			credentialsMissing: (user, password) =>
				`${user} / ${password} fehlen (Einstellungen oder sap-tests/.env).`,
			sameHost: (title, urlVar) =>
				`Der Recorder meldet sich mit den gespeicherten Zugangsdaten von ${title} an, deshalb muss die Start-URL auf demselben Host liegen wie ${urlVar}.`,
			httpsOnly: (title) =>
				`Der Recorder meldet sich mit den gespeicherten Zugangsdaten von ${title} an, deshalb muss die Start-URL mit https:// beginnen (http:// nur auf diesem Computer).`,
			ownAddressUnset: (urlVar, title) =>
				`${urlVar} ist nicht gesetzt, und nur ein Admin kann auf einer Adresse aufzeichnen, die nicht die von ${title} ist.`,
			ownAddressOnly: (urlVar) =>
				`Nur ein Admin kann auf einer anderen Adresse aufzeichnen: Die Start-URL muss auf demselben Host liegen wie ${urlVar}.`,
			ui5Missing: (dir) => `Der UI5-Recorder fehlt in ${dir}/sap-plugin.`,
			playwrightMissing: (dir) =>
				`Playwright ist in ${dir} nicht installiert. Führe im Hauptordner des Repositorys „bun run setup“ aus.`,
			webguiMissing: (dir) =>
				`Der WebGUI-Recorder (Playwright-SAP) ist in ${dir} nicht installiert. Führe im Hauptordner des Repositorys „bun run setup“ aus.`
		}
	},

	finding: {
		'no-fixed-wait':
			'Feste Wartezeit. Warte stattdessen auf ein Steuerelement oder eine Statusmeldung.',
		'no-css-xpath': (selector) =>
			`${selector.toUpperCase()}-Selektor auf einer SAP-Maske. Verwende getByRoleUI5 / getByRoleSID / locateSID.`,
		'no-locate-ui5':
			'locateUI5 gehört nicht mehr zum SAP-Plugin. Verwende getByRoleUI5 oder locateUI5Control.',
		'avoid-nth': '.nth() nur, wenn keine Eigenschaft das Steuerelement eindeutig erkennt.',
		'prefer-sap-locator':
			'Standard-Lokator auf einer SAP-Maske. Nimm lieber den SAP-Lokator oder eine Hilfsfunktion.',
		'no-literal-secret': 'Passwort als Text im Test. Lies es aus .env.',
		'no-secret-fill':
			'fill schreibt das Passwort in den Bericht und die Schrittliste. Verwende fillSecret aus sap-plugin.',
		'assert-after-change': 'Schritt, der Daten ändert, ohne Prüfung direkt danach.',
		'literal-number':
			'SAP-Nummer als Text im Test (Beleg, Kunde oder Material). Nimm die Nummer, die der Test angelegt oder gelesen hat, oder testData() für Stammdaten.',
		'latest-row':
			'Wählt eine Zeile einer Liste nach ihrer Stelle (erste oder letzte). Finde den eigenen Beleg des Tests über die Referenz, die er angelegt hat (newReference), oder über seine Nummer.',
		'read-back':
			'Sichert, ohne das Gespeicherte nachzulesen. Prüfe es über die API, oder öffne den Beleg erneut mit der Nummer, die der Test gelesen hat.',
		'number-as-number':
			'Belegnummer in eine Zahl umgewandelt, wodurch die führenden Nullen verloren gehen. SAP-Nummern sind Text: Lass sie als Zeichenkette.',
		'has-assertion': 'Der Test hat keine Prüfung.',
		'process-link':
			'Dieser Link zu einem Signavio-Prozess lässt sich nicht lesen. Schreib die Beschreibung als Text in die Datei: die Modell-ID, „#“ und die BPMN-ID des Schritts, so wie die Seite Prozesse aus Signavio sie kopiert.',
		tag: 'Die Tags dieses Tests lassen sich nicht lesen. Schreib sie als Text in den Aufruf ({ tag: "@destructive" }): Die Test-App liest Tags aus der Datei, um zu wissen, welche Tests ein Lauf auf einem geschützten System auslässt.',
		'ai-review':
			'KI-generierter Test ohne genannten Prüfer. Wer ihn geprüft hat, trägt den eigenen Namen in den Kommentar oben in der Datei ein.',
		'uft-review':
			'Aus UFT übersetzter Test ohne genannten Prüfer. Wer die Übersetzung geprüft hat, trägt den eigenen Namen in den Kommentar oben in der Datei ein.'
	}
};
