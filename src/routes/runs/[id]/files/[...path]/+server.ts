import { error } from '@sveltejs/kit';
import { realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isAdmin } from '#lib/server/auth/access.js';
import { fileResponse } from '#lib/server/file-response.js';
import { RUNS_DIR } from '#lib/server/paths.js';
import { healerFileRefused, runFile } from '#lib/server/run-file.js';
import type { RequestHandler } from './$types';

const refuse = () => error(403, 'Only an admin can see the files of the healer.');

/**
 * Serves a run's HTML report (incl. trace viewer) and its screenshots, videos and traces. Only the
 * report's own pages may run scripts; what a test wrote is sent as inert content (run-file.ts).
 */
export const GET: RequestHandler = ({ params, request }) => {
	// The healer's folder holds its sessions (activity, report, diff, what its browser saw), which
	// only an admin sees (healer.remote.ts). Refused by the path first, so the answer does not tell
	// whether a session exists; then by where the path really ends, for a link into the folder.
	const admin = isAdmin();
	if (healerFileRefused(params.path, admin)) refuse();
	const found = runFile(RUNS_DIR, params.id, params.path);
	if (!found) error(404, 'Not found');
	const folder = relative(realpathSync(join(RUNS_DIR, params.id)), found.file)
		.split(sep)[0]
		?.toLowerCase();
	if (!admin && folder === 'healer') refuse();
	return fileResponse(found.file, request.headers.get('range'), { inert: !found.own });
};
