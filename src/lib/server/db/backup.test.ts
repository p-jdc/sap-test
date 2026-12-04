import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { must } from '../../../test/must.js';
import { backupFromEnv, type BackupConfig } from './backup.js';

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
			endpoint: undefined,
			region: undefined,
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

type Stored = { method: string; url: string; authorization: string; body: Buffer };

/** A stand-in for an S3 bucket on this computer: keeps what is put, or answers every request with `status`. */
async function bucketServer(status = 200) {
	const requests: Stored[] = [];
	const server: Server = createServer((request, response) => {
		const chunks: Buffer[] = [];
		request.on('data', (chunk: Buffer) => {
			chunks.push(chunk);
		});
		request.on('end', () => {
			requests.push({
				method: request.method ?? '',
				url: request.url ?? '',
				authorization: request.headers.authorization ?? '',
				body: Buffer.concat(chunks)
			});
			response.writeHead(status, { etag: '"stand-in"' });
			response.end();
		});
	});
	await new Promise<void>((listening) => {
		server.listen(0, '127.0.0.1', listening);
	});
	const address = server.address();
	const port = typeof address === 'object' && address ? address.port : 0;
	return { requests, server, endpoint: `http://127.0.0.1:${port}` };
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

/** For console spies: the schedule's log lines are checked, not printed. */
function quiet(): void {
	// nothing to print
}

describe('backup', () => {
	let server: Server | undefined;
	afterEach(() => {
		server?.close();
		server = undefined;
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

		const key = await backupNow(
			config(bucket.endpoint),
			undefined,
			new Date('2026-12-03T22:10:39.123Z')
		);

		expect(key).toBe('lab/app-20261203T221039Z.sqlite');
		const put = must(bucket.requests.find((request) => request.method === 'PUT'));
		expect(put.url).toContain('lab/app-20261203T221039Z.sqlite');
		expect(put.url).toContain('backups');
		expect(put.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=key-id\//);
		expect(put.authorization).not.toContain('secret');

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
		copy.close();

		// The copy lay in a folder of this user only, and is gone after the upload.
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
		expect(statSync(join(dataDir, 'backup')).mode & 0o777).toBe(0o700);
	});

	test('a refused upload fails the backup and still leaves no copy behind', async () => {
		const bucket = await bucketServer(403);
		server = bucket.server;
		const { dataDir, database, backupNow } = await fresh();
		database();

		await expect(backupNow(config(bucket.endpoint))).rejects.toMatchObject({ name: 'S3Error' });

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

	test('the schedule backs up at the start, logs a failure and goes on', async () => {
		const { dataDir, database, startBackups } = await fresh();
		database();
		const info = vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		let attempts = 0;

		startBackups(config('https://storage.example.com'), () => {
			attempts += 1;
			return Promise.reject(new Error('the bucket said no'));
		});
		await vi.waitFor(() => {
			expect(error).toHaveBeenCalledWith(
				expect.stringContaining('backup to bucket "backups" failed'),
				expect.objectContaining({ message: 'the bucket said no' })
			);
		});

		expect(attempts).toBe(1);
		expect(info).not.toHaveBeenCalled();
		expect(existsSync(join(dataDir, 'backup'))).toBe(true);
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});
});
