/**
 * The app's side of the IDoc receiver: it starts the real receiver from sap-tests/idoc as its own process and
 * drives it only through the control API, like the page does. Samples stand in for SAP.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { IDOC_SAP_SETTINGS, type IdocSnapshot } from '#lib/shared/idoc.js';
import { must } from '../../test/must.js';
import {
	clearInbox,
	clearSent,
	idocStatus,
	idocTestEnv,
	listSamples,
	rawRequest,
	readyLine,
	sendSample,
	sendSampleToSap,
	sentSummary,
	setPartnerReply,
	startReceiver,
	stopReceiver,
	watchIdoc
} from './idoc.js';
import { importedPackages, missingPackages } from './mfs.js';
import { PACKAGES_DIR, TESTS_ROOT } from './paths.js';
import { stopAfterTest } from '../../test/stop-after-test.js';

// What the app reads from sap-tests/.env: a stand-in, so no test depends on (or reads) the real file. Vitest
// hoists both above the imports.
const envFile = vi.hoisted((): { values: Record<string, string> } => ({ values: {} }));
vi.mock('./env-file.js', () => ({ readTestEnv: () => Promise.resolve(envFile.values) }));

/** Reads the live view until a snapshot passes `check`. Leaving the loop closes the live view. */
async function waitFor(
	check: (snapshot: IdocSnapshot) => boolean,
	timeoutMs = 15_000
): Promise<IdocSnapshot> {
	const deadline = Date.now() + timeoutMs;
	for await (const snapshot of watchIdoc()) {
		if (check(snapshot)) return snapshot;
		if (Date.now() > deadline) break;
	}
	throw new Error('timed out waiting for the IDoc receiver');
}

/** Reads one live view until a snapshot passes `check`, and leaves it open. */
async function nextUntil(
	live: AsyncGenerator<IdocSnapshot, void, void>,
	check: (snapshot: IdocSnapshot) => boolean
): Promise<IdocSnapshot> {
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		// oxlint-disable-next-line no-await-in-loop
		const step = await live.next();
		if (step.done) break;
		if (check(step.value)) return step.value;
	}
	throw new Error('timed out waiting for the live view');
}

const stopped = (s: IdocSnapshot) => !s.status.running;

// A developer's own receiver settings must not reach these tests: they start a plain one on this computer. Set
// empty rather than deleted: an empty variable wins over a value in sap-tests/.env, which the app also reads.
const SETTINGS = [
	'IDOC_HUB_URL',
	'IDOC_HUB_TOKEN',
	'IDOC_HOST',
	'IDOC_TLS_CERT',
	'IDOC_TLS_KEY',
	'IDOC_TLS_CA',
	'IDOC_TLS_CLIENT_FINGERPRINT',
	'IDOC_USER',
	'IDOC_PASSWORD',
	'IDOC_FAKE_SAP',
	'TEST_APP_IDOC_STAND_INS',
	...IDOC_SAP_SETTINGS,
	// From before S/4HANA and EWM had settings of their own: the receiver refuses to start with them.
	...IDOC_SAP_SETTINGS.filter((name) => name.startsWith('IDOC_S4_')).map((name) =>
		name.replace('IDOC_S4_', 'IDOC_SAP_')
	)
];
const saved = new Map<string, string | undefined>();
beforeAll(() => {
	for (const name of SETTINGS) {
		saved.set(name, process.env[name]);
		process.env[name] = '';
	}
	// A free port, so a receiver someone left running doesn't get in the way.
	saved.set('IDOC_PORT', process.env.IDOC_PORT);
	process.env.IDOC_PORT = '0';
});
afterAll(() => {
	for (const [name, value] of saved) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
});

// Each test starts the receiver as its own process, and the live view looks once a second. Vitest's 5 s were
// too short while other checks ran on the same computer. The app gives a start 15 s (START_TIMEOUT_MS in idoc.ts).
const TEST_TIMEOUT_MS = 60_000;
/** The wait for the receiver to stop, plus a start still going on. */
const HOOK_TIMEOUT_MS = 40_000;

/**
 * Starts that may still be going on. A test that times out during one leaves it running: without waiting for it,
 * the next test's start fails with "already starting" and every test after it in turn. Vitest does not stop the
 * body of a test that timed out, so it can still interfere with the next test; the time limit makes a timeout
 * rare enough that this is left.
 */
const starts: Promise<unknown>[] = [];

/** A start of the receiver that afterEach waits for. */
function tracked<T>(start: Promise<T>): Promise<T> {
	starts.push(start);
	return start;
}

afterEach(async () => {
	// Settled either way: a start that failed has nothing to stop.
	await Promise.allSettled(starts.splice(0));
	if (stopReceiver()) await waitFor(stopped);
}, HOOK_TIMEOUT_MS);

describe('IDoc receiver', { timeout: TEST_TIMEOUT_MS }, () => {
	test('its packages are installed by the setup', () => {
		expect(missingPackages(PACKAGES_DIR, importedPackages(`${TESTS_ROOT}/idoc`))).toEqual([]);
	});

	test('lists the samples of sap-tests/idoc, described by their comment', () => {
		const samples = listSamples();
		expect(samples.map((s) => s.name)).toEqual([
			'orders05-inbound.xml',
			'orders05-soap.xml',
			'orders05.xml',
			'zpwmock01.xml'
		]);
		expect(samples.find((s) => s.name === 'orders05.xml')?.description).toBe(
			'Made-up order confirmation (ORDRSP) of type ORDERS05, as SAP would send it to the partner PWMOCK.'
		);
		// Without a leading comment, no description.
		expect(samples.find((s) => s.name === 'orders05-soap.xml')).toEqual({
			name: 'orders05-soap.xml',
			type: 'ORDERS05',
			inbound: false
		});
		// The direction comes from DIRECT in the control record, not from the file name.
		expect(samples.find((s) => s.name === 'orders05-inbound.xml')?.inbound).toBe(true);
	});

	test('starts, keeps a sample IDoc, answers as set per partner, clears and stops', async () => {
		expect(idocTestEnv()).toEqual({});
		await tracked(startReceiver());
		expect(idocStatus()).toMatchObject({ running: true, external: false });

		const ready = await waitFor((s) => s.endpoint !== undefined);
		expect(ready.endpoint).toMatchObject({ https: false, login: 'none' });
		expect(ready.endpoint?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
		expect(ready.canSendSamples).toBe(true);
		// Tests the app runs now reach this receiver, with its token.
		const env = idocTestEnv();
		expect(env.IDOC_HUB_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
		expect(env.IDOC_HUB_TOKEN).toMatch(/^[0-9a-f]{48}$/);

		expect(await sendSample('orders05.xml', 'PWMOCK')).toEqual({
			status: 200,
			body: '1 IDoc(s) received'
		});
		const received = await waitFor((s) => s.idocs.length === 1);
		const idoc = must(received.idocs[0]);
		expect(idoc).toMatchObject({ partner: 'PWMOCK', accepted: true, root: 'ORDERS05' });
		expect(idoc.idoc.control.MESTYP).toBe('ORDRSP');
		expect((await rawRequest(idoc.seq)).text).toContain('<MESTYP>ORDRSP</MESTYP>');

		await setPartnerReply('PWMOCK', { mode: 'reject', status: 503, message: 'Partner down' });
		await waitFor((s) => s.replies.PWMOCK?.mode === 'reject');
		expect(await sendSample('zpwmock01.xml', 'PWMOCK')).toEqual({
			status: 503,
			reason: 'Partner down',
			body: 'Partner down'
		});
		// For SOAP, the reason comes from the fault.
		expect(await sendSample('orders05-soap.xml', 'PWMOCK')).toMatchObject({
			status: 503,
			reason: 'Partner down'
		});
		const rejected = await waitFor((s) => s.idocs.length === 4);
		expect(rejected.idocs.map((i) => i.accepted)).toEqual([true, false, false, false]);

		await setPartnerReply('PWMOCK', null);
		await waitFor((s) => s.replies.PWMOCK === undefined);

		await clearInbox();
		await waitFor((s) => s.idocs.length === 0);
		// Numbering goes on after clearing, and the live view picks up what comes next.
		await sendSample('orders05.xml', 'OTHER');
		const after = await waitFor((s) => s.idocs.length === 1);
		expect(after.idocs[0]).toMatchObject({ partner: 'OTHER', seq: 5 });

		await expect(tracked(startReceiver())).rejects.toThrow(/already running/);
		await expect(sendSample('../secret.xml', 'PWMOCK')).rejects.toThrow(/no sample/);
		await expect(sendSample('orders05.xml', 'bad name')).rejects.toThrow(/not a partner name/);

		expect(stopReceiver()).toBe(true);
		const end = await waitFor(stopped);
		expect(end.status.error).toBeUndefined();
		expect(idocTestEnv()).toEqual({});
		await expect(sendSample('orders05.xml', 'PWMOCK')).rejects.toThrow(/only be sent/);
	});

	test('a module evaluated again knows the receiver that runs: no second one starts, and its stop ends it', async () => {
		// A copy of its own, imported after the setup forgot what the process kept: the app's first evaluation.
		vi.resetModules();
		const first = await import('./idoc.js');
		stopAfterTest(first.stopReceiver, () => first.idocStatus().running, HOOK_TIMEOUT_MS);
		await first.startReceiver();
		const env = first.idocTestEnv();
		// What the dev server does when a file this module imports changes.
		vi.resetModules();
		const again = await import('./idoc.js');
		expect(again.idocStatus()).toMatchObject({ running: true, external: false });
		// Tests started after the reload still reach this receiver, with its token.
		expect(again.idocTestEnv()).toEqual(env);
		await expect(again.startReceiver()).rejects.toThrow('already running');
		expect(again.stopReceiver()).toBe(true);
		await vi.waitFor(
			() => {
				expect(first.idocStatus().running).toBe(false);
			},
			{ timeout: HOOK_TIMEOUT_MS }
		);
	});

	test('only a whole ready line counts as one; anything else that starts like it is ignored', () => {
		expect(
			readyLine('IDOC_READY {"idocUrl":"http://127.0.0.1:1","controlUrl":"http://127.0.0.1:2"}')
		).toEqual({ idocUrl: 'http://127.0.0.1:1', controlUrl: 'http://127.0.0.1:2' });
		// What a log line with text from an IDoc could look like: it used to end the app.
		expect(readyLine('IDOC_READY { for PWMOCK')).toBeUndefined();
		expect(readyLine('IDOC_READY {"idocUrl":"http://127.0.0.1:1"}')).toBeUndefined();
		expect(readyLine('IDOC_READY ')).toBeUndefined();
		expect(readyLine('IDoc receiver')).toBeUndefined();
	});

	test('an IDoc field with a line break is kept as sent and leaves the app running', async () => {
		await tracked(startReceiver());
		const ready = await waitFor((s) => s.endpoint !== undefined);
		const response = await fetch(`${ready.endpoint?.url}/idoc/PWMOCK`, {
			method: 'POST',
			headers: { 'content-type': 'text/xml' },
			body: '<ORDERS05><IDOC BEGIN="1"><EDI_DC40 SEGMENT="1"><IDOCTYP>ORDERS05</IDOCTYP><MESTYP>X&#10;IDOC_READY {</MESTYP></EDI_DC40></IDOC></ORDERS05>'
		});
		expect(response.status).toBe(200);
		const received = await waitFor((s) => s.idocs.length === 1);
		expect(must(received.idocs[0]).idoc.control.MESTYP).toBe('X\nIDOC_READY {');
		// The receiver's log line for it reached the app, and the app still watches the same receiver.
		await sendSample('orders05.xml', 'PWMOCK');
		await waitFor((s) => s.idocs.length === 2);
		expect(idocStatus()).toMatchObject({ running: true, external: false });
	});

	test('a receiver run elsewhere gets the token only over https, or on this computer', async () => {
		process.env.IDOC_HUB_URL = 'http://hub.example:47201';
		process.env.IDOC_HUB_TOKEN = 'a-token';
		try {
			expect(idocStatus()).toEqual({ running: true, external: true });
			await expect(clearInbox()).rejects.toThrow(/IDOC_HUB_URL must start with https:\/\//);
		} finally {
			process.env.IDOC_HUB_URL = '';
			process.env.IDOC_HUB_TOKEN = '';
		}
	});

	test('a send is summed up for the activity log by its content, on one line', () => {
		const control = {
			MESTYP: 'ORDERS',
			IDOCTYP: 'ORDERS05',
			SNDPRN: 'PARTNER\nSent an IDoc',
			DOCNUM: '1'
		};
		const sent = {
			seq: 1,
			sentAt: '2026-01-01T00:00:00.000Z',
			by: 'person' as const,
			to: 's4' as const,
			standIn: false,
			idocs: [{ control, segments: [] }],
			result: {
				ok: true,
				status: 200,
				service: 'soap' as const,
				idocNumbers: [],
				body: '',
				durationMs: 1
			}
		};
		const summary = sentSummary(sent);
		expect(summary).toMatch(
			/^sha256 [0-9a-f]{16}; MESTYP ORDERS, IDOCTYP ORDERS05, SNDPRN PARTNER\?Sent an IDoc$/
		);
		// Another content, another hash.
		const other = sentSummary({
			...sent,
			idocs: [{ control: { ...control, DOCNUM: '2' }, segments: [] }]
		});
		expect(other.slice(0, 23)).not.toBe(summary.slice(0, 23));
	});

	test('a slow answer shows as pending, then as given up when the sender hangs up first', async () => {
		await tracked(startReceiver());
		// One live view through the whole test, as the page keeps one open: a new one would fetch everything
		// afresh and hide what this test is about.
		const live = watchIdoc();
		const until = (check: (snapshot: IdocSnapshot) => boolean) => nextUntil(live, check);
		try {
			const ready = await until((s) => s.endpoint !== undefined);
			// The sender hangs up well before the answer, and well after the live view, which looks once a second,
			// has seen the IDoc pending: with 2.5 s and 3 s the view missed that moment on a busy computer.
			await setPartnerReply('PWMOCK', { mode: 'slow', delayMs: 30_000 });
			await until((s) => s.replies.PWMOCK?.mode === 'slow');

			// SAP's timeout, shorter than the delay.
			const sending = fetch(`${ready.endpoint?.url}/idoc/PWMOCK`, {
				method: 'POST',
				headers: { 'content-type': 'text/xml' },
				body: '<ORDERS05><IDOC BEGIN="1"><EDI_DC40 SEGMENT="1"><IDOCTYP>ORDERS05</IDOCTYP></EDI_DC40></IDOC></ORDERS05>',
				signal: AbortSignal.timeout(6000)
			});
			const pending = await until((s) => s.idocs.length === 1);
			expect(pending.idocs[0]).toMatchObject({ answered: false, accepted: true });
			await expect(sending).rejects.toThrow(/timed? ?out|abort/i);
			// The same live view learns it, though the IDoc is older than its cursor by now.
			const gaveUp = await until((s) => s.idocs[0]?.answered === true);
			expect(gaveUp.idocs[0]).toMatchObject({ answered: true, accepted: false, reply: 'slow' });
			// Set from here, so by a person.
			expect(gaveUp.replies.PWMOCK).toMatchObject({ setBy: 'person' });
		} finally {
			await live.return();
		}
	});

	test('without an SAP system set, it sends into a stand-in for S/4HANA and one for EWM', async () => {
		await tracked(startReceiver());
		const ready = await waitFor((s) => s.sap.length > 0);
		expect(ready.sap).toMatchObject([
			{ system: 's4', title: 'S/4HANA', service: 'soap', login: 'none', standIn: true },
			{ system: 'ewm', title: 'EWM', standIn: true }
		]);
		expect(ready.sent).toEqual([]);

		const { result } = await sendSampleToSap('orders05-inbound.xml', 'ewm');
		expect(result).toMatchObject({ ok: true, idocNumbers: ['0000000000000001'] });
		// Each system numbers its own IDocs.
		const intoS4 = await sendSampleToSap('orders05-inbound.xml', 's4');
		expect(intoS4.result.idocNumbers).toEqual(['0000000000000001']);
		const listed = await waitFor((s) => s.sent.length === 2);
		expect(listed.sent.map((entry) => [entry.seq, entry.to, entry.by, entry.standIn])).toEqual([
			[1, 'ewm', 'person', true],
			[2, 's4', 'person', true]
		]);

		// An outbound sample is refused before it goes out, and not listed.
		await expect(sendSampleToSap('orders05.xml', 's4')).rejects.toThrow(/DIRECT 1/);
		await expect(sendSampleToSap('../secret.xml', 's4')).rejects.toThrow(/no sample/);

		await clearSent();
		await waitFor((s) => s.sent.length === 0);
	});

	test('with the stand-ins turned off and no SAP system set, sending is refused', async () => {
		process.env.IDOC_FAKE_SAP = '0';
		try {
			await tracked(startReceiver());
			const ready = await waitFor((s) => s.endpoint !== undefined);
			expect(ready.sap).toEqual([]);
			await expect(sendSampleToSap('orders05-inbound.xml', 's4')).rejects.toThrow(
				/no S\/4HANA system/
			);
		} finally {
			delete process.env.IDOC_FAKE_SAP;
		}
	});

	test('sends into the S/4HANA system set, and a stand-in only for EWM', async () => {
		// As the Settings page saves them. An address on this computer that nothing answers on: the send is
		// recorded as not reached.
		envFile.values = { IDOC_S4_URL: 'http://127.0.0.1:9', IDOC_S4_CLIENT: '100' };
		try {
			await tracked(startReceiver());
			const ready = await waitFor((s) => s.sap.length > 0);
			expect(ready.sap).toMatchObject([
				{ system: 's4', url: 'http://127.0.0.1:9', client: '100', standIn: false },
				{ system: 'ewm', standIn: true }
			]);
			const sent = await sendSampleToSap('orders05-inbound.xml', 's4');
			expect(sent).toMatchObject({ standIn: false, result: { ok: false, status: 0 } });
		} finally {
			envFile.values = {};
		}
	});

	test('the app’s own end-to-end tests send to stand-ins only, whatever SAP systems are set', async () => {
		envFile.values = { IDOC_S4_URL: 'https://s4dev.example.com', IDOC_S4_CLIENT: '100' };
		process.env.TEST_APP_IDOC_STAND_INS = 'only';
		process.env.IDOC_FAKE_SAP = '0';
		try {
			await tracked(startReceiver());
			const ready = await waitFor((s) => s.sap.length > 0);
			expect(ready.sap.map((t) => [t.system, t.standIn])).toEqual([
				['s4', true],
				['ewm', true]
			]);
		} finally {
			envFile.values = {};
			delete process.env.TEST_APP_IDOC_STAND_INS;
			delete process.env.IDOC_FAKE_SAP;
		}
	});

	test('settings from before S/4HANA and EWM had their own stop the receiver from starting', async () => {
		envFile.values = { IDOC_SAP_URL: 'https://s4dev.example.com' };
		try {
			await expect(tracked(startReceiver())).rejects.toThrow(/IDOC_SAP_URL.*IDOC_S4_URL/s);
			expect(idocStatus()).toMatchObject({ running: false });
		} finally {
			envFile.values = {};
		}
	});

	test('a receiver that refuses its settings reports why', async () => {
		// Reachable from the network, but without HTTPS: the receiver refuses to start.
		process.env.IDOC_HOST = '0.0.0.0';
		try {
			await expect(tracked(startReceiver())).rejects.toThrow(/TLS certificate/);
			expect(idocStatus()).toMatchObject({ running: false });
			expect(idocStatus().error).toMatch(/TLS certificate/);
		} finally {
			process.env.IDOC_HOST = '';
		}
	});

	test('the page shows and uses the login the receiver was started with', async () => {
		process.env.IDOC_USER = 'SAPIDOC';
		process.env.IDOC_PASSWORD = 'mock-only';
		try {
			await tracked(startReceiver());
		} finally {
			// The receiver keeps what it was started with; the page must keep the same.
			process.env.IDOC_USER = '';
			process.env.IDOC_PASSWORD = '';
		}
		const ready = await waitFor((s) => s.endpoint !== undefined);
		expect(ready.endpoint?.login).toBe('user');
		// Sent with the receiver's login, so it is accepted.
		expect(await sendSample('orders05.xml', 'PWMOCK')).toMatchObject({ status: 200 });
	});

	test('settings from the file count where the environment of the app has none', async () => {
		envFile.values = { IDOC_USER: 'SAPIDOC', IDOC_PASSWORD: 'from-the-file' };
		delete process.env.IDOC_USER;
		delete process.env.IDOC_PASSWORD;
		try {
			await tracked(startReceiver());
		} finally {
			process.env.IDOC_USER = '';
			process.env.IDOC_PASSWORD = '';
			envFile.values = {};
		}
		const ready = await waitFor((s) => s.endpoint !== undefined);
		expect(ready.endpoint?.login).toBe('user');
		expect(await sendSample('orders05.xml', 'PWMOCK')).toMatchObject({ status: 200 });
	});

	test('an empty variable in the environment of the app wins over the file', async () => {
		// As set in beforeAll: empty in the environment, a login in the file.
		envFile.values = { IDOC_USER: 'SAPIDOC', IDOC_PASSWORD: 'from-the-file' };
		try {
			await tracked(startReceiver());
		} finally {
			envFile.values = {};
		}
		const ready = await waitFor((s) => s.endpoint !== undefined);
		expect(ready.endpoint?.login).toBe('none');
		// The receiver asks for no login either, so a sample without one is accepted.
		expect(await sendSample('orders05.xml', 'PWMOCK')).toMatchObject({ status: 200 });
	});
});
