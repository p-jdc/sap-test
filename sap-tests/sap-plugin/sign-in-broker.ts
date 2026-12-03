// Keeps the systems' passwords out of the test workers. Playwright's main process takes them out
// of its environment before it starts a worker (global-setup.ts) and holds them here; a worker's
// environment, which every test, helper and child process of a test can read, has none. The
// sign-in setup (setup/sign-in.setup.ts), the one place that types a password, asks for it over a
// connection on this computer when it needs it.
//
// What this does not do: stop test code that is out to get a password. It runs as the same user
// on the same computer, so it can read the environment file or ask here as the sign-in does. It
// keeps a password from where it ends up by accident: a test that prints or sends its environment,
// a program a test starts, an error report.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SignInSystem } from './systems-schema';

/** Where a worker asks: `<port>:<token>`. Set by the main process, taken away from test workers. */
const BROKER = 'SAP_SIGNIN_BROKER';
/** The names of the password settings that are held here, so "is it set?" still has an answer. */
const HELD = 'SAP_SIGNIN_HELD';

type Env = NodeJS.ProcessEnv;
type WithPassword = { env: Pick<SignInSystem['env'], 'password'> };

const sameText = (a: string, b: string) => {
	const [x, y] = [Buffer.from(a), Buffer.from(b)];
	return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Takes the systems' passwords out of `env` and answers for them on this computer. Returns the
 * function that ends it and puts them back (the same process may run tests again: UI mode, the
 * test agents' server).
 */
export async function startBroker(
	systems: readonly WithPassword[],
	env: Env = process.env
): Promise<() => Promise<void>> {
	const held = new Map<string, string>();
	for (const { env: names } of systems) {
		const value = env[names.password];
		if (value) held.set(names.password, value);
		delete env[names.password];
	}
	const paths = new Map([...held].map(([name, value]) => [`/${encodeURIComponent(name)}`, value]));
	const token = randomBytes(24).toString('hex');
	const server = createServer((request, response) => {
		// The token first: who has none learns nothing, not even whether a path can be read. The path
		// is compared as it came, never decoded: a malformed one is then just another unknown name,
		// not an error in this process, which runs the tests.
		const allowed =
			request.method === 'GET' && sameText(request.headers.authorization ?? '', `Bearer ${token}`);
		const value = allowed ? paths.get(request.url ?? '') : undefined;
		if (value === undefined) {
			response.writeHead(404).end();
			return;
		}
		response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(value);
	});
	await new Promise<void>((done, failed) => {
		server.once('error', failed);
		server.listen(0, '127.0.0.1', done);
	});
	// Never the reason the run does not end.
	server.unref();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a TCP server's address is an AddressInfo
	const { port } = server.address() as AddressInfo;
	env[BROKER] = `${port}:${token}`;
	env[HELD] = [...held.keys()].join(',');
	return async () => {
		await new Promise<void>((done) => {
			server.close(() => done());
			server.closeAllConnections();
		});
		delete env[BROKER];
		delete env[HELD];
		for (const [name, value] of held) env[name] = value;
	};
}

/** True when the password setting `name` has a value, here or held by the main process. */
export function isHeld(name: string, env: Env = process.env): boolean {
	return (env[HELD] ?? '').split(',').includes(name);
}

/**
 * In a worker: the passwords the environment file may have brought back (the worker loads
 * playwright.config.ts, and with it the file, again) are taken out again. Only when the main
 * process holds them; without it (no global setup ran) everything stays as it was.
 */
export function withoutPasswords(systems: readonly WithPassword[], env: Env = process.env) {
	if (env.TEST_WORKER_INDEX === undefined || !env[BROKER]) return;
	for (const { env: names } of systems) delete env[names.password];
}

/** In a worker that runs tests, not sign-ins: it has no reason to ask for a password. */
export function forgetBroker(systems: readonly WithPassword[], env: Env = process.env) {
	if (!env[BROKER]) return;
	for (const { env: names } of systems) delete env[names.password];
	delete env[BROKER];
}

/**
 * A system's password for the sign-in: from the main process when it holds the passwords,
 * otherwise from the environment. Undefined when it is not set.
 */
export async function signInPassword(
	system: WithPassword,
	env: Env = process.env
): Promise<string | undefined> {
	const name = system.env.password;
	const broker = env[BROKER];
	if (!broker) return env[name] || undefined;
	if (!isHeld(name, env)) return undefined;
	const [port, token] = broker.split(':');
	const response = await fetch(`http://127.0.0.1:${port}/${encodeURIComponent(name)}`, {
		headers: { authorization: `Bearer ${token}` }
	});
	// oxlint-disable-next-line secure-coding/no-sensitive-data-exposure -- the name of the setting, not its value
	if (!response.ok) throw new Error(`The sign-in could not get ${name} from the test run.`);
	return response.text();
}
