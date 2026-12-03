import { error } from '@sveltejs/kit';
import { realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isAdmin } from '#lib/server/auth/access.js';
import { fileResponse } from '#lib/server/file-response.js';
import { RUNS_DIR } from '#lib/server/paths.js';
import { runFile } from '#lib/server/run-file.js';
import type { RequestHandler } from './$types';

/**
 * Serves a run's HTML report (incl. trace viewer) and its screenshots, videos and traces. Only the
 * report's own pages may run scripts; what a test wrote is sent as inert content (run-file.ts).
 */
export const GET: RequestHandler = ({ params, request }) => {
	const found = runFile(RUNS_DIR, params.id, params.path);
	if (!found) error(404, 'Not found');
	// The healer's folder holds its sessions (activity, report, diff, what its browser saw), which
	// only an admin sees (healer.remote.ts). By the resolved path, whatever its spelling or link.
	const folder = relative(realpathSync(join(RUNS_DIR, params.id)), found.file)
		.split(sep)[0]
		?.toLowerCase();
	if (folder === 'healer' && !isAdmin())
		error(403, 'Only an admin can see the files of the healer.');
	return fileResponse(found.file, request.headers.get('range'), { inert: !found.own });
};
