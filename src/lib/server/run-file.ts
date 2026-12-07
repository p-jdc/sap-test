import { realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { toPosix, within } from './paths.js';

const RUN_ID = /^[0-9]{8}-[0-9]{6}-[a-z0-9]{4}$/;

/** A file of a run that may be sent, and whether it is the app's own page or a test's output. */
export type RunFile = { file: string; own: boolean };

/**
 * The Playwright report and its trace viewer are pages of the app: they are written by Playwright
 * when the run ends (it empties the report folder first) and need their scripts. Everything else
 * in a run's folder is the output of test code: attachments, screenshots, traces, the healer's
 * files.
 */
function ownPage(relative: string): boolean {
	return relative === 'report/index.html' || relative.startsWith('report/trace/');
}

/**
 * The file a request for `path` in run `id` gets, or null: an id that is no run id, a path that
 * leaves the run's folder, also by way of a symbolic link a test left there, or no such file. A
 * folder stands for its index.html.
 */
export function runFile(runsDir: string, id: string, path: string): RunFile | null {
	if (!RUN_ID.test(id)) return null;
	const dir = within(runsDir, id);
	let file = dir && within(dir, path || 'report/index.html');
	if (!dir || !file) return null;
	try {
		if (statSync(file).isDirectory()) file = join(file, 'index.html');
		// The links resolved: what is read is where the path really ends.
		const root = realpathSync(dir);
		const real = realpathSync(file);
		if (!real.startsWith(root + sep) || !statSync(real).isFile()) return null;
		return { file: real, own: ownPage(toPosix(real.slice(root.length + 1))) };
	} catch {
		return null;
	}
}

/**
 * Whether a requested path names the healer's folder of a run, read from the path alone: `.` and
 * `..` resolved, either slash, any case (a file system may not tell `Healer` from `healer`). Lets
 * the route refuse who is no admin before it looks whether the file exists.
 */
export function healerFileRefused(path: string, admin: boolean): boolean {
	if (admin) return false;
	const segments: string[] = [];
	for (const segment of path.split(/[/\\]/)) {
		if (segment === '' || segment === '.') continue;
		if (segment === '..') segments.pop();
		else segments.push(segment);
	}
	return segments[0]?.toLowerCase() === 'healer';
}
