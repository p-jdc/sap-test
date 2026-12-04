// Backups of the app's database (app.sqlite) to object storage: on a schedule the app writes a
// consistent copy of the database and uploads it to an S3-compatible bucket (AWS S3, MinIO, Ceph,
// Google Cloud Storage through its S3 interface). Off unless TEST_APP_BACKUP_BUCKET is set.
//
// The app only ever writes new objects. It does not list or delete: how long backups are kept is
// the bucket's lifecycle rule, and the credentials need no more than permission to put objects.
// Runs on Bun only (its built-in S3 client).
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { allowsCredentials } from '../origin.js';
import { DATA_DIR } from '../paths.js';
import { database } from './database.js';

export type BackupConfig = {
	bucket: string;
	/** The storage's address. Unset: AWS S3 in `region`. */
	endpoint?: string;
	region?: string;
	accessKeyId: string;
	secretAccessKey: string;
	/** Put before every object name, e.g. `sap-test-lab/dev/`. */
	prefix: string;
	everyHours: number;
};

const DEFAULT_PREFIX = 'sap-test-lab/';
const DEFAULT_EVERY_HOURS = 24;

/**
 * The backup settings from the environment: null when backups are off (no bucket), or the problem
 * that keeps them from working. A backup that is set up but cannot run must not go unnoticed, so
 * the app does not start with a problem here.
 */
export function backupFromEnv(
	env: NodeJS.ProcessEnv = process.env
): BackupConfig | { problem: string } | null {
	const bucket = env.TEST_APP_BACKUP_BUCKET?.trim();
	if (!bucket) return null;
	const accessKeyId = env.TEST_APP_BACKUP_ACCESS_KEY_ID?.trim();
	const secretAccessKey = env.TEST_APP_BACKUP_SECRET_ACCESS_KEY?.trim();
	if (!accessKeyId || !secretAccessKey)
		return {
			problem:
				'TEST_APP_BACKUP_BUCKET is set, but the backup has no credentials: set TEST_APP_BACKUP_ACCESS_KEY_ID and TEST_APP_BACKUP_SECRET_ACCESS_KEY.'
		};
	const endpoint = env.TEST_APP_BACKUP_ENDPOINT?.trim() || undefined;
	// The database holds session tokens and the run history: not over the network unencrypted.
	if (endpoint && !allowsCredentials(endpoint))
		return {
			problem: `TEST_APP_BACKUP_ENDPOINT must be an https:// address (http:// only for this computer), not "${endpoint}".`
		};
	const hours = env.TEST_APP_BACKUP_EVERY_HOURS?.trim();
	const everyHours = hours ? Number(hours) : DEFAULT_EVERY_HOURS;
	// setInterval takes at most 2^31-1 ms (about 596 hours); beyond that it would fire at once.
	if (!Number.isFinite(everyHours) || everyHours < 1 || everyHours > 24 * 24)
		return {
			problem: `TEST_APP_BACKUP_EVERY_HOURS must be a number of hours from 1 to ${24 * 24}, not "${hours}".`
		};
	const prefix = env.TEST_APP_BACKUP_PREFIX?.trim() ?? DEFAULT_PREFIX;
	return {
		bucket,
		endpoint,
		region: env.TEST_APP_BACKUP_REGION?.trim() || undefined,
		accessKeyId,
		secretAccessKey,
		// A prefix is a folder: `backups` and `backups/` mean the same. Empty puts objects at the top.
		prefix: prefix === '' || prefix.endsWith('/') ? prefix : `${prefix}/`,
		everyHours
	};
}

/** Sends one file to the bucket under `key`. Stood in for in tests of the schedule. */
export type Upload = (config: BackupConfig, key: string, file: string) => Promise<void>;

/** The part of Bun's S3 client (https://bun.com/docs/api/s3) the backup uses. */
type BunS3 = {
	S3Client: new (options: {
		bucket: string;
		endpoint?: string;
		region?: string;
		accessKeyId: string;
		secretAccessKey: string;
	}) => { write(key: string, data: unknown, options?: { type?: string }): Promise<number> };
	file(path: string): unknown;
};

function bunS3(): BunS3 {
	// `Bun` is not in the app's type roots.
	const bun: unknown = 'Bun' in globalThis ? globalThis.Bun : undefined;
	if (typeof bun !== 'object' || bun === null || !('S3Client' in bun))
		throw new Error('Backups need the app to run on Bun (its S3 client).');
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun's API, typed above
	return bun as BunS3;
}

const s3Upload: Upload = async (config, key, file) => {
	const bun = bunS3();
	const { bucket, endpoint, region, accessKeyId, secretAccessKey } = config;
	const client = new bun.S3Client({ bucket, endpoint, region, accessKeyId, secretAccessKey });
	// The file is streamed from disk (in parts when it is large), not read into memory.
	await client.write(key, bun.file(file), { type: 'application/vnd.sqlite3' });
};

/** `2026-12-03T22:10:39.123Z` as `20261203T221039Z`: sorts by time and is safe in an object name. */
const stamp = (at: Date) =>
	at
		.toISOString()
		.replace(/\.\d+Z$/, 'Z')
		.replaceAll(/[-:]/g, '');

/**
 * Makes one backup and returns the name of its object. The copy is written with SQLite's
 * `VACUUM INTO`: a complete, consistent database file as of one moment, also while the app writes.
 * It lies in the data directory only for the upload.
 */
export async function backupNow(
	config: BackupConfig,
	upload: Upload = s3Upload,
	now = new Date()
): Promise<string> {
	const dir = join(DATA_DIR, 'backup');
	// Like the database itself: this user only.
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
	const name = `app-${stamp(now)}.sqlite`;
	const file = join(dir, name);
	// VACUUM INTO refuses a file that exists: a copy left by a backup that was cut off goes first.
	rmSync(file, { force: true });
	try {
		database().$client.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
		chmodSync(file, 0o600);
		const key = config.prefix + name;
		await upload(config, key, file);
		return key;
	} finally {
		rmSync(file, { force: true });
	}
}

let running = false;

/**
 * One backup now and one every `everyHours` from then on, for as long as the app runs. A failed
 * backup is logged and the next one is tried as scheduled; it does not stop the app.
 */
export function startBackups(config: BackupConfig, upload: Upload = s3Upload): void {
	const run = async () => {
		// A backup that takes longer than the interval is not overtaken by the next.
		if (running) return;
		running = true;
		try {
			const key = await backupNow(config, upload);
			console.info(`Database backup written to ${config.bucket}/${key}`);
		} catch (e) {
			console.error(`The database backup to bucket "${config.bucket}" failed:`, e);
		} finally {
			running = false;
		}
	};
	void run();
	// unref: the timer alone must not keep the process alive.
	setInterval(() => void run(), config.everyHours * 60 * 60 * 1000).unref();
}
