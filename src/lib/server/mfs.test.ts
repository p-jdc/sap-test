/**
 * The app's side of the Mock PLC: it starts the real emulator from sap-tests/mfs as its own process, in demo
 * mode (with the simulated EWM), and drives it only through the control API, like the page does.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { MfsEventSchema, MfsTelegramSchema, type MfsSnapshot } from '#lib/shared/mfs.js';
import {
	addFaultRule,
	clearFaultRules,
	importedPackages,
	listScenarios,
	listSetups,
	mfsAction,
	mfsStatus,
	missingPackages,
	readyPort,
	removeFaultRule,
	startEmulator,
	stopEmulator,
	tokenProblem,
	watchMfs
} from './mfs.js';
import { PACKAGES_DIR, TESTS_ROOT } from './paths.js';
import { stopAfterTest } from '../../test/stop-after-test.js';

/** Reads the live view until a snapshot passes `check`. Leaving the loop closes the live view. */
async function waitFor(
	check: (snapshot: MfsSnapshot) => boolean,
	timeoutMs = 15_000
): Promise<MfsSnapshot> {
	const deadline = Date.now() + timeoutMs;
	for await (const snapshot of watchMfs()) {
		if (check(snapshot)) return snapshot;
		if (Date.now() > deadline) break;
	}
	throw new Error('timed out waiting for the Mock PLC');
}

const allConnected = (s: MfsSnapshot) =>
	s.ewm !== undefined && (s.state?.plcs.every((plc) => plc.connected) ?? false);
const stored = (hu: string) => (s: MfsSnapshot) =>
	s.ewm?.hus.some((record) => record.hu === hu && record.status === 'stored') ?? false;
const inClearing = (hu: string) => (s: MfsSnapshot) =>
	s.ewm?.hus.some((record) => record.hu === hu && record.status === 'in-clearing') ?? false;
/** The fault rules a PLC still has. */
const rulesOf = (s: MfsSnapshot, plc: string) =>
	s.state?.plcs.find((candidate) => candidate.id === plc)?.faults.rules ?? [];
const dropFor = (hu: string) => ({ type: 'WTCO', action: 'drop', fields: { hu } }) as const;
/** The id the Mock PLC gave a rule; 0, which no rule has, for one that is missing. */
const idOf = (rule: { id?: number } | undefined) => rule?.id ?? 0;
/** The HUs a PLC's rules are for, in order of their numbers. */
const husOf = (s: MfsSnapshot, plc: string) =>
	rulesOf(s, plc)
		.map((entry) => entry.fields?.hu ?? '')
		.toSorted((a, b) => a.localeCompare(b));
const add = (hu: string) => addFaultRule('SRM2', dropFor(hu));
const ruleCount = (count: number) => (plc: string) => (s: MfsSnapshot) =>
	s.state !== undefined && rulesOf(s, plc).length === count;
const noRules = ruleCount(0);
const oneRule = ruleCount(1);
const twoRules = ruleCount(2);
const fourRules = ruleCount(4);
const stopped = (s: MfsSnapshot) => !s.status.running;
const runEnded = (s: MfsSnapshot) =>
	s.run?.status === 'passed' || s.run?.status === 'failed' || s.run?.status === 'stopped';

/** Starts a Mock PLC with the simulated EWM as its own process, the way one runs on the cluster. */
async function externalMockPlc() {
	const proc = spawn('bun', [resolve(TESTS_ROOT, 'mfs', 'server.mts')], {
		cwd: TESTS_ROOT,
		// Everything the Mock PLC reads is set here: MFS_* settings of the developer's shell (a control
		// token, another setup, an address open to the network) must not reach this one.
		env: {
			...process.env,
			MFS_FAKE_EWM: '1',
			MFS_SETUP: 'sap-example',
			MFS_SPEED: '1',
			MFS_HOST: '127.0.0.1',
			MFS_BASE_PORT: '0',
			MFS_CONTROL_HOST: '127.0.0.1',
			MFS_CONTROL_PORT: '0',
			MFS_CONTROL_TOKEN: ''
		},
		stdio: ['ignore', 'pipe', 'inherit']
	});
	const port = await new Promise<string>((found, failed) => {
		let output = '';
		proc.stdout.on('data', (chunk: Buffer) => {
			output += chunk.toString();
			const ready = /MFS_READY \{"control":(\d+)/.exec(output)?.[1];
			if (ready) found(ready);
		});
		proc.once('exit', () => {
			failed(new Error(`the Mock PLC did not start:\n${output}`));
		});
	});
	return { proc, port };
}

// Each test starts the emulator as its own process, and the live view looks once a second. Vitest's 5 s were
// too short while other checks ran on the same computer. The app gives a start 15 s (START_TIMEOUT_MS in
// mfs.ts); a scenario run waits up to 30 s more.
const TEST_TIMEOUT_MS = 60_000;
/** The wait for the emulator to stop, plus a start still going on. */
const HOOK_TIMEOUT_MS = 40_000;

/**
 * Starts that may still be going on. A test that times out during one leaves it running: without waiting for it,
 * the next test's start fails with "already starting" and every test after it in turn. Vitest does not stop the
 * body of a test that timed out, so it can still interfere with the next test; the time limit makes a timeout
 * rare enough that this is left.
 */
const starts: Promise<unknown>[] = [];

/** A start of the emulator that afterEach waits for. */
function tracked<T>(start: Promise<T>): Promise<T> {
	starts.push(start);
	return start;
}

afterEach(async () => {
	// Settled either way: a start that failed has nothing to stop.
	await Promise.allSettled(starts.splice(0));
	if (stopEmulator()) await waitFor(stopped);
}, HOOK_TIMEOUT_MS);

describe('Mock PLC dependencies', () => {
	test('the packages its source files import are found, without built-ins and relative files', () => {
		const dir = mkdtempSync(join(tmpdir(), 'mfs-deps-'));
		writeFileSync(
			join(dir, 'a.mts'),
			[
				"import { z } from 'zod';",
				"import { thing } from '@scope/pkg/sub';",
				"import { other } from './b.mts';",
				"import { readFileSync } from 'node:fs';",
				"import 'side-effect';"
			].join('\n')
		);
		writeFileSync(join(dir, 'notes.json'), '{ "from": \'ignored\' }');
		expect(importedPackages(dir)).toEqual(['@scope/pkg', 'side-effect', 'zod']);

		mkdirSync(join(dir, 'node_modules', 'zod'), { recursive: true });
		writeFileSync(join(dir, 'node_modules', 'zod', 'package.json'), '{}');
		expect(missingPackages(join(dir, 'node_modules'), importedPackages(dir))).toEqual([
			'@scope/pkg',
			'side-effect'
		]);
	});

	test('the Mock PLC in sap-tests imports zod, and the setup installed it', () => {
		const packages = importedPackages(resolve(TESTS_ROOT, 'mfs'));
		expect(packages).toEqual(['zod']);
		expect(missingPackages(PACKAGES_DIR, packages)).toEqual([]);
	});
});

describe('Mock PLC', { timeout: TEST_TIMEOUT_MS }, () => {
	test('lists the setups of sap-tests/mfs', () => {
		expect(listSetups()).toContain('sap-example');
	});

	test('demo: starts with the simulated EWM connected, stores an HU, and stops', async () => {
		await tracked(startEmulator({ setup: 'sap-example', mode: 'demo', speed: 20 }));
		expect(mfsStatus()).toMatchObject({ running: true, setup: 'sap-example', mode: 'demo' });

		const connected = await waitFor(allConnected);
		expect(connected.setup?.plcs.map((plc) => plc.id)).toEqual(['CONS', 'SRM1', 'SRM2', 'SRM3']);

		await mfsAction('/hus', { hu: '100001' });
		const after = await waitFor(stored('100001'));
		expect(after.state?.hus.find((hu) => hu.hu === '100001')?.at).toBe('A1-01-01');
		expect(after.telegrams.map((t) => t.type)).toContain('WTCO');
		expect(after.events.map((e) => e.text)).toContain('SRM1 delivered HU 100001 to A1-01-01');

		await expect(mfsAction('/hus', { hu: '100001' })).rejects.toThrow(/already in the layout/);
		await expect(mfsAction('/ewm/hus/NOPE/picked', {})).rejects.toThrow(/not at the pick point/);
		await expect(
			tracked(startEmulator({ setup: 'sap-example', mode: 'demo', speed: 1 }))
		).rejects.toThrow(/already running/);

		expect(stopEmulator()).toBe(true);
		const end = await waitFor(stopped);
		expect(end.status.error).toBeUndefined();
	});

	test('a scenario the app started can be paused and stopped by the app: it sends the run token', async () => {
		await tracked(
			startEmulator({ setup: 'sap-example', mode: 'demo', speed: 1, scenario: 'crane-down' })
		);
		await waitFor((snapshot) => snapshot.run?.status === 'running');

		// Without the run token the Mock PLC refuses both (423): the run belongs to whoever started it.
		await mfsAction('/scenario/pause', {});
		await waitFor((snapshot) => snapshot.run?.status === 'paused');
		await mfsAction('/scenario/stop', {});
		await waitFor((snapshot) => snapshot.run?.status === 'stopped');

		expect(stopEmulator()).toBe(true);
		await waitFor(stopped);
	});

	test("a scenario someone else started on a shared Mock PLC: the app's stop is refused, a forced one works", async () => {
		// A Mock PLC that runs elsewhere, as on the cluster: the app only watches and controls it.
		const { proc, port } = await externalMockPlc();
		try {
			process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${port}`;
			delete process.env.MFS_EMULATOR_TOKEN;
			// Started by someone else: the app never saw this run's token.
			const started = await fetch(`${process.env.MFS_EMULATOR_URL}/scenario/start`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name: 'crane-down' })
			});
			expect(started.status).toBe(201);

			const foreign = await waitFor((snapshot) => snapshot.run?.status === 'running');
			expect(foreign.run?.own).toBe(false);
			await expect(mfsAction('/scenario/stop', {})).rejects.toThrow(
				/belongs to whoever started it/
			);
			await expect(mfsAction('/hus', { hu: '100001' })).rejects.toThrow(/belongs to whoever/);

			await mfsAction('/scenario/stop', { force: true });
			await waitFor((snapshot) => snapshot.run?.status === 'stopped');

			// A run the app starts itself is its own.
			await mfsAction('/scenario/start', { name: 'crane-down' });
			const own = await waitFor((snapshot) => snapshot.run?.status === 'running');
			expect(own.run?.own).toBe(true);
			await mfsAction('/scenario/stop', {});
			await waitFor((snapshot) => snapshot.run?.status === 'stopped');
		} finally {
			delete process.env.MFS_EMULATOR_URL;
			proc.kill('SIGTERM');
		}
	});

	test('fault rules: one is added next to those there, acts on its telegram and is gone; one is taken back', async () => {
		await tracked(startEmulator({ setup: 'sap-example', mode: 'demo', speed: 20 }));
		const start = await waitFor(allConnected);
		expect(start.setup?.sends?.map((sent) => sent.type)).toEqual(['WTCO', 'SCAN', 'STAT']);

		const late = { type: 'WTCO', action: 'delay', delayMs: 50, times: 2 } as const;
		const changed = { type: 'SCAN', action: 'change', set: { result: 'CONT' } } as const;
		await addFaultRule('CONS', late);
		await addFaultRule('CONS', changed);
		const [first, second] = rulesOf(await waitFor(twoRules('CONS')), 'CONS');
		expect([first, second]).toMatchObject([late, { ...changed, times: 1 }]);

		await removeFaultRule('CONS', idOf(first));
		// The scan goes out as a contour error, so EWM sends the HU to clearing; the rule is used up.
		await mfsAction('/hus', { hu: '100001' });
		const after = await waitFor(inClearing('100001'));
		expect(rulesOf(after, 'CONS')).toEqual([]);
		expect(after.telegrams.find((t) => t.type === 'SCAN')).toMatchObject({
			fields: { result: 'CONT' },
			note: 'result changed (fault rule)'
		});
		// Used up already: taking it back again is fine.
		await removeFaultRule('CONS', idOf(second));

		await expect(addFaultRule('NOPE', late)).rejects.toThrow(/unknown PLC NOPE/);
		await expect(removeFaultRule('NOPE', 1)).rejects.toThrow(/unknown PLC NOPE/);
		await expect(
			addFaultRule('CONS', { type: 'WTCO', action: 'change', set: { nope: 'x' } })
		).rejects.toThrow(/WTCO has no field "nope"/);
	});

	test('fault rules: of two that say the same, the one with the given id is removed', async () => {
		await tracked(startEmulator({ setup: 'sap-example', mode: 'demo', speed: 20 }));
		await waitFor(allConnected);
		const drop = { type: 'WTCO', action: 'drop' } as const;
		await addFaultRule('SRM1', { ...drop, times: 3 });
		await addFaultRule('SRM1', drop);
		const [first, second] = rulesOf(await waitFor(twoRules('SRM1')), 'SRM1');
		expect(first?.id).not.toBe(second?.id);

		await removeFaultRule('SRM1', idOf(second));
		const left = rulesOf(await waitFor(oneRule('SRM1')), 'SRM1');
		expect(left).toEqual([{ ...drop, times: 3, id: first?.id }]);
		// Gone already: nothing else is removed in its place.
		await removeFaultRule('SRM1', idOf(second));
		expect(rulesOf(await waitFor(oneRule('SRM1')), 'SRM1')).toEqual(left);
	});

	test('fault rules: additions made at the same moment all take effect, next to one that is refused', async () => {
		await tracked(startEmulator({ setup: 'sap-example', mode: 'demo', speed: 20 }));
		await waitFor(allConnected);

		const results = await Promise.allSettled([
			add('1'),
			addFaultRule('SRM2', { type: 'NOPE', action: 'drop' }),
			add('2'),
			add('3'),
			add('4')
		]);
		expect(results.map((result) => result.status)).toEqual([
			'fulfilled',
			'rejected',
			'fulfilled',
			'fulfilled',
			'fulfilled'
		]);
		const after = await waitFor(fourRules('SRM2'));
		expect(husOf(after, 'SRM2')).toEqual(['1', '2', '3', '4']);
		expect(new Set(rulesOf(after, 'SRM2').map((entry) => entry.id)).size).toBe(4);

		await clearFaultRules('SRM2');
		expect(rulesOf(await waitFor(noRules('SRM2')), 'SRM2')).toEqual([]);
	});

	test('lists the scenario files with their setup and modes', () => {
		expect(listScenarios()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: 'putaway', setup: 'sap-example', modes: ['demo'] }),
				expect.objectContaining({
					name: 'crane-down',
					title: 'Stacker crane fails with a task waiting'
				})
			])
		);
	});

	test('starts with a scenario, which runs on the Mock PLC and passes', async () => {
		await tracked(
			startEmulator({
				setup: 'sap-example',
				mode: 'demo',
				speed: 20,
				scenario: 'bin-occupied'
			})
		);

		const end = await waitFor(runEnded, 30_000);
		// The whole run on failure: which step or check went wrong.
		expect(end.run).toMatchObject({ status: 'passed' });
		expect(end.run?.error).toBeUndefined();
		expect(end.run?.checks.every((check) => check.ok)).toBe(true);
		expect(end.scenarios?.map((s) => s.name)).toContain('connection-lost');
	});

	test('a scenario that does not exist is reported, and the Mock PLC keeps running', async () => {
		await expect(
			tracked(startEmulator({ setup: 'sap-example', mode: 'demo', speed: 20, scenario: 'nope' }))
		).rejects.toThrow(/running, but the scenario did not start: there is no scenario "nope"/);
		expect(mfsStatus().running).toBe(true);
	});

	test('two starts at the same moment start one emulator', async () => {
		const input = { setup: 'sap-example', mode: 'demo', speed: 20 } as const;
		const results = await Promise.allSettled([
			tracked(startEmulator(input)),
			tracked(startEmulator(input))
		]);
		expect(results.map((result) => result.status).toSorted()).toEqual(['fulfilled', 'rejected']);
		const refused = results.filter(
			(result): result is PromiseRejectedResult => result.status === 'rejected'
		);
		expect(refused.map((result) => String(result.reason)).join()).toContain('already starting');
		expect(mfsStatus()).toMatchObject({ running: true, setup: 'sap-example' });
		// The one that runs is the one the app knows, so stopping it leaves none behind.
		expect(stopEmulator()).toBe(true);
		await waitFor(stopped);
	});

	test('a module evaluated again knows the emulator that runs: no second one starts, and its stop ends it', async () => {
		// A copy of its own, imported after the setup forgot what the process kept: the app's first evaluation.
		vi.resetModules();
		const first = await import('./mfs.js');
		stopAfterTest(first.stopEmulator, () => first.mfsStatus().running, HOOK_TIMEOUT_MS);
		const input = { setup: 'sap-example', mode: 'demo', speed: 20 } as const;
		await first.startEmulator(input);
		const before = first.mfsStatus();
		// What the dev server does when a file this module imports changes.
		vi.resetModules();
		const again = await import('./mfs.js');
		expect(again.mfsStatus()).toEqual(before);
		await expect(again.startEmulator(input)).rejects.toThrow(/already running/);
		expect(again.stopEmulator()).toBe(true);
		await vi.waitFor(
			() => {
				expect(first.mfsStatus().running).toBe(false);
			},
			{ timeout: HOOK_TIMEOUT_MS }
		);
	});

	test('refuses a setup that does not exist', async () => {
		await expect(tracked(startEmulator({ setup: 'nope', mode: 'demo', speed: 1 }))).rejects.toThrow(
			/no setup "nope"/
		);
		expect(mfsStatus().running).toBe(false);
	});
});

describe('Mock PLC start line', () => {
	test('only a well-formed ready line gives the control port', () => {
		expect(readyPort('MFS_READY {"control":4711,"plcs":{},"fakeEwm":true}')).toBe(4711);
		expect(readyPort('  PLC CONS on port 47101')).toBeUndefined();
		expect(readyPort('MFS_READY {"control":"x"}')).toBeUndefined();
		// Text from a telegram that reached the emulator's log: no JSON behind it. This used to throw in the
		// stream's listener and ended the app.
		expect(
			readyPort('MFS_READY → GR refused (NORT): the layout has no connection')
		).toBeUndefined();
		expect(readyPort('MFS_READY {')).toBeUndefined();
	});
});

describe('Mock PLC texts', () => {
	test('a text longer than the limit is cut, so one entry does not fail the whole answer', () => {
		const long = 'x'.repeat(3000);
		const telegram = MfsTelegramSchema.parse({
			n: 1,
			at: 0,
			channel: 'CONS',
			from: 'EWM1',
			to: 'CONS',
			type: '?',
			seq: '',
			fields: { bytes: long },
			note: long
		});
		expect(telegram.fields.bytes).toHaveLength(2000);
		expect(telegram.note).toHaveLength(2000);
		expect(telegram.channel).toBe('CONS');
		expect(MfsEventSchema.parse({ n: 1, at: 0, text: long }).text).toHaveLength(2000);
	});
});

describe('Mock PLC elsewhere', () => {
	const token = { MFS_EMULATOR_TOKEN: 't'.repeat(48) };
	test('the control token is not sent over plain http to another computer', () => {
		expect(tokenProblem('http://mfs.cluster.local:47100', token)).toMatch(/not https/);
		expect(tokenProblem('https://mfs.cluster.local', token)).toBeUndefined();
		expect(tokenProblem('http://127.0.0.1:47100', token)).toBeUndefined();
		expect(tokenProblem('http://localhost:47100', token)).toBeUndefined();
		// Nothing to protect without a token; and a network that encrypts by itself can say so.
		expect(tokenProblem('http://mfs.cluster.local:47100', {})).toBeUndefined();
		expect(
			tokenProblem('http://mfs.cluster.local:47100', { ...token, MFS_EMULATOR_ALLOW_HTTP: '1' })
		).toBeUndefined();
	});
});

/**
 * Stands in front of a Mock PLC and passes every request on. Only the answer to a scenario's start never comes
 * back: the start is carried out, and its caller runs into the time limit.
 */
function losingStartAnswers(target: string): Server {
	const forward = async (request: IncomingMessage, body: Buffer, response: ServerResponse) => {
		const passedOn = new Headers();
		for (const name of ['authorization', 'content-type', 'x-mfs-run']) {
			const value = request.headers[name];
			if (typeof value === 'string') passedOn.set(name, value);
		}
		const answer = await fetch(target + (request.url ?? ''), {
			method: request.method,
			headers: passedOn,
			body: body.length > 0 ? new Uint8Array(body) : undefined
		});
		const text = await answer.text();
		if (request.url === '/scenario/start') return;
		response.writeHead(answer.status, { 'content-type': 'application/json' }).end(text);
	};
	return createServer((request, response) => {
		const chunks: Buffer[] = [];
		request.on('data', (chunk: Buffer) => {
			chunks.push(chunk);
		});
		request.on('end', () => {
			// The Mock PLC behind it is gone: say so to the caller instead of leaving it without an answer.
			forward(request, Buffer.concat(chunks), response).catch((error: unknown) => {
				response.writeHead(502, { 'content-type': 'application/json' });
				response.end(JSON.stringify({ error: String(error) }));
			});
		});
	});
}
/** The port a server listens on. */
function portOf(server: Server): number {
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('the server is not listening');
	return address.port;
}
/** The live view got through to the Mock PLC, or says why not. */
const answered = (s: MfsSnapshot) => s.state !== undefined || s.status.error !== undefined;

describe('a Mock PLC elsewhere that does not answer', () => {
	afterEach(() => {
		delete process.env.MFS_EMULATOR_URL;
		delete process.env.MFS_EMULATOR_TIMEOUT_MS;
	});

	test('a command fails after the time limit, and the live view shows why instead of standing still', async () => {
		// Takes the connection and never answers: a hung process, or a proxy in front of one that is gone.
		const silent = createServer();
		await new Promise<void>((done) => {
			silent.listen(0, '127.0.0.1', done);
		});
		try {
			const port = portOf(silent);
			process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${port}`;
			process.env.MFS_EMULATOR_TIMEOUT_MS = '200';

			await expect(mfsAction('/hus', { hu: '100001' })).rejects.toThrow(
				'The emulator did not answer within 0.2 s (/hus).'
			);
			const snapshot = await waitFor((s) => s.status.error !== undefined);
			expect(snapshot.status.error).toBe('The emulator did not answer within 0.2 s (/setup).');
		} finally {
			silent.closeAllConnections();
			silent.close();
		}
	});

	test("a scenario whose start was carried out but not answered is still the app's to stop", async () => {
		const { proc, port } = await externalMockPlc();
		const proxy = losingStartAnswers(`http://127.0.0.1:${port}`);
		await new Promise<void>((done) => {
			proxy.listen(0, '127.0.0.1', done);
		});
		try {
			process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${portOf(proxy)}`;
			process.env.MFS_EMULATOR_TIMEOUT_MS = '1000';

			await expect(mfsAction('/scenario/start', { name: 'crane-down' })).rejects.toThrow(
				'The emulator did not answer within 1 s (/scenario/start).'
			);

			// It runs, and it is the app's own: the app chose its run token and sent it with the start.
			const started = await waitFor((snapshot) => snapshot.run?.status === 'running');
			expect(started.run?.own).toBe(true);
			await mfsAction('/scenario/stop', {});
			await waitFor((snapshot) => snapshot.run?.status === 'stopped');
		} finally {
			proxy.closeAllConnections();
			proxy.close();
			proc.kill('SIGTERM');
		}
	});

	test('a time limit that is no whole number from 1 to 600000 is not used', async () => {
		const { proc, port } = await externalMockPlc();
		try {
			process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${port}`;
			for (const limit of ['0', '-5', 'soon', '1.5', '600001', '3000000000', '5000000000']) {
				process.env.MFS_EMULATOR_TIMEOUT_MS = limit;
				// oxlint-disable-next-line no-await-in-loop -- one setting after the other
				const snapshot = await waitFor(answered);
				expect(snapshot.status.error).toBeUndefined();
			}
		} finally {
			proc.kill('SIGTERM');
		}
	});
});
