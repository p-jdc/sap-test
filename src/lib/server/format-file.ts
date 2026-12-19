// Files the app writes into the test project, laid out as `bun run format` would lay them out.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { childEnv, playwrightNode } from './node-cli.js';
import { APP_ROOT } from './paths.js';

/**
 * The file laid out by the project's formatter (oxfmt, with the repository's .oxfmtrc.json), so
 * that it passes `bun run format:check` as it is written. Where the formatter is not installed (an
 * app built without its development packages) or fails, the file stays as rendered: it works the
 * same. A child process of its own, waited for without holding up the server. `file` is where it
 * goes, which tells the formatter its language.
 */
export function formatted(content: string, file: string): Promise<string> {
	const bin = resolve(APP_ROOT, 'node_modules/oxfmt/bin/oxfmt');
	const config = resolve(APP_ROOT, '.oxfmtrc.json');
	if (!existsSync(bin) || !existsSync(config)) return Promise.resolve(content);
	return new Promise((done) => {
		const child = execFile(
			playwrightNode().path,
			[bin, `--stdin-filepath=${file}`, '-c', config],
			// Without the app's secrets, as every child process of the app.
			{ encoding: 'utf8', timeout: 30_000, maxBuffer: 20_000_000, env: childEnv() },
			(error, stdout) => {
				done(error || !stdout ? content : stdout);
			}
		);
		child.stdin?.end(content);
	});
}
