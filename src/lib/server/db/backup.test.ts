import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { must } from '../../../test/must.js';
import { backupFromEnv, type BackupConfig, type Upload } from './backup.js';

const keys = {
	TEST_APP_BACKUP_ACCESS_KEY_ID: 'key-id',
	TEST_APP_BACKUP_SECRET_ACCESS_KEY: 'secret'
};

/** What keeps a backup with this bucket and these settings from working, or '' when nothing does. */
function problem(env: NodeJS.ProcessEnv): string {
	const settings = backupFromEnv({ TEST_APP_BACKUP_BUCKET: 'backups', ...env });
	return settings && 'problem' in settings ? settings.problem : '';
}

describe('backup settings', () => {
	test('off without a bucket, whatever else is set', () => {
		expect(backupFromEnv({})).toBeNull();
		expect(backupFromEnv({ ...keys, TEST_APP_BACKUP_BUCKET: ' ' })).toBeNull();
	});

	test('a bucket with credentials: daily, under the default prefix, on AWS unless told otherwise', () => {
		expect(backupFromEnv({ ...keys, TEST_APP_BACKUP_BUCKET: 'backups' })).toEqual({
			bucket: 'backups',
			endpoint: 'https://s3.us-east-1.amazonaws.com',
			region: 'us-east-1',
			accessKeyId: 'key-id',
			secretAccessKey: 'secret',
			prefix: 'sap-test-lab/',
			everyHours: 24
		});
		expect(
			backupFromEnv({
				...keys,
				TEST_APP_BACKUP_BUCKET: 'backups',
				TEST_APP_BACKUP_ENDPOINT: 'https://minio.example.com',
				TEST_APP_BACKUP_REGION: 'eu-central-1',
				TEST_APP_BACKUP_PREFIX: 'lab/dev',
				TEST_APP_BACKUP_EVERY_HOURS: '6'
			})
		).toMatchObject({
			endpoint: 'https://minio.example.com',
			region: 'eu-central-1',
			prefix: 'lab/dev/',
			everyHours: 6
		});
		expect(
			backupFromEnv({ ...keys, TEST_APP_BACKUP_BUCKET: 'b', TEST_APP_BACKUP_PREFIX: '' })
		).toMatchObject({ prefix: '' });
	});

	test("the address and region are the backup's own, never the ones Bun would take from the environment", () => {
		expect(
			backupFromEnv({
				...keys,
				TEST_APP_BACKUP_BUCKET: 'backups',
				TEST_APP_BACKUP_REGION: 'eu-central-1',
				S3_ENDPOINT: 'http://other-host:9000',
				AWS_ENDPOINT: 'http://other-host:9000',
				AWS_REGION: 'xx-other-1'
			})
		).toMatchObject({
			endpoint: 'https://s3.eu-central-1.amazonaws.com',
			region: 'eu-central-1'
		});
		// A session token in the environment would go out with the backup's own key.
		expect(problem({ ...keys, S3_SESSION_TOKEN: 'token' })).toContain('S3_SESSION_TOKEN is set');
		expect(problem({ ...keys, AWS_SESSION_TOKEN: 'token' })).toContain('AWS_SESSION_TOKEN is set');
	});

	test('a backup that is set up but cannot work is a problem, not a silent off', () => {
		expect(problem({})).toContain('has no credentials');
		expect(problem({ TEST_APP_BACKUP_ACCESS_KEY_ID: 'key-id' })).toContain(
			'TEST_APP_BACKUP_SECRET_ACCESS_KEY'
		);
		// The database holds session tokens: not over the network unencrypted.
		expect(problem({ ...keys, TEST_APP_BACKUP_ENDPOINT: 'http://minio.example.com' })).toContain(
			'must be an https:// address'
		);
		expect(problem({ ...keys, TEST_APP_BACKUP_ENDPOINT: 'http://127.0.0.1:9000' })).toBe('');
		expect(
			['0', '-1', 'daily', '577'].map((hours) =>
				problem({ ...keys, TEST_APP_BACKUP_EVERY_HOURS: hours }).slice(0, 27)
			)
		).toEqual(Array.from({ length: 4 }, () => 'TEST_APP_BACKUP_EVERY_HOURS'));
	});
});

type Stored = { method: string; url: string; authorization: string; length: string; body: Buffer };

/**
 * A stand-in for an S3 bucket on this computer: keeps what is put and answers every request with
 * a status, or never answers. `arrived` and `received` tell when the first request came in and
 * when its body was complete; `open()` tells whether its connection is still there. That follows the
 * socket: the request's own 'close' event also comes once its body has been read.
 */
async function bucketServer(answer: number | 'never' = 200) {
	const requests: Stored[] = [];
	const first = { arrived: quiet, received: quiet, open: false };
	const arrived = new Promise<void>((done) => {
		first.arrived = done;
	});
	const received = new Promise<void>((done) => {
		first.received = done;
	});
	const server: Server = createServer((request, response) => {
		if (requests.length === 0 && !first.open) {
			first.open = true;
			request.socket.on('close', () => {
				first.open = false;
			});
		}
		first.arrived();
		const chunks: Buffer[] = [];
		request.on('data', (chunk: Buffer) => {
			chunks.push(chunk);
		});
		request.on('end', () => {
			requests.push({
				method: request.method ?? '',
				url: request.url ?? '',
				authorization: request.headers.authorization ?? '',
				length: request.headers['content-length'] ?? '',
				body: Buffer.concat(chunks)
			});
			first.received();
			if (answer === 'never') return;
			response.writeHead(answer, { etag: '"stand-in"' });
			response.end(
				answer === 200
					? ''
					: '<Error><Code>AccessDenied</Code><Message>Access Denied</Message><AWSAccessKeyId>key-id</AWSAccessKeyId></Error>'
			);
		});
	});
	await new Promise<void>((listening) => {
		server.listen(0, '127.0.0.1', listening);
	});
	const address = server.address();
	const port = typeof address === 'object' && address ? address.port : 0;
	const open = () => first.open;
	return { requests, server, arrived, received, open, endpoint: `http://127.0.0.1:${port}` };
}

// paths.ts reads TEST_APP_DATA_DIR when it is first imported: a fresh data directory, with its
// own database, and fresh copies of the modules for each test.
async function fresh() {
	const dataDir = mkdtempSync(join(tmpdir(), 'backup-'));
	vi.stubEnv('TEST_APP_DATA_DIR', dataDir);
	vi.resetModules();
	const { database } = await import('./database.js');
	const backup = await import('./backup.js');
	return { dataDir, database, ...backup };
}

const config = (endpoint: string): BackupConfig => ({
	bucket: 'backups',
	endpoint,
	region: 'eu-central-1',
	accessKeyId: 'key-id',
	secretAccessKey: 'secret',
	prefix: 'lab/',
	everyHours: 24
});

/** An upload on a connection that stalls: it ends only when it is cancelled, with the reason given. */
function untilCancelled(signal: AbortSignal): Promise<void> {
	return new Promise<void>((_done, failed) => {
		signal.addEventListener('abort', () => {
			const reason: unknown = signal.reason;
			failed(reason instanceof Error ? reason : new Error('cancelled'));
		});
	});
}

/** For console spies: the schedule's log lines are checked, not printed. */
function quiet(): void {
	// nothing to print
}

describe('backup', () => {
	let server: Server | undefined;
	afterEach(() => {
		server?.close();
		server = undefined;
		vi.useRealTimers();
	});

	test('uploads a complete copy of the database, signed, and leaves no copy behind', async () => {
		const bucket = await bucketServer();
		server = bucket.server;
		const { dataDir, database, backupNow } = await fresh();
		// Something written after the app opened the database: still in the write-ahead log, not in
		// app.sqlite itself. A copy of the file alone would miss it.
		database().$client.exec(
			"CREATE TABLE backup_probe (note TEXT); INSERT INTO backup_probe VALUES ('written before the backup')"
		);
		// Somebody is signed in.
		database().$client.exec(
			`INSERT INTO user (id, name, email, created_at, updated_at) VALUES ('u1', 'Ada', 'ada@example.com', 0, 0);
			 INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id)
			 VALUES ('s1', 9999999999999, 'session-token-in-the-clear', 0, 0, 'u1')`
		);
		// A copy left by a backup that was cut off, under another name than the new one.
		mkdirSync(join(dataDir, 'backup'));
		writeFileSync(join(dataDir, 'backup', 'app-20200101T000000Z.sqlite'), 'left behind');
		// And something the backup did not write: somebody's own copy.
		writeFileSync(join(dataDir, 'backup', 'before-upgrade.sqlite'), 'mine');

		const key = await backupNow(
			config(bucket.endpoint),
			undefined,
			new Date('2026-12-03T22:10:39.123Z')
		);

		expect(key).toBe('lab/app-20261203T221039Z.sqlite');
		const put = must(bucket.requests.find((request) => request.method === 'PUT'));
		expect(put.url).toContain('lab/app-20261203T221039Z.sqlite');
		expect(put.url).toContain('backups');
		// Signed in the address, with the key's id and never the secret itself.
		expect(put.url).toContain('X-Amz-Credential=key-id%2F');
		expect(put.url).toMatch(/X-Amz-Signature=[0-9a-f]{64}/);
		expect(put.url + put.authorization).not.toContain('secret');
		// The address is good for the start of the request only, and the file goes with its length
		// (not in chunks, which S3 refuses).
		expect(put.url).toContain('X-Amz-Expires=300&');
		expect(put.length).toBe(String(put.body.length));

		// What arrived is a database of its own, with the app's tables and the row from the log.
		const restored = join(dataDir, 'restored.sqlite');
		writeFileSync(restored, put.body);
		const copy = new Database(restored);
		expect(copy.query('SELECT note FROM backup_probe').all()).toEqual([
			{ note: 'written before the backup' }
		]);
		// More than the probe: the app's own tables came along.
		expect(
			copy
				.query<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'")
				.get()?.n
		).toBeGreaterThan(1);
		expect(copy.query('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
		// The person came along, the session did not: reading the bucket is not signing in.
		expect(copy.query('SELECT name FROM user').all()).toEqual([{ name: 'Ada' }]);
		expect(copy.query('SELECT id FROM session').all()).toEqual([]);
		copy.close();
		expect(put.body.includes('session-token-in-the-clear')).toBe(false);
		// The app's own database still has it.
		expect(database().$client.query('SELECT id FROM session').all()).toEqual([{ id: 's1' }]);

		// The copy lay in a folder of this user only, and is gone after the upload, like the old one.
		expect(readdirSync(join(dataDir, 'backup'))).toEqual(['before-upgrade.sqlite']);
		expect(statSync(join(dataDir, 'backup')).mode & 0o777).toBe(0o700);
	});

	test('a refused upload fails the backup and still leaves no copy behind', async () => {
		const bucket = await bucketServer(403);
		server = bucket.server;
		const { dataDir, database, backupNow } = await fresh();
		database();

		const failed = await backupNow(config(bucket.endpoint)).catch(String);

		expect(failed).toContain('The storage answered 403');
		expect(failed).toContain('AccessDenied: Access Denied');
		// Nothing else of the storage's answer: S3 names the key's id there.
		expect(failed).not.toContain('key-id');
		// The address is named without its signature.
		expect(failed).toContain(`${bucket.endpoint}/backups/lab/app-`);
		expect(failed).not.toContain('X-Amz-Signature');

		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});

	test('a storage that cannot be reached fails the backup, named without the signature', async () => {
		const { dataDir, database, backupNow } = await fresh();
		database();

		// Nothing listens on port 1.
		const failed = await backupNow(config('http://127.0.0.1:1')).catch(String);

		expect(failed).toContain('The upload to http://127.0.0.1:1/backups/lab/app-');
		expect(failed).not.toContain('X-Amz-');
		expect(failed).not.toContain('key-id');
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});

	test('the copy handed to the upload is readable by this user only, under the prefix', async () => {
		const { database, backupNow } = await fresh();
		database();
		const seen: { key: string; mode: number }[] = [];

		await backupNow(
			{ ...config('https://storage.example.com'), prefix: '' },
			(_config, key, file) => {
				seen.push({ key, mode: statSync(file).mode & 0o777 });
				return Promise.resolve();
			},
			new Date('2026-01-02T03:04:05Z')
		);

		expect(seen).toEqual([{ key: 'app-20260102T030405Z.sqlite', mode: 0o600 }]);
	});

	test('the schedule backs up at the start, logs a failure and tries again after the interval', async () => {
		const { dataDir, database, startBackups } = await fresh();
		database();
		const info = vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers();
		const upload = vi
			.fn<Upload>()
			.mockRejectedValueOnce(new Error('the bucket said no'))
			.mockImplementation(() => Promise.resolve());

		startBackups({ ...config('https://storage.example.com'), everyHours: 6 }, upload);
		await vi.advanceTimersByTimeAsync(0);

		expect(upload).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining('backup to bucket "backups" failed'),
			expect.objectContaining({ message: 'the bucket said no' })
		);
		expect(info).not.toHaveBeenCalled();
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);

		// Not before the interval is over, and then again.
		await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 - 1);
		expect(upload).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(upload).toHaveBeenCalledTimes(2);
		expect(info).toHaveBeenCalledWith(
			expect.stringMatching(/^Database backup written to backups\/lab\/app-\d{8}T\d{6}Z\.sqlite$/)
		);
		expect(error).toHaveBeenCalledTimes(1);
	});

	test('a stalled upload is cancelled at the limit: its connection ends and the copy is removed', async () => {
		const bucket = await bucketServer('never');
		server = bucket.server;
		const { dataDir, database, backupNow, BACKUP_LIMIT_MS } = await fresh();
		database();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

		const failed = backupNow(config(bucket.endpoint)).catch(String);
		await bucket.arrived;
		expect(readdirSync(join(dataDir, 'backup'))).toHaveLength(1);
		// The whole file has arrived; just before the limit the connection is still there.
		await bucket.received;
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS - 1);
		expect(bucket.open()).toBe(true);
		await vi.advanceTimersByTimeAsync(1);

		expect(await failed).toContain('The upload did not finish within 30 minutes.');
		// Cancelled, not left running.
		await vi.waitFor(() => {
			expect(bucket.open()).toBe(false);
		});
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});

	test('an upload that does not end when cancelled is waited for briefly, then the backup fails', async () => {
		const { dataDir, database, backupNow, BACKUP_LIMIT_MS, BACKUP_GRACE_MS } = await fresh();
		database();
		vi.useFakeTimers();

		const failed = backupNow(
			config('https://storage.example.com'),
			() => new Promise<void>(quiet)
		).catch(String);
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS + BACKUP_GRACE_MS - 1);
		expect(readdirSync(join(dataDir, 'backup'))).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);

		expect(await failed).toContain('The upload did not finish within 30 minutes.');
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});

	test('the folder for the copy is never a link: nothing is deleted through one', async () => {
		const { dataDir, database, backupNow } = await fresh();
		database();
		const elsewhere = mkdtempSync(join(tmpdir(), 'backup-elsewhere-'));
		writeFileSync(join(elsewhere, 'app-20200101T000000Z.sqlite'), "not the app's");
		symlinkSync(elsewhere, join(dataDir, 'backup'));
		const upload = vi.fn<Upload>();

		const failed = await backupNow(config('https://storage.example.com'), upload).catch(String);

		expect(failed).toContain('must be a folder of its own');
		expect(upload).not.toHaveBeenCalled();
		expect(readdirSync(elsewhere)).toEqual(['app-20200101T000000Z.sqlite']);
	});

	test('an upload that never finishes is given up, and the next backup still runs', async () => {
		const { dataDir, database, startBackups, BACKUP_LIMIT_MS } = await fresh();
		database();
		vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers();
		let attempts = 0;

		startBackups(
			{ ...config('https://storage.example.com'), everyHours: 1 },
			(_config, _key, _file, signal) => {
				attempts += 1;
				return untilCancelled(signal);
			}
		);
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS - 1);
		expect(error).not.toHaveBeenCalled();
		expect(readdirSync(join(dataDir, 'backup'))).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(1);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining('backup to bucket "backups" failed'),
			expect.objectContaining({ message: 'The upload did not finish within 30 minutes.' })
		);
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);

		await vi.advanceTimersByTimeAsync(60 * 60 * 1000 - BACKUP_LIMIT_MS);
		expect(attempts).toBe(2);
	});
});
