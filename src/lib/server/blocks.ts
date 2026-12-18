// The business blocks of sap-tests/blocks for the Blocks page. Their declarations are read the way
// a run reads them, by a program of the test project started for the answer
// (sap-tests/sap-plugin/blocks-report.ts): it loads the block files and runs no block, in its own
// process with none of the app's settings. The answer is kept until a file of the blocks, the
// helpers or the program changes. Which tests use a block comes from the imports of the spec files.
// Loading a block runs its file and what it imports, so it waits as a run does (runGate in
// healer.ts): while the healer or the planner is working, which may be writing there, and while
// code an AI role wrote has not been read by a person (healer-review.ts).
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { fieldsOf, type BlocksView } from '#lib/shared/blocks.js';
import { runGate } from './healer.js';
import { BLOCKS_DIR, HELPERS_DIR, TESTS_DIR, TESTS_ROOT, toPosix, within } from './paths.js';

const PROGRAM = resolve(TESTS_ROOT, 'sap-plugin', 'blocks-report.ts');
/** The program answers in about a second; one that hangs is given up. */
const REPORT_MS = 20_000;

const reportSchema = z.object({
	processes: z.record(z.string(), z.object({ en: z.string(), de: z.string() })),
	blocks: z.array(
		z.object({
			id: z.string(),
			file: z.string(),
			export: z.string(),
			name: z.string(),
			description: z.string(),
			process: z.string(),
			system: z.string(),
			channel: z.string(),
			checkedOn: z.string().optional(),
			inputs: z.record(z.string(), z.unknown()),
			outputs: z.record(z.string(), z.unknown())
		})
	),
	problems: z.array(z.object({ file: z.string(), message: z.string() }))
});
type Report = z.infer<typeof reportSchema>;
type Failed = { failed: 'broken' | 'unavailable' };

function walk(dir: string, match: (name: string) => boolean): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.flatMap((entry) => {
			if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
			const full = join(dir, entry.name);
			if (entry.isDirectory()) return walk(full, match);
			return match(entry.name) ? [full] : [];
		})
		.toSorted();
}

const SOURCE = /\.[cm]?ts$/;

/** Runs the program; `failed` says whether it ran and failed or did not get to answer. */
function run(program: string, cwd: string): Promise<Report | Failed> {
	if (!existsSync(program)) {
		console.error(`The blocks cannot be read: ${program} is not there.`);
		return Promise.resolve({ failed: 'unavailable' });
	}
	const { PATH, HOME, TMPDIR } = process.env;
	return new Promise((settle) => {
		execFile(
			process.versions.bun ? process.execPath : 'bun',
			['--no-env-file', program],
			{ cwd, timeout: REPORT_MS, env: { PATH, HOME, TMPDIR }, maxBuffer: 8 * 1024 * 1024 },
			(error, stdout) => {
				if (error) {
					// A number is the program's exit code: it ran and failed.
					const ran = typeof error.code === 'number';
					console.error(
						ran
							? `Reading the blocks failed with exit code ${error.code}: sap-plugin/block.ts or the program cannot be loaded.`
							: `Reading the blocks could not run: ${error.killed ? `no answer within ${REPORT_MS / 1000} s` : String(error.code ?? error.signal ?? 'unknown cause')}.`
					);
					settle({ failed: ran ? 'broken' : 'unavailable' });
					return;
				}
				try {
					const read = reportSchema.safeParse(JSON.parse(stdout));
					if (read.success) {
						settle(read.data);
						return;
					}
				} catch {
					// Not JSON: said below.
				}
				console.error('Reading the blocks gave an answer this version of the app does not read.');
				settle({ failed: 'unavailable' });
			}
		);
	});
}

/**
 * The blocks each spec file imports, by block id (`<file under blocks/ without extension>#<export>`).
 * Only imports from a file under `blocksDir` count; `import * as` counts every block of the file.
 */
export function blockImports(
	file: string,
	source: string,
	blocksDir: string
): { ids: string[]; files: string[] } {
	const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
	const ids: string[] = [];
	const files: string[] = [];
	for (const stmt of sf.statements) {
		if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
		if (stmt.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
		const target = resolve(dirname(file), stmt.moduleSpecifier.text);
		const inside = within(blocksDir, target);
		if (!inside || inside === resolve(blocksDir)) continue;
		const base = toPosix(relative(blocksDir, target)).replace(SOURCE, '');
		const bindings = stmt.importClause?.namedBindings;
		if (bindings && ts.isNamespaceImport(bindings)) files.push(base);
		else if (bindings && ts.isNamedImports(bindings))
			for (const element of bindings.elements)
				if (!element.isTypeOnly) ids.push(`${base}#${(element.propertyName ?? element.name).text}`);
	}
	return { ids, files };
}

/** Which test files (relative to `testsDir`) import each block. */
function usage(blocks: Report['blocks'], testsDir: string, blocksDir: string) {
	const used = new Map<string, string[]>(blocks.map((b) => [b.id, []]));
	for (const full of walk(testsDir, (name) => /\.(spec|test)\.[cm]?[jt]s$/.test(name))) {
		const spec = toPosix(relative(testsDir, full));
		const { ids, files } = blockImports(full, readFileSync(full, 'utf8'), blocksDir);
		for (const block of blocks) {
			const base = block.id.slice(0, block.id.indexOf('#'));
			if (ids.includes(block.id) || files.includes(base)) used.get(block.id)?.push(spec);
		}
	}
	return used;
}

export interface BlocksSource {
	program: string;
	root: string;
	blocksDir: string;
	testsDir: string;
	/** Folders whose files, when changed, mean the blocks are read again. */
	watched: string[];
	/** Why no test code may be loaded now (an AI role at work, code waiting for review), or null. */
	unread: () => string | null;
}

const DEFAULT_SOURCE: BlocksSource = {
	program: PROGRAM,
	root: TESTS_ROOT,
	blocksDir: BLOCKS_DIR,
	testsDir: TESTS_DIR,
	watched: [BLOCKS_DIR, HELPERS_DIR, resolve(TESTS_ROOT, 'sap-plugin')],
	unread: () => runGate().block ?? null
};

let cached: { key: string; report: Promise<Report | Failed> } | undefined;

/** A run that did not get to answer is asked again next time. */
async function forgetUnanswered(report: Promise<Report | Failed>) {
	const answer = await report;
	if ('failed' in answer && answer.failed === 'unavailable' && cached?.report === report)
		cached = undefined;
}

function stamp(source: BlocksSource) {
	return [source.program, ...source.watched.flatMap((dir) => walk(dir, (n) => SOURCE.test(n)))]
		.map((file) => `${file}:${existsSync(file) ? statSync(file).mtimeMs : 0}`)
		.join('|');
}

/** The blocks as they are on disk now, with the test files that use each. */
export async function listBlocks(source: BlocksSource = DEFAULT_SOURCE): Promise<BlocksView> {
	const waiting = source.unread();
	if (waiting !== null)
		return { state: 'waiting', reason: waiting, processes: {}, blocks: [], problems: [] };
	const key = stamp(source);
	if (cached?.key !== key) {
		const report = run(source.program, source.root);
		cached = { key, report };
		void forgetUnanswered(report);
	}
	const report = await cached.report;
	if ('failed' in report) return { state: report.failed, processes: {}, blocks: [], problems: [] };
	const used = usage(report.blocks, source.testsDir, source.blocksDir);
	return {
		state: 'ok',
		processes: report.processes,
		problems: report.problems,
		blocks: report.blocks.map((block) => ({
			id: block.id,
			file: block.file,
			export: block.export,
			name: block.name,
			description: block.description,
			process: block.process,
			system: block.system,
			channel: block.channel,
			checkedOn: block.checkedOn,
			inputs: fieldsOf(block.inputs),
			outputs: fieldsOf(block.outputs),
			usedBy: used.get(block.id) ?? []
		}))
	};
}
