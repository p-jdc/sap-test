/**
 * Bun applies patches/@sveltejs%2Fadapter-bun@<version>.patch only to that exact version, and on a
 * mismatch it merely warns and installs the adapter unpatched: `bun run start` would then ignore
 * TLS_CERT_FILE/HTTP_2 and quietly serve plain HTTP/1.1. This pins the three places that must agree.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:http2';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { z } from 'zod';

const pkg = z
	.object({
		devDependencies: z.record(z.string(), z.string()),
		patchedDependencies: z.record(z.string(), z.string())
	})
	.parse(JSON.parse(readFileSync('package.json', 'utf8')));

test('adapter-bun is pinned to the exact version its patch is keyed to', () => {
	const version = pkg.devDependencies['@sveltejs/adapter-bun'];
	expect(version).toMatch(/^\d+\.\d+\.\d+$/);
	const patch = pkg.patchedDependencies[`@sveltejs/adapter-bun@${String(version)}`];
	expect(patch).toBeDefined();
	expect(existsSync(String(patch))).toBe(true);
});

test('the installed adapter carries the patch', () => {
	const index = readFileSync('node_modules/@sveltejs/adapter-bun/src/index.js', 'utf8');
	expect(index).toContain("env('TLS_CERT_FILE')");
	expect(index).toContain("boolean_env('HTTP_2')");
});

/**
 * Without sign-in the app answers only this computer, by the sender's address (checkPeer in
 * hooks.server.ts), which the adapter takes from `requestIP`. `bun run start` serves TLS with
 * HTTP/2 when cert/ exists: if Bun gave no address there, every request would be refused.
 */
test.skipIf(spawnSync('openssl', ['version']).error !== undefined)(
	'Bun names the sender of a request over TLS with HTTP/2 and HTTP/1.1',
	async () => {
		const dir = mkdtempSync(join(tmpdir(), 'peer-'));
		const made = spawnSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-nodes',
				'-days',
				'1',
				'-keyout',
				'key.pem',
				'-out',
				'cert.pem',
				'-subj',
				'/CN=localhost'
			],
			{ cwd: dir }
		);
		expect(made.status).toBe(0);
		const server = Bun.serve({
			hostname: '127.0.0.1',
			port: 0,
			tls: { cert: Bun.file(join(dir, 'cert.pem')), key: Bun.file(join(dir, 'key.pem')) },
			// The option the adapter's patch sets for HTTP_2=true.
			http2: true,
			fetch: (request, self) => new Response(String(self.requestIP(request)?.address))
		});
		try {
			const origin = `https://127.0.0.1:${String(server.port)}`;
			const session = connect(origin, { rejectUnauthorized: false });
			const overHttp2 = await new Promise<string>((resolve, reject) => {
				session.on('error', reject);
				const stream = session.request({ ':path': '/' });
				let body = '';
				stream.setEncoding('utf8');
				stream.on('data', (chunk: string) => (body += chunk));
				stream.on('end', () => {
					resolve(body);
				});
				stream.on('error', reject);
				stream.end();
			});
			session.close();
			expect(overHttp2).toBe('127.0.0.1');

			const overHttp1 = await fetch(origin, { tls: { rejectUnauthorized: false } });
			expect(await overHttp1.text()).toBe('127.0.0.1');
		} finally {
			await server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	}
);
