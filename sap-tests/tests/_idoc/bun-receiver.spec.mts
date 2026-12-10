// KI-generiert, geprüft von: <Name>
// The receiver as the app starts it: idoc/server.mts as a process of its own, run by Bun. The other tests of the
// receiver run it inside Playwright, which is Node, and the two differ in their TLS and HTTP servers. So what
// keeps strangers out (the client certificate) and what the app reads from the process (its log) are checked
// here against the real thing. This test plays SAP from Node. Skipped without Bun or openssl.
import {
	spawn,
	spawnSync,
	type ChildProcess,
	type ChildProcessWithoutNullStreams
} from 'node:child_process';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { test, expect } from '../../sap-plugin';
import { hasOpenssl, makeTestCerts, type TestCerts } from '../../idoc/certs.mts';

const TESTS_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BUN = process.env.BUN_BINARY || 'bun';
const READY = 'IDOC_READY ';
const orders =
	'<ORDERS05><IDOC BEGIN="1"><EDI_DC40 SEGMENT="1"><IDOCTYP>ORDERS05</IDOCTYP><MESTYP>ORDRSP</MESTYP></EDI_DC40></IDOC></ORDERS05>';

test.skip(
	Boolean(spawnSync(BUN, ['--version']).error),
	'needs Bun, which the app runs the receiver with'
);

interface Started {
	idocUrl: string;
	controlUrl: string;
	/** Every line the process printed so far. */
	lines: string[];
	proc: ChildProcessWithoutNullStreams;
}

let processes: ChildProcess[] = [];
test.afterEach(() => {
	for (const proc of processes) proc.kill('SIGKILL');
	processes = [];
});

/** Starts idoc/server.mts under Bun with these settings and no others, and waits for its ready line. */
function start(settings: Record<string, string>): Promise<Started> {
	// Nothing of a developer's own receiver settings (playwright.config.ts loads .env into this process).
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !name.startsWith('IDOC_'))
	);
	const proc = spawn(BUN, ['--no-env-file', 'idoc/server.mts'], {
		cwd: TESTS_ROOT,
		env: {
			...env,
			IDOC_HOST: '127.0.0.1',
			IDOC_PORT: '0',
			IDOC_CONTROL_HOST: '127.0.0.1',
			IDOC_CONTROL_PORT: '0',
			...settings
		},
		// An input as the app gives it, kept open: only IDOC_STOP_WITH_PARENT=1 makes the receiver read it.
		stdio: ['pipe', 'pipe', 'pipe']
	});
	processes.push(proc);
	const lines: string[] = [];
	return new Promise((resolve, reject) => {
		let rest = '';
		const onData = (chunk: string) => {
			const parts = (rest + chunk).split('\n');
			rest = parts.pop() ?? '';
			for (const line of parts) {
				lines.push(line);
				if (!line.startsWith(READY)) continue;
				const ready = z
					.object({ idocUrl: z.string(), controlUrl: z.string() })
					.safeParse(JSON.parse(line.slice(READY.length)));
				if (ready.success) resolve({ ...ready.data, lines, proc });
			}
		};
		proc.stdout.setEncoding('utf8').on('data', onData);
		proc.stderr.setEncoding('utf8').on('data', onData);
		proc.once('error', reject);
		proc.once('exit', (code) => {
			reject(new Error(`the receiver stopped (exit code ${code}):\n${lines.join('\n')}`));
		});
	});
}

/** Posts an IDoc over HTTPS as SAP would. The status, or `refused` when the connection was not let in. */
function post(
	url: string,
	tls: { ca: string; cert?: string; key?: string }
): Promise<number | 'refused'> {
	return new Promise((resolve) => {
		const request = httpsRequest(
			`${url}/idoc/PWMOCK`,
			{ method: 'POST', headers: { 'content-type': 'text/xml' }, ...tls },
			(response) => {
				response.resume();
				resolve(response.statusCode ?? 0);
			}
		);
		request.on('error', () => resolve('refused'));
		request.end(orders);
	});
}

async function received(started: Started): Promise<number> {
	const response = await fetch(`${started.controlUrl}/idocs`);
	return z.object({ idocs: z.array(z.unknown()) }).parse(await response.json()).idocs.length;
}

const files = (dir: string) => ({
	IDOC_TLS_CERT: join(dir, 'server.pem'),
	IDOC_TLS_KEY: join(dir, 'server.key'),
	IDOC_TLS_CA: join(dir, 'ca.pem')
});
const client = (certs: TestCerts, server: TestCerts = certs) => ({
	ca: server.ca,
	cert: certs.clientCert,
	key: certs.clientKey
});

test.describe('mutual TLS under Bun', () => {
	test.skip(!hasOpenssl(), 'needs openssl to make test certificates');

	test('with a CA set, only a client certificate it signed gets in', async () => {
		const dir = test.info().outputPath('certs');
		const certs = makeTestCerts(dir);
		// Signed by another CA: a certificate anyone could make.
		const stranger = makeTestCerts(test.info().outputPath('stranger'));
		const started = await start(files(dir));
		expect(started.idocUrl).toMatch(/^https:/);

		expect(await post(started.idocUrl, { ca: certs.ca })).not.toBe(200);
		expect(await post(started.idocUrl, client(stranger, certs))).not.toBe(200);
		expect(await received(started)).toBe(0);
		expect(await post(started.idocUrl, client(certs))).toBe(200);
		expect(await received(started)).toBe(1);
	});

	// Bun's HTTPS server (1.4) checks the client certificate against the CA in the handshake, as the test above
	// shows, but does not hand the certificate to the request: its fingerprint cannot be compared. The receiver
	// used to turn every sender away then, SAP's own certificate included. Now it says so when started. Under
	// Node the fingerprint is checked (receiver.spec.mts). When this test fails because the receiver starts, Bun
	// has learned it: take the refusal out of receiver.mts and check here that only the pinned certificate gets in.
	test('a pinned fingerprint is refused at the start: Bun cannot read the client certificate', async () => {
		const dir = test.info().outputPath('certs');
		const certs = makeTestCerts(dir);
		await expect(
			start({ ...files(dir), IDOC_TLS_CLIENT_FINGERPRINT: certs.clientFingerprint })
		).rejects.toThrow(
			/Bun does not hand the client certificate to the receiver\. Run the receiver with Node/
		);
	});
});

test('a line break in an IDoc field starts no line of its own in the log the app reads', async () => {
	const started = await start({});
	const response = await fetch(`${started.idocUrl}/idoc/PWMOCK`, {
		method: 'POST',
		headers: { 'content-type': 'text/xml' },
		body: orders.replace('ORDRSP', 'X&#10;IDOC_READY {')
	});
	expect(response.status).toBe(200);
	await expect
		.poll(() => started.lines.find((line) => line.includes('#1 ')))
		.toMatch(/#1 ORDERS05 X\?IDOC_READY \{ for PWMOCK$/);
	expect(started.lines.filter((line) => line.startsWith(READY))).toHaveLength(1);
});

test('with IDOC_STOP_WITH_PARENT=1 it stops when its input closes, as when the app that started it is gone', async () => {
	const { proc } = await start({ IDOC_STOP_WITH_PARENT: '1' });
	const exited = new Promise<number | null>((done) => proc.once('exit', done));
	proc.stdin.end();
	expect(await exited).toBe(0);
});
