// Writes the generator's tests in place of the MCP server, for a session inside the run boundary
// (run-boundary.ts): there the server, and so every test it runs, cannot write to the test
// project, or an unread test could change a test a person has read. The mask (healer-mask.ts)
// runs outside the boundary and answers the server's `generator_write_test` itself.
//
// Which file a generator may write is decided before the call gets here (generator-rules.ts);
// this only keeps to the test folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { within } from './paths.js';

const WRITE_TEST = 'generator_write_test';

const call = z.object({
	id: z.union([z.string(), z.number()]),
	method: z.literal('tools/call'),
	params: z.object({
		name: z.literal(WRITE_TEST),
		arguments: z.object({ fileName: z.string(), code: z.string() }).partial().optional()
	})
});

function save(file: string, code: string) {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, code);
}

/**
 * Answers a `generator_write_test` call: writes the file, named from `root` as the server names
 * it, when it is a test inside `dir`. Returns the answer for the client, or null for every other
 * line, which goes on to the server.
 */
export function testWriter(root: string, dir: string, write: typeof save = save) {
	return (line: string): string | null => {
		let parsed;
		try {
			parsed = call.safeParse(JSON.parse(line));
		} catch {
			return null;
		}
		if (!parsed.success) return null;
		const { fileName, code } = parsed.data.params.arguments ?? {};
		const answer = (text: string, isError: boolean) =>
			JSON.stringify({
				jsonrpc: '2.0',
				id: parsed.data.id,
				result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) }
			});
		if (fileName === undefined || code === undefined)
			return answer('Error: generator_write_test needs fileName and code.', true);
		const file = within(root, fileName);
		if (!file || within(dir, file) === null || file === dir || !file.endsWith('.spec.ts'))
			return answer(`Error: ${fileName} is not a test file of the test project.`, true);
		try {
			write(file, code);
		} catch (e) {
			return answer(`Error: ${e instanceof Error ? e.message : String(e)}`, true);
		}
		return answer(`### Result\nTest written to ${fileName}`, false);
	};
}
