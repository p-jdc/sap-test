// Backups of the app's database (app.sqlite) to object storage: on a schedule the app writes a
// consistent copy of the database and uploads it to an S3-compatible bucket (AWS S3, MinIO, Ceph,
// Google Cloud Storage through its S3 interface). Off unless TEST_APP_BACKUP_BUCKET is set.
//
// The app only ever writes new objects. It does not list or delete: how long backups are kept is
// the bucket's lifecycle rule, and the credentials need no more than permission to put objects.
// Runs on Bun only (its built-in S3 client).
import { Database } from 'bun:sqlite';
import { chmodSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { allowsCredentials } from '../origin.js';
import { DATA_DIR } from '../paths.js';
import { database } from './database.js';

export type BackupConfig = {
	bucket: string;
	/** The storage's address, always given to the client: left out, Bun would take one from S3_ENDPOINT or AWS_ENDPOINT. */
	endpoint: string;
	region: string;
	accessKeyId: string;
	secretAccessKey: string;
	/** Put before every object name, e.g. `sap-test-lab/dev/`. */
	prefix: string;
	everyHours: number;
};

const DEFAULT_PREFIX = 'sap-test-lab/';
const DEFAULT_EVERY_HOURS = 24;
const DEFAULT_REGION = 'us-east-1';
/** The longest one upload may take; then it is cancelled. Shorter than the shortest interval, so one backup is over before the next begins. */
export const BACKUP_LIMIT_MS = 30 * 60 * 1000;
/** How long a cancelled upload gets to end before the backup fails without it. */
export const BACKUP_GRACE_MS = 10 * 1000;
/**
 * How long the signed address of an upload is valid. The storage checks it when the request
 * reaches it: long enough for a clock a little off and for a proxy that takes the whole file
 * before passing it on, short for whoever reads the address in a log.
 */
const SIGNED_FOR_SECONDS = 5 * 60;
/** The most S3 takes in one request. */
const MAX_OBJECT_BYTES = 5 * 1024 ** 3;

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
	const region = env.TEST_APP_BACKUP_REGION?.trim() || DEFAULT_REGION;
	// Always an address of our own: Bun's client would otherwise fall back to S3_ENDPOINT or
	// AWS_ENDPOINT, which nothing here has checked.
	const endpoint = env.TEST_APP_BACKUP_ENDPOINT?.trim() || `https://s3.${region}.amazonaws.com`;
	// The database holds the run history and who may sign in: not over the network unencrypted.
	if (!allowsCredentials(endpoint))
		return {
			problem: `TEST_APP_BACKUP_ENDPOINT must be an https:// address (http:// only for this computer), not "${endpoint}".`
		};
	// Bun's client adds a session token from the environment to every request, also to one signed
	// with the backup's own key, and no option turns that off.
	const sessionToken = ['S3_SESSION_TOKEN', 'AWS_SESSION_TOKEN'].find((name) => env[name]);
	if (sessionToken)
		return {
			problem: `${sessionToken} is set: the backup would send it along with its own key (TEST_APP_BACKUP_ACCESS_KEY_ID). Unset it for the app.`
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
		region,
		accessKeyId,
		secretAccessKey,
		// A prefix is a folder: `backups` and `backups/` mean the same. Empty puts objects at the top.
		prefix: prefix === '' || prefix.endsWith('/') ? prefix : `${prefix}/`,
		everyHours
	};
}

/**
 * Sends one file to the bucket under `key`, and gives up when `signal` says so: the request is
 * cancelled, not left running. Stood in for in tests of the schedule.
 */
export type Upload = (
	config: BackupConfig,
	key: string,
	file: string,
	signal: AbortSignal
) => Promise<void>;

/** The part of Bun's S3 client (https://bun.com/docs/api/s3) the backup uses. */
type BunS3 = {
	S3Client: new (options: {
		bucket: string;
		endpoint: string;
		region: string;
		accessKeyId: string;
		secretAccessKey: string;
	}) => { presign(key: string, options: { method: 'PUT'; expiresIn: number }): string };
	file(path: string): { stream(): ReadableStream<Uint8Array> };
};

function bunS3(): BunS3 {
	// `Bun` is not in the app's type roots.
	const bun: unknown = 'Bun' in globalThis ? globalThis.Bun : undefined;
	if (typeof bun !== 'object' || bun === null || !('S3Client' in bun))
		throw new Error('Backups need the app to run on Bun (its S3 client).');
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Bun's API, typed above
	return bun as BunS3;
}

/** Why the storage refused, from its XML answer: the code and message only, not whatever else it sends (S3 names the key's id there). */
function refusal(body: string): string {
	const code = /<Code>([^<]{1,100})<\/Code>/.exec(body)?.[1];
	const message = /<Message>([^<]{1,200})<\/Message>/.exec(body)?.[1];
	return [code, message].filter(Boolean).join(': ');
}

/**
 * One PUT to an address Bun's S3 client signs, sent with fetch: unlike the client's own `write`,
 * it can be cancelled. The file is sent as a stream with its length. Given as a file, Bun's fetch
 * reads all of it into memory first over https.
 */
const s3Upload: Upload = async (config, key, file, signal) => {
	const bun = bunS3();
	const { bucket, endpoint, region, accessKeyId, secretAccessKey } = config;
	const { size } = statSync(file);
	if (size > MAX_OBJECT_BYTES)
		throw new Error(
			`The database copy has ${(size / 1024 ** 3).toFixed(1)} GB; a backup is one request, which S3 takes up to 5 GB.`
		);
	const client = new bun.S3Client({ bucket, endpoint, region, accessKeyId, secretAccessKey });
	// The signature is in the address, where a proxy or the storage may log it: valid only for the
	// start of the request, and errors name the address without it.
	const url = client.presign(key, { method: 'PUT', expiresIn: SIGNED_FOR_SECONDS });
	const plain = url.split('?')[0] ?? '';
	let response: Response;
	try {
		response = await fetch(url, {
			method: 'PUT',
			body: bun.file(file).stream(),
			headers: { 'content-type': 'application/vnd.sqlite3', 'content-length': String(size) },
			// Never on to another address: the storage is the one that was checked at the start.
			redirect: 'manual',
			signal
		});
	} catch (e) {
		if (signal.aborted) throw e;
		// Without the address's query, in whatever form the message gives it.
		const reason =
			e instanceof Error
				? e.message.replaceAll(url, plain).replaceAll(/\?\S*/g, '')
				: 'no connection';
		// oxlint-disable-next-line preserve-caught-error -- the cause's message holds the signed address, and a logged error prints its cause
		throw new Error(`The upload to ${plain} failed: ${reason}`);
	}
	if (!response.ok) {
		const said = refusal(await response.text().catch(() => ''));
		throw new Error(`The storage answered ${response.status} to the upload to ${plain}. ${said}`);
	}
};

/** `2026-12-03T22:10:39.123Z` as `20261203T221039Z`: sorts by time and is safe in an object name. */
const stamp = (at: Date) =>
	at
		.toISOString()
		.replace(/\.\d+Z$/, 'Z')
		.replaceAll(/[-:]/g, '');

/** What the backup writes into its folder: a copy, and SQLite's files beside it while the sessions are removed. */
const OWN_FILE = /^app-\d{8}T\d{6}Z\.sqlite(-journal|-wal|-shm)?$/;

/**
 * Removes the backup's own copies from its folder, also one left by a backup that was cut off (a
 * restart during the upload). Anything else in the folder is somebody else's and stays.
 */
function removeCopies(dir: string): void {
	for (const name of readdirSync(dir))
		if (OWN_FILE.test(name)) rmSync(join(dir, name), { force: true });
}

/** The folder the copy lies in for the upload, of this user only. Never through a link: files are deleted in it. */
function backupFolder(): string {
	const dir = join(DATA_DIR, 'backup');
	const there = lstatSync(dir, { throwIfNoEntry: false });
	if (there && !there.isDirectory())
		throw new Error(
			`${dir} must be a folder of its own, not a link or a file: the backup writes its copy there.`
		);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	chmodSync(dir, 0o700);
	return dir;
}

/**
 * Takes out of the copy what a backup must not carry: the sessions (their tokens are sign-in to
 * the app for whoever can read the bucket) and pending sign-in challenges. After a restore
 * everybody signs in again with their passkey.
 */
function removeSessions(file: string): void {
	const copy = new Database(file);
	try {
		// journal_mode DELETE: one file, no -wal beside it. secure_delete: the rows are overwritten,
		// not left readable in free pages.
		copy.exec(
			'PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON; DELETE FROM session; DELETE FROM verification;'
		);
	} finally {
		copy.close();
	}
}

/**
 * Runs the upload and cancels it after `ms`. It returns when the upload has ended, one way or the
 * other, so the copy is not deleted under a request that is still sending it. An upload that does
 * not end when cancelled is waited for BACKUP_GRACE_MS, no longer: a backup always ends.
 */
async function within(ms: number, upload: (signal: AbortSignal) => Promise<void>): Promise<void> {
	const limit = new AbortController();
	const late = new Error(`The upload did not finish within ${ms / 60_000} minutes.`);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let grace: ReturnType<typeof setTimeout> | undefined;
	const gaveUp = new Promise<never>((_done, failed) => {
		timer = setTimeout(() => {
			limit.abort(late);
			grace = setTimeout(() => {
				failed(late);
			}, BACKUP_GRACE_MS);
		}, ms);
	});
	try {
		await Promise.race([upload(limit.signal), gaveUp]);
	} finally {
		clearTimeout(timer);
		clearTimeout(grace);
	}
}

/**
 * Makes one backup and returns the name of its object. The copy is written with SQLite's
 * `VACUUM INTO`: a complete, consistent database file as of one moment, also while the app writes.
 * It lies in the data directory only for the upload. One backup at a time: each removes the copies
 * it finds.
 */
export async function backupNow(
	config: BackupConfig,
	upload: Upload = s3Upload,
	now = new Date()
): Promise<string> {
	const dir = backupFolder();
	const name = `app-${stamp(now)}.sqlite`;
	const file = join(dir, name);
	// Copies left by a backup that was cut off go first; VACUUM INTO also refuses a file that exists.
	removeCopies(dir);
	try {
		database().$client.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
		chmodSync(file, 0o600);
		removeSessions(file);
		const key = config.prefix + name;
		await within(BACKUP_LIMIT_MS, (signal) => upload(config, key, file, signal));
		return key;
	} finally {
		removeCopies(dir);
	}
}

/**
 * One backup now and one every `everyHours` from then on, for as long as the app runs. A failed
 * backup is logged and the next one is tried as scheduled; it does not stop the app.
 */
export function startBackups(config: BackupConfig, upload: Upload = s3Upload): void {
	// One backup is over before the next begins: its upload is cancelled after BACKUP_LIMIT_MS and
	// given up BACKUP_GRACE_MS later, well within the shortest interval (one hour).
	const run = async () => {
		try {
			const key = await backupNow(config, upload);
			console.info(`Database backup written to ${config.bucket}/${key}`);
		} catch (e) {
			console.error(`The database backup to bucket "${config.bucket}" failed:`, e);
		}
	};
	void run();
	// unref: the timer alone must not keep the process alive.
	setInterval(() => void run(), config.everyHours * 60 * 60 * 1000).unref();
}
