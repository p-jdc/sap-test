// KI-generiert, geprüft von: <Name>
// The `mfs` fixture (sap-plugin/mfs.ts) against the local Mock PLC with the simulated EWM
// (`bun run test:mfs` sets MFS_MOCK=1). Without a Mock PLC these tests are skipped.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { test, expect } from '../../sap-plugin/mfs';

const contourError = {
	title: 'Contour error, written in the test',
	description: 'A one-off scenario: the HU sticks out and must end in clearing.',
	setup: 'sap-example',
	modes: ['demo' as const],
	steps: [{ enter: 'A', idPoint: 'CONT' as const }, { wait: { hu: 'A', at: 'CLEAR' } }]
};

test('runs a scenario file and returns its HU numbers', async ({ mfs }) => {
	const result = await mfs.runScenario('putaway');

	expect(result.status).toBe('passed');
	expect(result.hus.A).toMatch(/^\d+$/);
	expect(result.checks.every((check) => check.ok)).toBe(true);
	// The run is attached to the test, for the report and the app's run view.
	expect(test.info().attachments.map((a) => a.name)).toContain(
		'Mock PLC scenario: Putaway into the high rack'
	);
});

test('HU numbers given by the test are the ones the scenario uses', async ({ mfs }) => {
	const result = await mfs.runScenario('putaway', { hus: { A: '112345678000004711' } });

	expect(result.hus).toEqual({ A: '112345678000004711' });
	expect(result.checks.map((check) => check.detail)).toContain(
		'A (112345678000004711) at A1-01-01'
	);
	await expect(mfs.runScenario('putaway', { hus: { B: '1' } })).rejects.toThrow(
		'HU number for B: no HU B enters'
	);
});

test('runs a scenario written in the test', async ({ mfs }) => {
	const result = await mfs.runScenario({
		...contourError,
		expect: [{ hu: 'A', at: 'CLEAR', ewm: 'in-clearing' }]
	});

	expect(result).toMatchObject({ status: 'passed', title: 'Contour error, written in the test' });
	expect(result.steps.map((step) => step.status)).toEqual(['done', 'done']);
});

test('a scenario that does not pass fails the call with the unmet expectation', async ({ mfs }) => {
	await expect(
		mfs.runScenario({ ...contourError, expect: [{ hu: 'A', at: 'bin' }] })
	).rejects.toThrow(/failed\n {2}not met: A is in a bin: A \(\d+\) is at CLEAR/);
});

test('with expectPass: false the failed run is returned for checking', async ({ mfs }) => {
	const result = await mfs.runScenario(
		{ ...contourError, expect: [{ hu: 'A', at: 'bin' }] },
		{ expectPass: false }
	);

	expect(result.status).toBe('failed');
	expect(result.checks).toEqual([
		{ title: 'A is in a bin', ok: false, detail: `A (${result.hus.A}) is at CLEAR` }
	]);
});

test('a scenario the Mock PLC cannot run is refused with the reason', async ({ mfs }) => {
	await expect(mfs.runScenario('no-such-scenario')).rejects.toThrow(
		'Mock PLC: there is no scenario "no-such-scenario"'
	);
	await expect(
		mfs.runScenario({ ...contourError, steps: [{ wait: { hu: 'B', at: 'bin' } }] })
	).rejects.toThrow(/invalid:\n- step 1: HU B is used before it enters/);
});

// The Mock PLC is shared on the cluster: a scenario belongs to whoever started it. These two go to the control
// API directly, as a second person's test or app would.
const api = process.env.MFS_EMULATOR_URL?.replace(/\/+$/, '') ?? '';
const headers = (run?: string) => ({
	'content-type': 'application/json',
	...(process.env.MFS_EMULATOR_TOKEN
		? { authorization: `Bearer ${process.env.MFS_EMULATOR_TOKEN}` }
		: {}),
	...(run ? { 'x-mfs-run': run } : {})
});
const get = (path: string, run?: string) => fetch(api + path, { headers: headers(run) });
const post = (path: string, body: unknown = {}, run?: string) =>
	fetch(api + path, { method: 'POST', headers: headers(run), body: JSON.stringify(body) });
const waiting = (pause: string) => ({
	scenario: { ...contourError, steps: [{ enter: 'A' as const }, { pause }], expect: [] }
});
/** The port a server listens on. */
function portOf(server: Server): number {
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('the server is not listening');
	return address.port;
}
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
const NO_MOCK_PLC =
	'MFS_EMULATOR_URL is not set: these tests need a Mock PLC, like the others here';
/** Puts an environment variable back to what it was, also when it was not set. */
const restore = (name: string, value: string | undefined) => {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
};
/** The run tokens of the scenarios these tests started themselves. */
const ownRuns: string[] = [];
const runToken = async (response: Response) => {
	const run: unknown = await response.json();
	const token = run && typeof run === 'object' && 'token' in run ? String(run.token) : '';
	ownRuns.push(token);
	return token;
};
const currentStatus = async () => {
	const run: unknown = await (await get('/scenario')).json();
	return run && typeof run === 'object' && 'status' in run ? run.status : undefined;
};

// These tests start scenarios themselves, so the fixture does not stop them: a failed check must not leave
// one holding the Mock PLC for the tests after it. Each is stopped with its own token, never by force: on a
// shared Mock PLC the scenario running by now may be someone else's. One that has ended is refused (409).
test.afterEach(async () => {
	for (const token of ownRuns.splice(0)) await post('/scenario/stop', {}, token);
});

test('while a scenario runs, only its run token may change anything', async ({ mfs }) => {
	expect(mfs).toBeDefined();
	const started = await post('/scenario/start', waiting('1000s'));
	expect(started.status).toBe(201);
	const token = await runToken(started);
	expect(token).not.toBe('');

	// Everyone can watch the run, but the token is only in the answer to the start.
	expect(await (await get('/scenario')).json()).not.toHaveProperty('token');
	for (const [path, body, run] of [
		['/scenario/stop', {}, undefined],
		['/scenario/pause', {}, 'not-the-token'],
		['/scenario/start', { name: 'putaway' }, undefined],
		['/hus', { hu: '100001' }, undefined],
		['/devices/SRM1/status', { status: 'DOWN' }, undefined],
		['/ewm/hus/100001/picked', {}, undefined]
	] as const) {
		const refused = await post(path, body, run);
		expect(refused.status, path).toBe(423);
		expect(await refused.json(), path).toEqual({
			error: expect.stringMatching(/is (still )?running/)
		});
	}
	expect(await currentStatus()).toBe('running');

	expect((await post('/scenario/pause', {}, token)).status).toBe(200);
	expect((await post('/scenario/resume', {}, token)).status).toBe(200);
	expect((await post('/scenario/stop', {}, token)).status).toBe(200);
	await expect.poll(currentStatus).toBe('stopped');
	// Ended: the Mock PLC is free for all again, and the refusal is the ordinary one.
	expect((await post('/scenario/pause')).status).toBe(409);

	// The way out when a run token is lost: a stop that says `force`.
	const lost = await post('/scenario/start', waiting('1000s'));
	expect(lost.status).toBe(201);
	await runToken(lost);
	expect((await post('/scenario/stop', { force: true })).status).toBe(200);
	await expect.poll(currentStatus).toBe('stopped');
});

// A Mock PLC that takes the connection and never answers: a hung process, or a proxy in front of one that is
// gone. The fixture reads the address when a test starts, so it is set before that and put back afterwards.
test.describe('a Mock PLC that does not answer', () => {
	// These set the address themselves, which would undo the fixture's skip: said here instead.
	test.skip(!api, NO_MOCK_PLC);
	const before = { url: process.env.MFS_EMULATOR_URL, limit: process.env.MFS_EMULATOR_TIMEOUT_MS };
	let silent: Server;

	test.beforeAll(async () => {
		silent = createServer();
		await new Promise<void>((resolve) => {
			silent.listen(0, '127.0.0.1', resolve);
		});
		const port = portOf(silent);
		process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${port}`;
		process.env.MFS_EMULATOR_TIMEOUT_MS = '300';
	});
	test.afterAll(async () => {
		restore('MFS_EMULATOR_URL', before.url);
		restore('MFS_EMULATOR_TIMEOUT_MS', before.limit);
		silent.closeAllConnections();
		await new Promise((resolve) => {
			silent.close(resolve);
		});
	});

	test('runScenario fails after the time limit and says what did not answer', async ({ mfs }) => {
		const started = Date.now();

		await expect(mfs.runScenario('putaway')).rejects.toThrow(
			/Mock PLC: no answer within 0\.3 s \(POST \/scenario\/start at http:\/\/127\.0\.0\.1:\d+\)/
		);

		// Long before the run's own timeout (120 s), which would name no cause.
		expect(Date.now() - started).toBeLessThan(10_000);
	});
});

// The start reaches the Mock PLC and is carried out, but its answer is lost on the way back. The fixture chose
// the run token itself, so the scenario is still its own to stop.
test.describe('a start that was carried out but not answered', () => {
	// These set the address themselves, which would undo the fixture's skip: said here instead.
	test.skip(!api, NO_MOCK_PLC);
	const before = { url: process.env.MFS_EMULATOR_URL, limit: process.env.MFS_EMULATOR_TIMEOUT_MS };
	let proxy: Server;

	test.beforeAll(async () => {
		proxy = losingStartAnswers(api);
		await new Promise<void>((resolve) => {
			proxy.listen(0, '127.0.0.1', resolve);
		});
		process.env.MFS_EMULATOR_URL = `http://127.0.0.1:${portOf(proxy)}`;
		process.env.MFS_EMULATOR_TIMEOUT_MS = '1000';
	});
	test.afterAll(async () => {
		restore('MFS_EMULATOR_URL', before.url);
		restore('MFS_EMULATOR_TIMEOUT_MS', before.limit);
		proxy.closeAllConnections();
		await new Promise((resolve) => {
			proxy.close(resolve);
		});
	});

	test('the scenario is stopped and the error says that it may have started', async ({ mfs }) => {
		await expect(mfs.runScenario(waiting('1000s').scenario)).rejects.toThrow(
			/no answer within 1 s \(POST \/scenario\/start at .*The scenario may have started all the same; a stop was sent for it\./
		);

		// It had started: the Mock PLC shows this test's scenario, stopped by the fixture.
		expect(await (await get('/scenario')).json()).toMatchObject({ title: contourError.title });
		await expect.poll(currentStatus).toBe('stopped');
	});
});

// A limit a timer cannot hold would end every call at once (Node cuts it down to 1 ms): it is not used.
test.describe('a time limit far too long', () => {
	const before = process.env.MFS_EMULATOR_TIMEOUT_MS;
	test.beforeAll(() => {
		process.env.MFS_EMULATOR_TIMEOUT_MS = '3000000000';
	});
	test.afterAll(() => {
		restore('MFS_EMULATOR_TIMEOUT_MS', before);
	});

	test('runScenario runs with the usual limit', async ({ mfs }) => {
		expect((await mfs.runScenario('putaway')).status).toBe('passed');
	});
});

test('a caller may choose its run token and holds it before the answer', async ({ mfs }) => {
	expect(mfs).toBeDefined();
	const chosen = `chosen-by-the-caller-${Date.now()}`;
	ownRuns.push(chosen);

	const first = await post('/scenario/start', waiting('1000s'), chosen);
	expect(first.status).toBe(201);
	expect(await first.json()).toMatchObject({ token: chosen });
	expect(await (await get('/scenario', chosen)).json()).toMatchObject({ own: true });
	expect((await post('/scenario/stop', {}, chosen)).status).toBe(200);
	await expect.poll(currentStatus).toBe('stopped');

	// Used again for the caller's next run, the token is that run's.
	const again = await post(
		'/scenario/start',
		{ scenario: { ...waiting('1000s').scenario, title: 'The second run' } },
		chosen
	);
	expect(again.status).toBe(201);
	expect(await (await get('/scenario/own', chosen)).json()).toMatchObject({
		title: 'The second run',
		status: 'running'
	});
	expect((await post('/scenario/stop', {}, chosen)).status).toBe(200);
	await expect.poll(currentStatus).toBe('stopped');

	// A token that could be guessed, or that is no token at all, is refused before anything starts.
	for (const bad of ['short', 'with spaces in it, and long enough', 'x'.repeat(129)]) {
		const refused = await post('/scenario/start', waiting('1000s'), bad);
		expect(refused.status, bad).toBe(400);
		expect(await refused.json(), bad).toEqual({
			error: 'the run token in x-mfs-run must be 16 to 128 letters, digits, "-" or "_"'
		});
	}
	expect(await currentStatus()).toBe('stopped');
});

test("runScenario waits for another caller's scenario to end instead of failing", async ({
	mfs
}) => {
	const other = await post('/scenario/start', waiting('20s'));
	expect(other.status).toBe(201);
	const theirs = await runToken(other);

	const result = await mfs.runScenario('putaway');

	expect(result.status).toBe('passed');
	// The other run was left alone: its token is of no use any more, because it ended by itself.
	expect((await post('/scenario/pause', {}, theirs)).status).toBe(409);
});

test('a run stays readable by its token after the next caller has started', async ({ mfs }) => {
	expect(mfs).toBeDefined();
	const first = await post('/scenario/start', waiting('1000s'));
	const mine = await runToken(first);
	expect((await post('/scenario/stop', {}, mine)).status).toBe(200);
	await expect.poll(currentStatus).toBe('stopped');
	const second = await post('/scenario/start', {
		scenario: { ...waiting('1000s').scenario, title: 'The next caller' }
	});
	const theirs = await runToken(second);

	// The current run is the other caller's; whoever started the first still reads how it ended.
	expect(await (await get('/scenario', mine)).json()).toMatchObject({
		title: 'The next caller',
		own: false
	});
	expect(await (await get('/scenario', theirs)).json()).toMatchObject({ own: true });
	expect(await (await get('/scenario/own', mine)).json()).toMatchObject({
		title: contourError.title,
		status: 'stopped'
	});
	expect((await get('/scenario/own', 'not-a-token')).status).toBe(404);
	expect((await get('/scenario/own')).status).toBe(404);
});

test('a scenario started without await runs while the test does something else', async ({
	mfs
}) => {
	// As a test against a real EWM does with a scenario that waits for EWM (retrieval-ewm): start it, act
	// elsewhere while it runs, then wait for its end.
	const hu = '112345678000004799';
	const run = mfs.runScenario(
		{ ...contourError, steps: [{ enter: 'A' }, { wait: { hu: 'A', at: 'bin' } }] },
		{ hus: { A: hu } }
	);

	// Meanwhile the test looks at the Mock PLC, where the HU is on its way.
	await expect
		.poll(async () => JSON.stringify(await (await get('/state')).json()), {
			message: 'the HU of the running scenario in the Mock PLC'
		})
		.toContain(hu);

	const result = await run;
	expect(result).toMatchObject({ status: 'passed', hus: { A: hu } });
	expect(result.steps.map((step) => step.status)).toEqual(['done', 'done']);
});

// A test that starts a scenario without `await` and fails before it waits for it: the run is stopped
// at teardown and ends with an error nobody waits for. That error belongs to this test alone.
test.describe('a scenario nobody waited for', () => {
	test.describe.configure({ mode: 'serial' });

	test('the test fails with its own error', async ({ mfs }) => {
		test.fail();
		const run = mfs.runScenario(waiting('1000s').scenario);
		await expect.poll(currentStatus).toBe('running');

		// Stands for a check in EWM that fails before the test waits for the run.
		expect(await currentStatus(), 'a check that fails').toBe('passed');
		await run;
	});

	test('a test that never waits for its scenario fails, although nothing in it failed', async ({
		mfs
	}) => {
		// Expected to fail: without the fixture's error at the end this test would pass, with its scenario
		// stopped half-way.
		test.fail();
		const run = mfs.runScenario(waiting('1000s').scenario);
		await expect.poll(currentStatus).toBe('running');

		expect(run).toBeInstanceOf(Promise);
	});

	test('the next test finds the Mock PLC free and gets no error of the run before', async ({
		mfs
	}) => {
		expect(await currentStatus()).toBe('stopped');
		// Longer than the run before takes to notice that it was stopped.
		const result = await mfs.runScenario({
			...contourError,
			steps: [{ enter: 'A', idPoint: 'CONT' }, { wait: { hu: 'A', at: 'CLEAR' } }, { pause: '2s' }]
		});

		expect(result.status).toBe('passed');
		expect(test.info().errors).toEqual([]);
	});
});
