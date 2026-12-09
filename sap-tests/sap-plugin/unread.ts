// Test files an AI assistant of the Test Lab app wrote that no person has read yet
// (src/lib/server/healer-review.ts). The app starts each run, and the test agents' MCP server,
// with their paths in SAP_TESTS_UNREAD, and playwright.config.ts puts them on every project's
// ignore list: Playwright then does not load them, so their code does not run. Without the setting
// (a run from the command line) nothing is left out.

export const UNREAD_SETTING = 'SAP_TESTS_UNREAD';

/** A path separator on any platform. */
const SEP = String.raw`[\\/]`;
const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A list of paths inside a folder, each with at least a name: none leads out of it or is absolute. */
function isFileList(value: unknown): value is string[] {
	return (
		Array.isArray(value) &&
		value.every(
			(p) =>
				typeof p === 'string' &&
				p.length > 0 &&
				!p.startsWith('/') &&
				!/^[a-z]:/i.test(p) &&
				!p.split(/[\\/]/).some((part) => part === '' || part === '.' || part === '..')
		)
	);
}

/**
 * The ignore patterns for the files the setting names: JSON, a list of paths relative to
 * sap-tests/tests. Letter case is ignored, since macOS and Windows ignore it too; a pattern that
 * leaves out a file too many is safe. A setting that is not such a list stops the run: leaving
 * nothing out would run code nobody has read.
 */
export function unreadIgnore(setting: string | undefined): RegExp[] {
	if (setting === undefined || setting.trim() === '') return [];
	let paths: unknown;
	try {
		paths = JSON.parse(setting);
	} catch {
		paths = undefined;
	}
	if (!isFileList(paths))
		throw new Error(
			`${UNREAD_SETTING} must be a JSON list of test files relative to sap-tests/tests, not ${JSON.stringify(setting.slice(0, 200))}.`
		);
	return paths.map(
		(p) => new RegExp(`${SEP}tests${SEP}${p.split(/[\\/]/).map(escape).join(SEP)}$`, 'i')
	);
}
