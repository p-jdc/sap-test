// Runs the PLC emulator as a service, for a real EWM to connect to, or with the fake EWM for a demo.
//   node mfs/server.mts        (or bun; from sap-tests)
// Settings by environment:
//   MFS_SETUP         mock setup in setups/ (default sap-example)
//   MFS_HOST          address the PLC ports listen on (default 127.0.0.1)
//   MFS_CONTROL_HOST  address the control API listens on (default 127.0.0.1)
//   MFS_CONTROL_TOKEN token every control API request must carry (at least 32 characters); required
//                     when MFS_CONTROL_HOST is not this computer
//   MFS_ALLOWED_PEERS addresses that may connect to the PLC ports, comma-separated (EWM's application
//                     servers); without it any address may. With MFS_FAKE_EWM=1 this computer's addresses
//                     are added, for the fake EWM
//   MFS_BASE_PORT     first PLC port, the others follow (default 47101; 0 = free ports)
//   MFS_CONTROL_PORT  HTTP control API (default 47100; 0 = a free port)
//   MFS_SPEED         time factor (default 1)
//   MFS_FAKE_EWM      1 = also start the fake EWM, connected to all PLCs; its actions are under /ewm
//   MFS_STOP_WITH_PARENT
//                     1 = stop when its input closes. For a program that starts it with an input it keeps
//                     open (the app): when that program is gone, however it ended, the Mock PLC goes too.
// When ready it prints one line `MFS_READY {"control":…,"plcs":{…},"fakeEwm":…}` for programs that start it.
import { createServer } from 'node:http';
import { z } from 'zod';
import { allowedPeersFrom, Emulator } from './emulator.mts';
import { FakeEwm } from './fake-ewm.mts';
import {
	authorize,
	fail,
	isLoopback,
	json,
	MIN_TOKEN_LENGTH,
	printable,
	readBody,
	requestTarget,
	UserError
} from './http.mts';
import { HuNumbersSchema, ScenarioRunner, ScenarioSchema } from './scenario.mts';
import { loadSetup } from './setup.mts';

const env = process.env;
const host = env.MFS_HOST || '127.0.0.1';
// The control API has its own address: the PLC ports must be reachable by EWM, the control API
// only by whoever runs the tests. Beyond this computer it needs a token.
const controlHost = env.MFS_CONTROL_HOST || '127.0.0.1';
const controlToken = env.MFS_CONTROL_TOKEN || undefined;
if (!isLoopback(controlHost) && !controlToken) {
	console.error(
		`MFS_CONTROL_HOST=${controlHost} opens the control API to the network. Set MFS_CONTROL_TOKEN as well; requests then need "Authorization: Bearer <token>".`
	);
	process.exit(1);
}
// A short token can be guessed: nothing limits the tries.
if (controlToken && controlToken.length < MIN_TOKEN_LENGTH) {
	console.error(
		`MFS_CONTROL_TOKEN has ${controlToken.length} characters; it needs at least ${MIN_TOKEN_LENGTH}, random ones (for example \`openssl rand -hex 24\`).`
	);
	process.exit(1);
}
// A list that names no address (a stray comma, an empty value from a template) must not read as "no
// restriction": whoever set it believes the PLC ports are restricted.
const allowedPeers = allowedPeersFrom(env);
if (allowedPeers?.length === 0) {
	console.error(
		`MFS_ALLOWED_PEERS=${JSON.stringify(env.MFS_ALLOWED_PEERS)} names no address. List the addresses that may connect to the PLC ports, comma-separated, or leave the variable out to allow any address.`
	);
	process.exit(1);
}
const port = (value: string | undefined, fallback: number) =>
	value === undefined || value === '' ? fallback : Number(value);
const setup = loadSetup(env.MFS_SETUP || 'sap-example');
const speed = Number(env.MFS_SPEED || 1);
const emulator = new Emulator({
	setup,
	host,
	basePort: port(env.MFS_BASE_PORT, 47101),
	speed,
	allowedPeers
});
const plcs = await emulator.start();
const ewm = env.MFS_FAKE_EWM === '1' ? new FakeEwm({ setup }) : undefined;
await ewm?.connect(plcs);

const RetrieveBody = z.object({ to: z.string().min(1) });

/** The fake EWM's actions: what a warehouse clerk would trigger in EWM. */
async function ewmRoute(
	fake: FakeEwm,
	request: Parameters<typeof readBody>[0],
	response: Parameters<typeof json>[0]
) {
	const { method, path, parts } = requestTarget(request);
	if (method === 'GET' && path === '/ewm/state') return json(response, 200, fake.snapshot());
	const hu = parts[2];
	try {
		if (method === 'POST' && parts[1] === 'hus' && hu && parts[3] === 'retrieve') {
			fake.retrieve(hu, (await readBody(request, RetrieveBody)).to);
			return json(response, 200, { ok: true });
		}
		if (method === 'POST' && parts[1] === 'hus' && hu && parts[3] === 'picked') {
			fake.picked(hu);
			return json(response, 200, { ok: true });
		}
	} catch (error) {
		if (error instanceof UserError) throw error;
		throw new UserError(error instanceof Error ? error.message : String(error), 409);
	}
	throw new UserError(`no route ${method} ${path}`, 404);
}

const scenarios = new ScenarioRunner({ emulator, ewm, speed });

/**
 * A scenario belongs to whoever started it. The start answers with a run token, and while the run goes on every
 * request that changes something must carry it in this header, or is refused with 423: another person's test
 * on a shared Mock PLC cannot stop the run or move HUs under it. Reading stays open to all.
 */
const RUN_HEADER = 'x-mfs-run';
/** A run token a caller may choose: long enough not to be guessed, and nothing that needs escaping. */
const RUN_TOKEN = /^[\w-]{16,128}$/;
const StopBody = z.strictObject({ force: z.boolean().optional() });
function runToken(request: Parameters<typeof readBody>[0]): string | undefined {
	const value = request.headers[RUN_HEADER];
	return typeof value === 'string' && value ? value : undefined;
}
/**
 * A scenario file by name, or a whole scenario written by the caller (a test's own, one-off situation). `hus`
 * gives its HUs their numbers: needed against a real EWM, which must know an HU before it arrives.
 */
const hus = HuNumbersSchema.optional();
const StartScenarioBody = z.union([
	z.strictObject({ name: z.string().min(1), hus }),
	z.strictObject({ scenario: ScenarioSchema, name: z.string().min(1).optional(), hus })
]);

/** Scenarios: list the ones this Mock PLC can run, start one, and pause, resume or stop the run. */
async function scenarioRoute(
	request: Parameters<typeof readBody>[0],
	response: Parameters<typeof json>[0]
) {
	const { method, path } = requestTarget(request);
	if (method === 'GET' && path === '/scenarios') return json(response, 200, scenarios.available());
	if (method === 'GET' && path === '/scenario') {
		// The current or last run, for everyone. `own` tells a caller that sends its run token whether this
		// run is the one it started (the app offers pause and stop only then).
		const run = scenarios.state();
		return json(response, 200, run ? { ...run, own: scenarios.owns(runToken(request)) } : null);
	}
	if (method === 'GET' && path === '/scenario/own') {
		// The caller's own run, also after someone else's has started: `GET /scenario` then shows the other one.
		const run = scenarios.own(runToken(request));
		if (!run) throw new UserError('no scenario was started with this run token', 404);
		return json(response, 200, run);
	}
	if (method === 'POST' && path === '/scenario/start') {
		const body = await readBody(request, StartScenarioBody);
		// A caller may choose the run token itself by sending it with the start. It then holds the token
		// before the answer arrives, and can stop the run when that answer is lost (a timeout on its side).
		const chosen = runToken(request);
		if (chosen !== undefined && !RUN_TOKEN.test(chosen))
			throw new UserError(
				`the run token in ${RUN_HEADER} must be 16 to 128 letters, digits, "-" or "_"`,
				400
			);
		const run = scenarios.start(
			'scenario' in body ? { name: body.name ?? 'inline', ...body.scenario } : body.name,
			body.hus,
			chosen
		);
		// Only this answer carries the run token; GET /scenario shows the run to everyone without it.
		return json(response, 201, { ...run, token: scenarios.token });
	}
	if (method === 'POST' && path === '/scenario/stop') {
		// `force` is the way out when the run token is lost (the test process was killed, the app restarted
		// with a paused run): said explicitly, anyone with access to the control API may stop the run.
		if (!(await readBody(request, StopBody)).force) scenarios.claim(runToken(request));
		return json(response, 200, (scenarios.stop(), { ok: true }));
	}
	if (method === 'POST') scenarios.claim(runToken(request));
	if (method === 'POST' && path === '/scenario/pause')
		return json(response, 200, (scenarios.pause(), { ok: true }));
	if (method === 'POST' && path === '/scenario/resume')
		return json(response, 200, (scenarios.resume(), { ok: true }));
	throw new UserError(`no route ${method} ${path}`, 404);
}

/** Answers one request. Async, so that whatever a request throws ends in an answer, not in the process. */
async function route(
	request: Parameters<typeof readBody>[0],
	response: Parameters<typeof json>[0]
): Promise<void> {
	authorize(request, controlToken);
	const [first = ''] = requestTarget(request).parts;
	if (first === 'scenario' || first === 'scenarios') return scenarioRoute(request, response);
	// HUs, device states, faults, telegrams and the fake EWM's actions: not under someone else's scenario.
	if (request.method !== 'GET') scenarios.claim(runToken(request));
	if (first !== 'ewm') return emulator.handle(request, response);
	if (!ewm) throw new UserError('no fake EWM in this emulator (MFS_FAKE_EWM=1)', 404);
	return ewmRoute(ewm, request, response);
}

const control = createServer((request, response) => {
	route(request, response).catch((error: unknown) => fail(response, error));
});
await new Promise<void>((resolve) =>
	control.listen(port(env.MFS_CONTROL_PORT, 47100), controlHost, () => resolve())
);
const address = control.address();
const controlPort = typeof address === 'object' && address ? address.port : 0;

console.log(`PLC emulator, setup ${setup.name}${ewm ? ', with the fake EWM' : ''}`);
for (const [plc, plcPort] of Object.entries(plcs))
	console.log(`  PLC ${plc.padEnd(4)} on port ${plcPort}`);
console.log(
	`  control API on http://${controlHost}:${controlPort} (GET /health, /setup, /state, /log, /events, /scenarios, /scenario)`
);
console.log(`MFS_READY ${JSON.stringify({ control: controlPort, plcs, fakeEwm: Boolean(ewm) })}`);
emulator.onEvent((event) =>
	// Event texts carry values from telegrams: a line break in one must not start a line of its own.
	console.log(`${new Date(event.at).toISOString().slice(11, 23)}  ${printable(event.text)}`)
);

let closing = false;
const shutdown = () => {
	if (closing) return;
	closing = true;
	ewm?.close();
	control.close();
	void emulator.stop().then(() => process.exit(0));
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
// The program that started it can end without stopping it (killed, crashed, a test worker torn down); the
// system closes its end of the input then, and only that reaches this process.
if (process.env.MFS_STOP_WITH_PARENT === '1') {
	process.stdin.once('end', shutdown);
	process.stdin.once('close', shutdown);
	process.stdin.resume();
}
