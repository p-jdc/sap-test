import { Database } from 'bun:sqlite';
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	statSync,
	symlinkSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { backupFromEnv, type BackupConfig, type Store } from './backup.js';

/** A folder of its own for the backups, as a mounted volume would be, by its resolved path. */
const backupDir = () => realpathSync(mkdtempSync(join(tmpdir(), 'backup-target-')));

/** The problem in what the settings came to, or '' when there is none. */
function problemOf(settings: ReturnType<typeof backupFromEnv>): string {
	return settings && 'problem' in settings ? settings.problem : '';
}

/** What keeps a backup with these settings from working, or '' when nothing does. */
const problem = (env: NodeJS.ProcessEnv) =>
	problemOf(backupFromEnv({ TEST_APP_BACKUP_DIR: backupDir(), ...env }));

describe('backup settings', () => {
	test('off without a folder, whatever else is set', () => {
		expect(backupFromEnv({})).toBeNull();
		expect(backupFromEnv({ TEST_APP_BACKUP_DIR: ' ', TEST_APP_BACKUP_KEEP: '3' })).toBeNull();
	});

	test('a folder: daily, the newest seven kept, unless told otherwise', () => {
		const dir = backupDir();
		expect(backupFromEnv({ TEST_APP_BACKUP_DIR: dir })).toEqual({ dir, everyHours: 24, keep: 7 });
		expect(
			backupFromEnv({
				TEST_APP_BACKUP_DIR: dir,
				TEST_APP_BACKUP_EVERY_HOURS: '6',
				TEST_APP_BACKUP_KEEP: '28'
			})
		).toEqual({ dir, everyHours: 6, keep: 28 });
	});

	test('the folder is taken as the system resolves it', () => {
		const dir = backupDir();
		symlinkSync(dir, join(dir, 'link'));

		expect(backupFromEnv({ TEST_APP_BACKUP_DIR: join(dir, 'link') })).toMatchObject({ dir });
	});

	test('a backup that is set up but cannot work is a problem, not a silent off', () => {
		expect(problem({ TEST_APP_BACKUP_DIR: 'backups' })).toContain('must be an absolute path');
		// A volume that is not mounted: the folder is not made on the spot.
		const missing = join(backupDir(), 'not-mounted');
		expect(problem({ TEST_APP_BACKUP_DIR: missing })).toContain('which is not a folder');
		expect(statSync(missing, { throwIfNoEntry: false })).toBeUndefined();
		const file = join(backupDir(), 'a-file');
		writeFileSync(file, '');
		expect(problem({ TEST_APP_BACKUP_DIR: file })).toContain('which is not a folder');
		// Still set up for object storage, which is gone: no silent end of the backups.
		expect(problem({ TEST_APP_BACKUP_BUCKET: 'backups' })).toContain(
			'no longer backs up to object storage'
		);
		expect(backupFromEnv({ TEST_APP_BACKUP_BUCKET: 'backups' })).toHaveProperty('problem');
		expect(
			['0', '-1', 'daily', '577'].map((hours) =>
				problem({ TEST_APP_BACKUP_EVERY_HOURS: hours }).slice(0, 27)
			)
		).toEqual(Array.from({ length: 4 }, () => 'TEST_APP_BACKUP_EVERY_HOURS'));
		expect(
			['0', '-1', '2.5', 'all'].map((keep) => problem({ TEST_APP_BACKUP_KEEP: keep }).slice(0, 20))
		).toEqual(Array.from({ length: 4 }, () => 'TEST_APP_BACKUP_KEEP'));
	});
});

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

const config = (dir = backupDir()): BackupConfig => ({ dir, everyHours: 24, keep: 7 });

/** A write to a share that hangs: it ends only when it is cancelled, with the reason given. */
function untilCancelled(signal: AbortSignal): Promise<void> {
	return new Promise<void>((_done, failed) => {
		signal.addEventListener('abort', () => {
			const reason: unknown = signal.reason;
			failed(reason instanceof Error ? reason : new Error('cancelled'));
		});
	});
}

/**
 * Waits in real time until `count()` has reached `wanted`, for file work the schedule does. Under
 * a faked clock `vi.waitFor` moves that clock with every look, by minutes before the file work is
 * done: a backup then seems to have taken longer than its limit.
 */
async function reached(count: () => number, wanted: number): Promise<void> {
	// Up to five seconds by the real clock; a number of turns would pass too soon on a busy machine.
	const until = performance.now() + 5000;
	while (count() < wanted && performance.now() < until)
		// oxlint-disable-next-line no-await-in-loop -- one turn of the event loop after the other
		await new Promise<void>((next) => {
			setImmediate(next);
		});
}

/**
 * How many backups the log says were written to `dir`. Not every line of the log: a backup that an
 * earlier test began may end, and be logged, during a later one.
 */
const written = (info: { mock: { calls: unknown[][] } }, dir: string) => () =>
	info.mock.calls.filter(([line]) => String(line).startsWith(`Database backup written to ${dir}`))
		.length;

/** The clock of the schedule faked, and `setImmediate` left real for `reached`. */
const SCHEDULE_CLOCK = {
	toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
} satisfies Parameters<typeof vi.useFakeTimers>[0];

/** For console spies: the schedule's log lines are checked, not printed. */
function quiet(): void {
	// nothing to print
}

describe('backup', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	test('writes a complete copy of the database into the folder and leaves no copy behind', async () => {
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
		const target = config();

		const file = await backupNow(target, undefined, new Date('2026-12-03T22:10:39.123Z'));

		expect(file).toBe(join(target.dir, 'app-20261203T221039Z.sqlite'));
		// Nothing half written beside it, and readable by this user only.
		expect(readdirSync(target.dir)).toEqual(['app-20261203T221039Z.sqlite']);
		expect(statSync(file).mode & 0o777).toBe(0o600);

		// It is a database of its own, with the app's tables and the row from the log.
		const copy = new Database(file);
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
		// The person came along, the session did not: reading the folder is not signing in.
		expect(copy.query('SELECT name FROM user').all()).toEqual([{ name: 'Ada' }]);
		expect(copy.query('SELECT id FROM session').all()).toEqual([]);
		copy.close();
		expect(readFileSync(file).includes('session-token-in-the-clear')).toBe(false);
		// The app's own database still has it.
		expect(database().$client.query('SELECT id FROM session').all()).toEqual([{ id: 's1' }]);

		// The copy was made in a folder of this user only, and is gone from there, like the old one.
		expect(readdirSync(join(dataDir, 'backup'))).toEqual(['before-upgrade.sqlite']);
		expect(statSync(join(dataDir, 'backup')).mode & 0o777).toBe(0o700);
	});

	test('keeps the newest backups and deletes its older ones, nothing else', async () => {
		const { database, backupNow } = await fresh();
		database();
		const target = { ...config(), keep: 2 };
		// Somebody's own file.
		writeFileSync(join(target.dir, 'before-upgrade.sqlite'), 'mine');
		// What a backup left that was cut off in the middle, long ago.
		const left = join(target.dir, 'app-20260101T000000Z.sqlite.part');
		writeFileSync(left, 'half');
		utimesSync(left, new Date('2026-01-01'), new Date('2026-01-01'));
		// And one that is being written this moment, by whoever.
		writeFileSync(join(target.dir, 'app-20991231T000000Z.sqlite.part'), 'in progress');

		await backupNow(target, undefined, new Date('2026-12-01T08:00:00Z'));
		await backupNow(target, undefined, new Date('2026-12-02T08:00:00Z'));
		await backupNow(target, undefined, new Date('2026-12-03T08:00:00Z'));

		expect(readdirSync(target.dir).toSorted()).toEqual([
			'app-20261202T080000Z.sqlite',
			'app-20261203T080000Z.sqlite',
			'app-20991231T000000Z.sqlite.part',
			'before-upgrade.sqlite'
		]);
	});

	test('backups with later names, from a clock that was ahead, take no place of a real one', async () => {
		const { database, backupNow } = await fresh();
		database();
		const warn = vi.spyOn(console, 'warn').mockImplementation(quiet);
		const target = { ...config(), keep: 2 };
		writeFileSync(join(target.dir, 'app-20261201T080000Z.sqlite'), 'older');
		writeFileSync(join(target.dir, 'app-20261202T080000Z.sqlite'), 'old');
		// Written while the clock was ahead.
		writeFileSync(join(target.dir, 'app-20270101T000000Z.sqlite'), 'later');
		writeFileSync(join(target.dir, 'app-20270102T000000Z.sqlite'), 'latest');
		// More of them than are kept at all: the furthest goes.
		writeFileSync(join(target.dir, 'app-20990101T000000Z.sqlite'), 'far');

		const file = await backupNow(target, undefined, new Date('2026-12-03T08:00:00Z'));

		// The new one and the real one before it; the two from the future wait for their time.
		expect(statSync(file).size).toBeGreaterThan(1000);
		expect(readdirSync(target.dir).toSorted()).toEqual([
			'app-20261202T080000Z.sqlite',
			'app-20261203T080000Z.sqlite',
			'app-20270101T000000Z.sqlite',
			'app-20270102T000000Z.sqlite'
		]);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('3 backup(s) with a later time than the one just written')
		);

		// Once the clock has passed them they are old backups like any other.
		await backupNow(target, undefined, new Date('2027-01-03T08:00:00Z'));
		expect(readdirSync(target.dir).toSorted()).toEqual([
			'app-20270102T000000Z.sqlite',
			'app-20270103T080000Z.sqlite'
		]);
	});

	test('a folder that cannot be written fails the backup: no half backup, nothing deleted', async () => {
		const { dataDir, database, backupNow } = await fresh();
		database();
		const target = { ...config(), keep: 1 };
		writeFileSync(join(target.dir, 'app-20200101T000000Z.sqlite'), 'the last good one');
		// The volume went away after the app started.
		const gone = { ...target, dir: join(target.dir, 'unmounted') };

		const failed = await backupNow(gone).catch(String);

		expect(failed).toContain('ENOENT');
		expect(readdirSync(target.dir)).toEqual(['app-20200101T000000Z.sqlite']);
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});

	test('a failed backup keeps the older ones, however many there are', async () => {
		const { database, backupNow } = await fresh();
		database();
		const target = { ...config(), keep: 1 };
		writeFileSync(join(target.dir, 'app-20200101T000000Z.sqlite'), 'older');
		writeFileSync(join(target.dir, 'app-20200102T000000Z.sqlite'), 'old');

		const failed = await backupNow(target, () => Promise.reject(new Error('disk full'))).catch(
			String
		);

		expect(failed).toContain('disk full');
		expect(readdirSync(target.dir)).toHaveLength(2);
	});

	test('a write that is cancelled leaves nothing in the folder', async () => {
		const { dataDir, database, storeInFolder } = await fresh();
		database();
		const target = config();
		const source = join(dataDir, 'app.sqlite');
		const cancelled = new AbortController();
		cancelled.abort(new Error('too late'));

		const failed = await storeInFolder(
			target,
			'app-20261203T221039Z.sqlite',
			source,
			cancelled.signal
		).catch(String);

		expect(failed).toContain('too late');
		expect(readdirSync(target.dir)).toEqual([]);
	});

	test('a link where the backup is written is replaced, not written through', async () => {
		const { dataDir, database, backupNow } = await fresh();
		database();
		const target = config();
		const victim = join(dataDir, 'victim');
		writeFileSync(victim, 'untouched');
		symlinkSync(victim, join(target.dir, 'app-20261203T221039Z.sqlite.part'));

		await backupNow(target, undefined, new Date('2026-12-03T22:10:39Z'));

		expect(readFileSync(victim, 'utf8')).toBe('untouched');
		expect(readdirSync(target.dir)).toEqual(['app-20261203T221039Z.sqlite']);
	});

	test('the copy handed on is readable by this user only', async () => {
		const { database, backupNow } = await fresh();
		database();
		const seen: { name: string; mode: number }[] = [];

		await backupNow(
			config(),
			(_config, name, file) => {
				seen.push({ name, mode: statSync(file).mode & 0o777 });
				return Promise.resolve();
			},
			new Date('2026-01-02T03:04:05Z')
		);

		expect(seen).toEqual([{ name: 'app-20260102T030405Z.sqlite', mode: 0o600 }]);
	});

	test('the schedule backs up at the start, logs a failure and tries again after the interval', async () => {
		const { dataDir, database, startBackups } = await fresh();
		database();
		const info = vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers(SCHEDULE_CLOCK);
		const target = { ...config(), everyHours: 6 };
		const store = vi
			.fn<Store>()
			.mockRejectedValueOnce(new Error('the share said no'))
			.mockImplementation(() => Promise.resolve());

		startBackups(target, store);
		await vi.advanceTimersByTimeAsync(0);

		expect(store).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith(
			`The database backup to "${target.dir}" failed:`,
			expect.objectContaining({ message: 'the share said no' })
		);
		expect(info).not.toHaveBeenCalled();
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);

		// Not before the interval is over, and then again.
		await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 - 1);
		expect(store).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(store).toHaveBeenCalledTimes(2);
		// The older backups are cleared away in the folder itself, which takes a moment.
		await reached(written(info, target.dir), 1);
		expect(info).toHaveBeenCalledWith(
			expect.stringMatching(/^Database backup written to .+\/app-\d{8}T\d{6}Z\.sqlite$/)
		);
		expect(info).toHaveBeenCalledWith(expect.stringContaining(target.dir));
		expect(error).toHaveBeenCalledTimes(1);
	});

	test('a write that does not end when cancelled is waited for briefly, then the backup fails', async () => {
		const { dataDir, database, backupNow, BACKUP_LIMIT_MS, BACKUP_GRACE_MS } = await fresh();
		database();
		vi.useFakeTimers();

		const failed = backupNow(config(), () => new Promise<void>(quiet)).catch(String);
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS + BACKUP_GRACE_MS - 1);
		expect(readdirSync(join(dataDir, 'backup'))).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);

		expect(await failed).toContain('did not finish within 30 minutes.');
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);
	});

	test('the folder for the copy is never a link: nothing is deleted through one', async () => {
		const { dataDir, database, backupNow } = await fresh();
		database();
		const elsewhere = mkdtempSync(join(tmpdir(), 'backup-elsewhere-'));
		writeFileSync(join(elsewhere, 'app-20200101T000000Z.sqlite'), "not the app's");
		symlinkSync(elsewhere, join(dataDir, 'backup'));
		const store = vi.fn<Store>();

		const failed = await backupNow(config(), store).catch(String);

		expect(failed).toContain('must be a folder of its own');
		expect(store).not.toHaveBeenCalled();
		expect(readdirSync(elsewhere)).toEqual(['app-20200101T000000Z.sqlite']);
	});

	test("the backup folder lies apart from the app's own folders", async () => {
		const { dataDir, backupFromEnv: settings } = await fresh();
		mkdirSync(join(dataDir, 'backup'));
		mkdirSync(join(dataDir, 'runs', 'backups'), { recursive: true });
		const { TESTS_ROOT, PACKAGES_DIR } = await import('../paths.js');
		const said = (dir: string) => problemOf(settings({ TEST_APP_BACKUP_DIR: dir }));

		// Where the copy is made and removed again, where run files are served, the disk to protect.
		expect(said(join(dataDir, 'backup'))).toContain('the data directory');
		expect(said(join(dataDir, 'runs', 'backups'))).toContain('the data directory');
		expect(said(dataDir)).toContain('the data directory');
		// A folder around it would be hidden from tests as a whole, the data directory with it.
		expect(said(tmpdir())).toContain('in or around the data directory');
		// Open to tests nobody has read.
		expect(said(TESTS_ROOT)).toContain('the test project');
		expect(said(PACKAGES_DIR)).toContain('the installed packages');
	});

	test('a data directory that does not exist yet is still kept apart from the backup folder', async () => {
		// A first start: the data directory is made later, and its path goes through a link.
		const base = backupDir();
		symlinkSync(base, join(base, 'link'));
		vi.stubEnv('TEST_APP_DATA_DIR', join(base, 'link', 'data'));
		vi.resetModules();
		const { backupFromEnv: settings } = await import('./backup.js');

		expect(problemOf(settings({ TEST_APP_BACKUP_DIR: base }))).toContain(
			'in or around the data directory'
		);
	});

	test('a backup that is written counts, also when older ones cannot be cleared', async () => {
		const { database, backupNow } = await fresh();
		database();
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		const target = { ...config(), keep: 1 };
		// In an old backup's place, something that cannot be deleted like a file.
		mkdirSync(join(target.dir, 'app-20200101T000000Z.sqlite'));

		const file = await backupNow(target, undefined, new Date('2026-12-03T08:00:00Z'));

		expect(statSync(file).size).toBeGreaterThan(1000);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining('is written, but older backups'),
			expect.anything()
		);
	});

	test('the schedule says so when others may write to the backup folder', async () => {
		const { database, startBackups } = await fresh();
		database();
		vi.spyOn(console, 'info').mockImplementation(quiet);
		const warn = vi.spyOn(console, 'warn').mockImplementation(quiet);
		const closed = config();
		const open = config();
		chmodSync(open.dir, 0o777);

		startBackups(closed, () => Promise.resolve());
		startBackups(open, () => Promise.resolve());

		await vi.waitFor(() => {
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('(mode 777)'));
		});
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining(open.dir));
	});

	// Run as root, the folder is root's, which is nobody else's.
	test.skipIf(process.getuid?.() === 0)(
		"the schedule says so when the backup folder is another user's",
		async () => {
			const { database, startBackups } = await fresh();
			database();
			vi.spyOn(console, 'info').mockImplementation(quiet);
			const warn = vi.spyOn(console, 'warn').mockImplementation(quiet);
			const target = config();
			// As another user of this computer would see this folder.
			vi.spyOn(process, 'getuid').mockReturnValue(statSync(target.dir).uid + 1);

			startBackups(target, () => Promise.resolve());

			await vi.waitFor(() => {
				expect(warn).toHaveBeenCalledWith(expect.stringContaining('belongs to another user'));
			});
		}
	);

	test('while a write that was given up has still not ended, no new one is begun beside it', async () => {
		const { database, startBackups, BACKUP_LIMIT_MS, BACKUP_GRACE_MS } = await fresh();
		database();
		vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers();
		const target = { ...config(), everyHours: 1 };
		// A share that does not answer: the write neither ends nor can be cancelled.
		const ended = { now: quiet };
		const store = vi
			.fn<Store>()
			.mockImplementationOnce(
				() =>
					new Promise<void>((done) => {
						ended.now = done;
					})
			)
			.mockImplementation(() => Promise.resolve());

		startBackups(target, store);
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS + BACKUP_GRACE_MS);
		expect(error).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(60 * 60 * 1000 - BACKUP_LIMIT_MS - BACKUP_GRACE_MS);
		expect(store).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenLastCalledWith(
			expect.stringContaining(
				`The database backup to "${target.dir}" is skipped: the last write to the folder has still not ended.`
			)
		);

		// The share is back: the work on the folder ends, and the next backup runs.
		ended.now();
		await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
		expect(store).toHaveBeenCalledTimes(2);
	});

	test('a write that never ends holds up three backups; after one beside it succeeds, none', async () => {
		const { database, startBackups } = await fresh();
		database();
		const info = vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers(SCHEDULE_CLOCK);
		const target = { ...config(), everyHours: 1 };
		const hour = 60 * 60 * 1000;
		// The share was replaced, not brought back: the first write never ends.
		const store = vi
			.fn<Store>()
			.mockImplementationOnce(() => new Promise<void>(quiet))
			.mockImplementation(() => Promise.resolve());

		startBackups(target, store);
		await vi.advanceTimersByTimeAsync(3 * hour);

		// Given up once, then skipped three times.
		expect(store).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledTimes(4);
		expect(error).toHaveBeenLastCalledWith(expect.stringContaining('is skipped'));

		await vi.advanceTimersByTimeAsync(hour);
		expect(store).toHaveBeenCalledTimes(2);
		await reached(written(info, target.dir), 1);
		expect(written(info, target.dir)()).toBe(1);

		// The folder answers, so the old write is taken as lost: a backup at every interval again.
		await vi.advanceTimersByTimeAsync(hour);
		expect(store).toHaveBeenCalledTimes(3);
		// Each is over before the next interval, as it is with a real clock.
		await reached(written(info, target.dir), 2);
		expect(written(info, target.dir)()).toBe(2);
		await vi.advanceTimersByTimeAsync(hour);
		expect(store).toHaveBeenCalledTimes(4);
		expect(error).toHaveBeenCalledTimes(4);
	});

	test('no third backup is begun beside two that have never ended', async () => {
		const { database, startBackups } = await fresh();
		database();
		vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers();
		const target = { ...config(), everyHours: 1 };
		const hour = 60 * 60 * 1000;
		// The share stays away: no write ever ends.
		const store = vi.fn<Store>(() => new Promise<void>(quiet));

		startBackups(target, store);
		// The first, three skipped, the second beside it, three skipped, and then no more.
		await vi.advanceTimersByTimeAsync(12 * hour);

		expect(store).toHaveBeenCalledTimes(2);
		expect(error).toHaveBeenLastCalledWith(
			expect.stringContaining('2 earlier writes to the folder have never ended')
		);
	});

	test('a backup that was given up and ends later clears nothing', async () => {
		const { database, backupNow, BACKUP_LIMIT_MS, BACKUP_GRACE_MS } = await fresh();
		database();
		vi.useFakeTimers();
		const target = { ...config(), keep: 1 };
		const late = { end: quiet };
		const slow: Store = () =>
			new Promise<void>((done) => {
				late.end = done;
			});

		const failed = backupNow(target, slow, new Date('2026-12-01T08:00:00Z')).catch(String);
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS + BACKUP_GRACE_MS);
		expect(await failed).toContain('did not finish');
		// Backups written since, more than are kept by the old one's count.
		writeFileSync(join(target.dir, 'app-20261202T080000Z.sqlite'), 'newer');
		writeFileSync(join(target.dir, 'app-20261203T080000Z.sqlite'), 'newest');

		vi.useRealTimers();
		late.end();
		await new Promise((moment) => {
			setTimeout(moment, 100);
		});

		expect(readdirSync(target.dir).toSorted()).toEqual([
			'app-20261202T080000Z.sqlite',
			'app-20261203T080000Z.sqlite'
		]);
	});

	test('a write that never finishes is given up, and the next backup still runs', async () => {
		const { dataDir, database, startBackups, BACKUP_LIMIT_MS } = await fresh();
		database();
		vi.spyOn(console, 'info').mockImplementation(quiet);
		const error = vi.spyOn(console, 'error').mockImplementation(quiet);
		vi.useFakeTimers();
		let attempts = 0;
		const target = { ...config(), everyHours: 1 };

		startBackups(target, (_config, _name, _file, signal) => {
			attempts += 1;
			return untilCancelled(signal);
		});
		await vi.advanceTimersByTimeAsync(BACKUP_LIMIT_MS - 1);
		expect(error).not.toHaveBeenCalled();
		expect(readdirSync(join(dataDir, 'backup'))).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(1);
		expect(error).toHaveBeenCalledWith(
			`The database backup to "${target.dir}" failed:`,
			expect.objectContaining({
				message: 'Writing the backup to its folder did not finish within 30 minutes.'
			})
		);
		expect(readdirSync(join(dataDir, 'backup'))).toEqual([]);

		await vi.advanceTimersByTimeAsync(60 * 60 * 1000 - BACKUP_LIMIT_MS);
		expect(attempts).toBe(2);
	});
});
