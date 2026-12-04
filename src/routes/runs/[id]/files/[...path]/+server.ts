import { error } from '@sveltejs/kit';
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
	return fileResponse(found.file, request.headers.get('range'), { inert: !found.own });
};
