// Backups of the app's database (app.sqlite) to a folder: on a schedule the app writes a consistent
// copy of the database into TEST_APP_BACKUP_DIR, which is meant to lie on another disk than the
// data directory (a mounted volume, a network share). Off unless that folder is set.
//
// The app keeps the newest TEST_APP_BACKUP_KEEP backups there and deletes its older ones. It only
// ever touches files it named itself.
import { Database } from 'bun:sqlite';
import {
	chmodSync,
	createReadStream,
	createWriteStream,
	lstatSync,
	mkdirSync,
	readdirSync,
	realpathSync,
	rmSync,
	statSync
} from 'node:fs';
import { open, readdir, rename, rm, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR, PACKAGES_DIR, TESTS_ROOT } from '../paths.js';
import { real } from '../run-boundary.js';
import { useBackupFolder } from './backup-folder.js';
import { database } from './database.js';

export type BackupConfig = {
	/** The folder that gets the backups, as the system resolves it. It exists when the app starts. */
	dir: string;
	everyHours: number;
	/** How many backups stay in the folder; older ones are deleted after a new one is written. */
	keep: number;
};

const DEFAULT_EVERY_HOURS = 24;
const DEFAULT_KEEP = 7;
/** The longest writing one backup into the folder may take; then it is cancelled. Shorter than the shortest interval, so one backup is over before the next begins. */
export const BACKUP_LIMIT_MS = 30 * 60 * 1000;
/** How long a cancelled write gets to end before the backup fails without it. */
export const BACKUP_GRACE_MS = 10 * 1000;

/** Where the copy is made before it goes to the backup folder: on the data directory's own disk. */
const stagingFolder = () => join(DATA_DIR, 'backup');

/** Whether `folder` is `path` or a folder above it. */
const holds = (folder: string, path: string) =>
	path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

/**
 * The app's folders the backups must lie apart from. The data directory is the disk they protect,
 * and its files are served and cleaned up by the app. The test project and its packages are open
 * to tests nobody has read (run-boundary.ts), which hides the backup folder from them.
 */
const APP_FOLDERS = [
	{ path: DATA_DIR, name: 'the data directory' },
	{ path: TESTS_ROOT, name: 'the test project' },
	{ path: PACKAGES_DIR, name: 'the installed packages' }
];

/**
 * The backup settings from the environment: null when backups are off (no folder), or the problem
 * that keeps them from working. A backup that is set up but cannot run must not go unnoticed, so
 * the app does not start with a problem here.
 */
export function backupFromEnv(
	env: NodeJS.ProcessEnv = process.env
): BackupConfig | { problem: string } | null {
	// Backups to object storage are gone: an installation still set up for them makes none.
	if (env.TEST_APP_BACKUP_BUCKET?.trim())
		return {
			problem:
				'TEST_APP_BACKUP_BUCKET is set, but the app no longer backs up to object storage. Set TEST_APP_BACKUP_DIR to a folder for the backups and remove the TEST_APP_BACKUP_BUCKET settings.'
		};
	const dir = env.TEST_APP_BACKUP_DIR?.trim();
	if (!dir) return null;
	if (!isAbsolute(dir))
		return { problem: `TEST_APP_BACKUP_DIR must be an absolute path, not "${dir}".` };
	// Not created here: a folder made on the spot would hide a volume that is not mounted, and the
	// backups would lie on the disk they are meant to protect.
	if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory())
		return {
			problem: `TEST_APP_BACKUP_DIR is "${dir}", which is not a folder. Create it, or mount the volume it lies on.`
		};
	const target = realpathSync(dir);
	// The app's folders as they will resolve: the data directory may not exist yet at a first start.
	const mixed = APP_FOLDERS.find(({ path }) => {
		const folder = real(path);
		return holds(folder, target) || holds(target, folder);
	});
	if (mixed)
		return {
			problem: `TEST_APP_BACKUP_DIR is "${dir}", which lies in or around ${mixed.name} (${mixed.path}). Take a folder of its own on another disk.`
		};
	const hours = env.TEST_APP_BACKUP_EVERY_HOURS?.trim();
	const everyHours = hours ? Number(hours) : DEFAULT_EVERY_HOURS;
	// setInterval takes at most 2^31-1 ms (about 596 hours); beyond that it would fire at once.
	if (!Number.isFinite(everyHours) || everyHours < 1 || everyHours > 24 * 24)
		return {
			problem: `TEST_APP_BACKUP_EVERY_HOURS must be a number of hours from 1 to ${24 * 24}, not "${hours}".`
		};
	const kept = env.TEST_APP_BACKUP_KEEP?.trim();
	const keep = kept ? Number(kept) : DEFAULT_KEEP;
	if (!Number.isInteger(keep) || keep < 1)
		return {
			problem: `TEST_APP_BACKUP_KEEP must be a whole number of backups, 1 or more, not "${kept}".`
		};
	return { dir: target, everyHours, keep };
}

/**
 * Puts one copy into the backup folder as `name`, and gives up when `signal` says so. Stood in for
 * in tests of the schedule.
 */
export type Store = (
	config: BackupConfig,
	name: string,
	file: string,
	signal: AbortSignal
) => Promise<void>;

/**
 * Writes the copy beside its final name and renames it when all of it is on the disk: a backup in
 * the folder is always a whole one, also after a full disk or a restart in the middle. Nothing here
 * waits for the folder in a way that holds the app: a share that hangs holds only this backup.
 */
export const storeInFolder: Store = async (config, name, file, signal) => {
	const part = join(config.dir, `${name}.part`);
	try {
		// A new file of this user only. `wx` never writes through a link somebody put there.
		await rm(part, { force: true });
		await pipeline(createReadStream(file), createWriteStream(part, { flags: 'wx', mode: 0o600 }), {
			signal
		});
		const written = await open(part, 'r');
		try {
			await written.sync();
		} finally {
			await written.close();
		}
		signal.throwIfAborted();
		await rename(part, join(config.dir, name));
	} catch (e) {
		await rm(part, { force: true }).catch(() => null);
		// Cancelled: the reason it was given, not the stream's "The operation was aborted".
		if (signal.aborted) throw signal.reason;
		throw e;
	}
};

/** `2026-12-03T22:10:39.123Z` as `20261203T221039Z`: sorts by time and is safe in a file name. */
const stamp = (at: Date) =>
	at
		.toISOString()
		.replace(/\.\d+Z$/, 'Z')
		.replaceAll(/[-:]/g, '');

/** A backup, as it is named in the backup folder. */
const BACKUP = /^app-\d{8}T\d{6}Z\.sqlite$/;
/** What the app writes where it makes the copy: the copy, and SQLite's files beside it while the sessions are removed. */
const OWN_FILE = /^app-\d{8}T\d{6}Z\.sqlite(-journal|-wal|-shm)?$/;
/** A backup that was being written into the backup folder when the app stopped. */
const PART = /^app-\d{8}T\d{6}Z\.sqlite\.part$/;

/**
 * Removes the app's own copies from the folder they are made in, also one left by a backup that
 * was cut off (a restart in the middle). Anything else in the folder is somebody else's and stays.
 */
function removeCopies(dir: string): void {
	for (const name of readdirSync(dir))
		if (OWN_FILE.test(name)) rmSync(join(dir, name), { force: true });
}

/** How old a half-written backup is before it counts as left behind: no write lasts longer. */
const PART_LEFT_AFTER_MS = BACKUP_LIMIT_MS + BACKUP_GRACE_MS;

/**
 * Deletes the app's backups beyond the newest `keep`, and what a cut-off backup left half written.
 * The names sort by time, and the backup just written (`latest`) is the newest that counts. Other
 * files in the folder stay.
 */
async function removeOld(dir: string, keep: number, latest: string, now: number): Promise<void> {
	const names = await readdir(dir);
	// Only what is older than the backup just written counts. A name after it is from a clock that
	// was ahead: left alone until its time has come, or it would take the place of a real backup.
	const earlier = names.filter((name) => BACKUP.test(name) && name < latest).toSorted();
	const old = earlier.slice(0, Math.max(0, earlier.length - (keep - 1)));
	// Not without end, though: of those no more than `keep` stay, the nearest in time, and the
	// log names them for as long as they are there.
	const later = names.filter((name) => BACKUP.test(name) && name > latest).toSorted();
	old.push(...later.slice(keep));
	if (later.length > 0)
		console.warn(
			`The backup folder "${dir}" holds ${later.length} backup(s) with a later time than the one just written (${later[0]} and after), from a clock that was ahead. ${Math.min(later.length, keep)} stay until their time has come; delete them by hand if they must not be kept.`
		);
	const left: string[] = [];
	for (const name of names.filter((part) => PART.test(part))) {
		// oxlint-disable-next-line no-await-in-loop -- a handful of files, one after the other
		const written = await stat(join(dir, name)).catch(() => null);
		if (written && now - written.mtimeMs > PART_LEFT_AFTER_MS) left.push(name);
	}
	await Promise.all([...old, ...left].map((name) => rm(join(dir, name), { force: true })));
}

/** The folder the copy is made in, of this user only. Never through a link: files are deleted in it. */
function copyFolder(): string {
	const dir = stagingFolder();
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
 * the app for whoever can read the backup folder) and pending sign-in challenges. After a restore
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
 * Runs the write to the backup folder and cancels it after `ms`: a share that hangs must not hold
 * a backup forever. It returns when the write has ended, one way or the other, so the copy is not
 * deleted under a write that still reads it. A write that does not end when cancelled is waited for
 * BACKUP_GRACE_MS, no longer: a backup always ends.
 */
async function within(ms: number, store: (signal: AbortSignal) => Promise<void>): Promise<void> {
	const limit = new AbortController();
	const late = new Error(
		`Writing the backup to its folder did not finish within ${ms / 60_000} minutes.`
	);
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
		await Promise.race([store(limit.signal), gaveUp]);
	} finally {
		clearTimeout(timer);
		clearTimeout(grace);
	}
}

/**
 * Makes one backup and returns its file. The copy is written with SQLite's `VACUUM INTO`: a
 * complete, consistent database file as of one moment, also while the app writes. It is made in
 * the data directory, where SQLite has a local disk, and lies there only until it is in the backup
 * folder. One backup at a time: each removes the copies it finds.
 * `schedule.pending` tells the schedule how much work on the backup folder has still not ended.
 */
export async function backupNow(
	config: BackupConfig,
	store: Store = storeInFolder,
	now = new Date(),
	schedule?: { pending: number }
): Promise<string> {
	const folder = schedule ?? { pending: 0 };
	const dir = copyFolder();
	const name = `app-${stamp(now)}.sqlite`;
	const file = join(dir, name);
	// Copies left by a backup that was cut off go first; VACUUM INTO also refuses a file that exists.
	removeCopies(dir);
	try {
		database().$client.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
		chmodSync(file, 0o600);
		removeSessions(file);
		// Once the backup is in the folder it counts as made, whatever becomes of clearing older ones.
		const backup = { written: false };
		try {
			await within(BACKUP_LIMIT_MS, async (signal) => {
				// Busy until all of it has ended, which may be after the limit has given it up.
				folder.pending += 1;
				try {
					await store(config, name, file, signal);
					backup.written = true;
					// Given up in the meantime: newer backups may have been written since, and this
					// one is no longer the latest to clear by.
					if (signal.aborted) return;
					await removeOld(config.dir, config.keep, name, Date.now());
				} finally {
					folder.pending -= 1;
				}
			});
		} catch (e) {
			if (!backup.written) throw e;
			console.error(
				`The database backup ${name} is written, but older backups in "${config.dir}" could not be cleared:`,
				e
			);
		}
		return join(config.dir, name);
	} finally {
		removeCopies(dir);
	}
}

/**
 * Says so when others on this computer may write to the backup folder: they could put a database
 * of their own in a backup's place, to be restored later. Not refused: a share often reports
 * permissions that are not the ones it applies.
 */
async function warnIfOpen(dir: string): Promise<void> {
	const folder = await stat(dir).catch(() => null);
	if (!folder) return;
	// Writable by the group or by everybody.
	if ((folder.mode & 0o022) !== 0)
		console.warn(
			`The backup folder "${dir}" can be written by other users of this computer (mode ${(folder.mode & 0o777).toString(8)}). Restrict it to the app's user.`
		);
	// Somebody else's folder: its owner can do there what they like, whatever the mode says.
	const self = process.getuid?.();
	if (self !== undefined && folder.uid !== self && folder.uid !== 0)
		console.warn(
			`The backup folder "${dir}" belongs to another user of this computer (uid ${folder.uid}), who can replace the backups in it. Give it to the app's user.`
		);
}

/** How many backups in a row the schedule skips while earlier work on the folder has not ended. */
const MAX_SKIPPED = 3;
/** How many backups may wait at a time for a folder that does not answer. */
const MAX_PENDING = 2;

/**
 * One backup now and one every `everyHours` from then on, for as long as the app runs. A failed
 * backup is logged and the next one is tried as scheduled; it does not stop the app.
 */
export function startBackups(config: BackupConfig, store: Store = storeInFolder): void {
	// One backup is over before the next begins: its write is cancelled after BACKUP_LIMIT_MS and
	// given up BACKUP_GRACE_MS later, well within the shortest interval (one hour).
	useBackupFolder(config.dir);
	void warnIfOpen(config.dir);
	// A backup that was given up may still wait for a share that does not answer, in its write or
	// in clearing older backups. No new one is begun beside it at once: each would wait as well,
	// for as long as the share is away.
	const folder = { pending: 0 };
	// Work that is taken as lost: a backup succeeded beside it, so the share it waits for was
	// replaced, not brought back. It no longer holds up the schedule.
	let lost = 0;
	let skipped = 0;
	const run = async () => {
		lost = Math.min(lost, folder.pending);
		if (folder.pending > lost && skipped < MAX_SKIPPED) {
			skipped += 1;
			console.error(
				`The database backup to "${config.dir}" is skipped: the last write to the folder has still not ended. After ${MAX_SKIPPED} skipped in a row the next one is tried beside it.`
			);
			return;
		}
		// Every backup that hangs holds file work of the app for good: no more than a few.
		if (folder.pending >= MAX_PENDING) {
			console.error(
				`The database backup to "${config.dir}" is skipped: ${folder.pending} earlier writes to the folder have never ended. Backups go on when they end or the app is restarted.`
			);
			return;
		}
		skipped = 0;
		try {
			const file = await backupNow(config, store, new Date(), folder);
			// The folder answers: whatever has not ended by now waits for something that is gone.
			lost = folder.pending;
			console.info(`Database backup written to ${file}`);
		} catch (e) {
			console.error(`The database backup to "${config.dir}" failed:`, e);
		}
	};
	void run();
	// unref: the timer alone must not keep the process alive.
	setInterval(() => void run(), config.everyHours * 60 * 60 * 1000).unref();
}
