import { createHash } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { z } from 'zod';
import { APP_ROOT, DATA_DIR, TESTS_DIR, TESTS_ROOT, toPosix, within } from './paths.js';

/**
 * The test code an AI assistant wrote that no person has read yet: a repair of the healer, or the
 * tests of a generator session (planner.ts), which a person reads on its page and then runs, keeps
 * or discards. Code the healer or the generator writes would run as the app's user with the test
 * users' passwords, so it runs only after a person has read it.
 *
 * Several can be open at once, each waiting for its review. While one is open its test files run
 * nowhere: runs, and the test agents' servers, are started with them on the Playwright config's
 * ignore list (`UNREAD_SETTING`), and a run that names one is refused. Code other tests load as well
 * (a helper, or a test file another file names) holds up every run, as does a record that cannot be
 * read (`reviewGate`).
 *
 * One record for the app, outside the run folders, so that no retention rule removes it. A file
 * counts while it holds what the assistant wrote: one a person changed since, or that is as it was
 * before, no longer does. Contents are kept as hashes.
 */
const RECORD = join(DATA_DIR, 'healer-unreviewed.json');

/**
 * The setting that names the test files a Playwright process must not load, as a JSON list of
 * paths relative to sap-tests/tests (sap-plugin/unread.ts).
 */
export const UNREAD_SETTING = 'SAP_TESTS_UNREAD';

const entrySchema = z.object({
	/** The file before the assistant's first change; null when it did not exist. */
	before: z.string().nullable(),
	/** After its last change; missing while a change is in progress. */
	healer: z.string().nullable().optional()
});
const askedSchema = z.object({
	/** Who asked, with sign-in on. */
	by: z.string().optional(),
	at: z.string()
});
const recordSchema = z.object({
	runId: z.string(),
	testId: z.string(),
	title: z.string(),
	/** Who wrote the code; the healer when it is missing. */
	by: z.enum(['healer', 'generator']).optional(),
	/** A person who does not read code asked someone who does to review it. */
	asked: askedSchema.optional(),
	files: z.record(z.string(), entrySchema)
});
type ReviewRecord = z.infer<typeof recordSchema>;
/** The file as it is written now, and the one record it held before several could be open. */
const storeSchema = z.union([
	z.object({ open: z.array(recordSchema) }),
	recordSchema.transform((record) => ({ open: [record] }))
]);

/**
 * Whose code it is. For the generator (planner.ts) `runId` is its session, `testId` is
 * GENERATED and `title` the plan it wrote tests from.
 */
export type RepairOwner = {
	runId: string;
	testId: string;
	title: string;
	by?: 'healer' | 'generator';
};
/** Names one review: the run and test of a repair, or the session and GENERATED. */
export type ReviewKey = { runId: string; testId: string };
/** The `testId` of the record of a generator session. */
export const GENERATED = 'generated';
/** Code nobody has read, with its files relative to the repository root. */
export type Unreviewed = RepairOwner & { files: string[]; asked?: { by?: string; at: string } };

const hash = (abs: string) =>
	existsSync(abs) ? createHash('sha256').update(readFileSync(abs)).digest('hex') : null;

const isKey = (record: ReviewKey, key: ReviewKey | undefined) =>
	!!key && record.runId === key.runId && record.testId === key.testId;

/** The open records. Throws when the record cannot be read: nothing runs then. */
function read(): ReviewRecord[] {
	if (!existsSync(RECORD)) return [];
	return storeSchema.parse(JSON.parse(readFileSync(RECORD, 'utf8'))).open;
}

function write(records: ReviewRecord[]) {
	if (records.length === 0) {
		rmSync(RECORD, { force: true });
		return;
	}
	mkdirSync(dirname(RECORD), { recursive: true });
	const temp = `${RECORD}.${process.pid}.tmp`;
	writeFileSync(temp, JSON.stringify({ open: records }, null, '\t'));
	renameSync(temp, RECORD);
}

/**
 * The files of a record that still hold what the assistant wrote, as absolute paths. Every entry
 * counts, wherever its path points: the record is the app's own, and one left out would let code
 * run unread. So does every write still under way, also while the file is as it was before: the
 * write may land at any moment, after a run has started.
 */
function pendingFiles(record: ReviewRecord): string[] {
	return Object.entries(record.files)
		.filter(([abs, entry]) => {
			if (entry.healer === undefined) return true;
			const now = hash(abs);
			return now !== entry.before && now === entry.healer;
		})
		.map(([abs]) => abs);
}

const repoPath = (abs: string) => toPosix(relative(APP_ROOT, abs));

function asUnreviewed(record: ReviewRecord, files: string[]): Unreviewed {
	const { runId, testId, title, by, asked } = record;
	return {
		runId,
		testId,
		title,
		files: files.map((file) => repoPath(file)),
		...(by ? { by } : {}),
		...(asked ? { asked } : {})
	};
}

/** Every review that is open: code nobody has read. Throws when the record cannot be read. */
export function openReviews(): Unreviewed[] {
	return read().flatMap((record) => {
		const files = pendingFiles(record);
		return files.length > 0 ? [asUnreviewed(record, files)] : [];
	});
}

/** The code of one repair or generator session nobody has read, or null. Throws like openReviews. */
export function openReview(key: ReviewKey): Unreviewed | null {
	return openReviews().find((open) => isKey(open, key)) ?? null;
}

/** A file Playwright loads as a test of its own (its default `testMatch`), under sap-tests/tests. */
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;
/** Where code that tests load lives, to look for a test file named by another file. */
const CODE_DIRS = ['tests', 'helpers', 'setup', 'sap-plugin'];

function codeFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === 'node_modules') return [];
		const full = join(dir, entry.name);
		if (entry.isDirectory()) return codeFiles(full);
		return /\.[cm]?[jt]sx?$/.test(entry.name) ? [full] : [];
	});
}

/**
 * The first file, other than the unread ones, that names one of them, as an import would: such a
 * file would load the unread code while it runs. Its name without the last extension is enough
 * (`create-order.spec`), which also finds a name that is no import: that holds up runs too.
 */
function namedElsewhere(unread: string[]): { file: string; names: string } | null {
	// Without letter case: on macOS an import that spells it otherwise still loads the file.
	const stems = unread.map((abs) => ({
		abs,
		stem: basename(abs)
			.replace(/\.[^.]+$/, '')
			.toLowerCase()
	}));
	const skip = new Set(unread);
	for (const dir of CODE_DIRS)
		for (const file of codeFiles(join(TESTS_ROOT, dir))) {
			if (skip.has(file)) continue;
			let text: string;
			try {
				text = readFileSync(file, 'utf8').toLowerCase();
			} catch {
				continue;
			}
			const named = stems.find(({ stem }) => text.includes(stem));
			if (named) return { file: repoPath(file), names: repoPath(named.abs) };
		}
	return null;
}

/** What one review blocks: the sentence that says whose code waits, and what to do. */
function waiting(open: Unreviewed): string {
	if (open.by === 'generator')
		return `The tests the generator wrote from ${open.title} (${open.files.join(', ')}) have not been read yet. Open "Record a test", "Let the AI write tests", read them and run, keep or discard them`;
	return `The healer's repair of "${open.title}" (${open.files.join(', ')}) has not been read yet. Open its run (${open.runId}), read the diff and press "Run the repaired test", or discard the repair`;
}

/**
 * What test code may run now. `block`: none, with the reason: the record cannot be read, or code
 * nobody has read is loaded by other tests too. Otherwise every test but the files in `skip`
 * (relative to sap-tests/tests), which belong to the reviews in `skipped`. `except` is the review a
 * person has just read, while its run starts.
 */
export type ReviewGate =
	| { block: string }
	| { block?: undefined; skip: string[]; skipped: Unreviewed[] };

export function reviewGate(except?: ReviewKey): ReviewGate {
	let records: ReviewRecord[];
	try {
		records = read();
	} catch (e) {
		return {
			block: `The record of unread test code an AI assistant wrote (${RECORD}) cannot be read, so no test code runs: ${e instanceof Error ? e.message : String(e)}`
		};
	}
	const skip: string[] = [];
	const unreadAbs: string[] = [];
	const skipped: Unreviewed[] = [];
	for (const record of records) {
		if (isKey(record, except)) continue;
		const files = pendingFiles(record);
		if (files.length === 0) continue;
		const open = asUnreviewed(record, files);
		for (const abs of files) {
			const inTests = within(TESTS_DIR, relative(TESTS_DIR, abs)) !== null;
			if (!inTests || !TEST_FILE.test(abs))
				return {
					block: `${waiting(open)}. It changed ${repoPath(abs)}, which other tests load too, so until then no test runs.`
				};
			skip.push(toPosix(relative(TESTS_DIR, abs)));
			unreadAbs.push(abs);
		}
		skipped.push(open);
	}
	if (unreadAbs.length > 0) {
		const named = namedElsewhere(unreadAbs);
		if (named) {
			const open = skipped.find((s) => s.files.includes(named.names));
			return {
				block: `${open ? waiting(open) : `${named.names} has not been read yet`}. ${named.file} names ${named.names}, so it could load that code: until then no test runs.`
			};
		}
	}
	return { block: undefined, skip, skipped };
}

/**
 * Why no test code at all may run now, or undefined when the tests outside the open reviews may:
 * for what may start without running any of their code (the planner's seed test, a session's
 * server, whose config is told which files to leave out).
 */
export function reviewBlock(except?: ReviewKey): string | undefined {
	return reviewGate(except).block;
}

/**
 * The files a run takes (relative to sap-tests/tests, with an optional `:line`) without those
 * nobody has read, which the run leaves out. A run that names only such files is refused, with
 * whose code waits: it would run nothing.
 */
export function withoutUnread(
	files: readonly string[],
	gate: { skip: readonly string[]; skipped: readonly Unreviewed[] }
): { files: string[]; left: string[] } | { error: string } {
	const unread = new Map(gate.skip.map((f) => [f.toLowerCase(), f]));
	const unreadOf = (entry: string) => {
		const [path = ''] = entry.split(':');
		return unread.get(toPosix(path).replace(/\/+$/, '').toLowerCase());
	};
	const left = files.flatMap((entry) => {
		const found = unreadOf(entry);
		return found === undefined ? [] : [found];
	});
	const kept = files.filter((entry) => unreadOf(entry) === undefined);
	if (files.length > 0 && kept.length === 0) {
		const found = left[0] ?? '';
		const open = gate.skipped.find((s) => s.files.some((f) => f.endsWith(`/${found}`)));
		return {
			error: open
				? `${waiting(open)}; until then ${found} does not run.`
				: `${found} holds code nobody has read yet, so it does not run.`
		};
	}
	return { files: kept, left };
}

/**
 * The environment a Playwright process gets so that it loads no unread test file
 * (sap-plugin/unread.ts). Always set, also to an empty list, so that no value from the test
 * project's environment file takes its place.
 */
export function unreadEnv(gate: { skip: readonly string[] }): Record<string, string> {
	return { [UNREAD_SETTING]: JSON.stringify(gate.skip) };
}

/** The review that holds this file unread, other than `own`, or null. Throws like openReviews. */
export function heldByOther(abs: string, own: ReviewKey): Unreviewed | null {
	for (const record of read()) {
		if (isKey(record, own)) continue;
		if (pendingFiles(record).some((file) => sameFile(file, abs)))
			return asUnreviewed(record, pendingFiles(record));
	}
	return null;
}

/** Before the assistant changes a file (the gate of its tools): on disk before the change. */
export function beforeChange(owner: RepairOwner, abs: string) {
	const records = read();
	let record = records.find((r) => isKey(r, owner));
	if (!record) {
		record = { ...owner, files: {} };
		records.push(record);
	}
	// The same file under another spelling of its path (letter case on macOS, a symbolic link)
	// goes on its first entry, so that its `before` stays what the file held before the assistant.
	const key = Object.keys(record.files).find((k) => sameFile(k, abs)) ?? abs;
	const known = record.files[key];
	if (known) delete known.healer;
	// oxlint-disable-next-line secure-coding/detect-object-injection -- the key is an absolute path, never __proto__
	else record.files[key] = { before: hash(abs) };
	write(records);
}

/** Whether two paths name one existing file. */
function sameFile(a: string, b: string): boolean {
	if (a === b) return true;
	try {
		const [x, y] = [statSync(a), statSync(b)];
		return x.dev === y.dev && x.ino === y.ino;
	} catch {
		return false;
	}
}

/**
 * After a change of the assistant that owns `key`: what its files hold now is what it wrote. The
 * entries of other reviews stay as they are, also their writes under way. The healer's changes come
 * one at a time, so all its open entries are closed. The generator's writes can overlap: it names
 * the one file whose write has ended (`only`), and the others stay open, which keeps them unread.
 */
export function afterChange(key: ReviewKey, only?: string) {
	const records = read();
	const record = records.find((r) => isKey(r, key));
	if (!record) return;
	for (const [abs, entry] of Object.entries(record.files))
		if (entry.healer === undefined && (only === undefined || sameFile(abs, only)))
			entry.healer = hash(abs);
	write(records);
}

/**
 * Whether a change the gate allowed for the review `key` has not been closed: the write may still
 * be under way, or it never ended. Throws when the record cannot be read.
 */
export function openChanges(key: ReviewKey): boolean {
	return read().some(
		(record) =>
			isKey(record, key) && Object.values(record.files).some((entry) => entry.healer === undefined)
	);
}

/**
 * A person who does not read code asks someone who does to read this code: who and when, for the
 * open reviews (Home) and the session's page. False when nothing of it is unread.
 */
export function askForReview(key: ReviewKey, by?: string): boolean {
	const records = read();
	const record = records.find((r) => isKey(r, key));
	if (!record || pendingFiles(record).length === 0) return false;
	record.asked = { ...(by ? { by } : {}), at: new Date().toISOString() };
	write(records);
	return true;
}

/** A person read the repair of this test (or the tests of a generator session) and ran, kept or discarded it. */
export function settleRepair(runId: string, testId: string) {
	// A record that cannot be read stays: which code it holds is unknown. reviewGate names it,
	// for a person to look at and remove.
	let records: ReviewRecord[];
	try {
		records = read();
	} catch {
		return;
	}
	const rest = records.filter((r) => !isKey(r, { runId, testId }));
	if (rest.length !== records.length) write(rest);
}
