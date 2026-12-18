import { existsSync, realpathSync } from 'node:fs';
import nodePath from 'node:path';
import { toPosix, within } from './paths.js';
import { toolCallText, type ToolCall } from '#lib/shared/session-line.js';

/** The parts of an agent file (.claude/agents/*.md) the healer needs. */
export type AgentFile = { tools: string[]; model?: string; prompt: string };

/**
 * Reads an agent file as Claude Code does: YAML front matter between two `---` lines (only the
 * plain `key: value` lines `tools` and `model` are used), then the prompt. The comment that notes
 * where the file came from is not part of the prompt.
 */
export function parseAgentFile(source: string): AgentFile {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
	if (!match) throw new Error('The agent file has no front matter.');
	const [, head = '', body = ''] = match;
	const field = (name: string) =>
		new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(head)?.[1]?.trim() || undefined;
	const tools = (field('tools') ?? '')
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);
	if (tools.length === 0) throw new Error('The agent file lists no tools.');
	const prompt = body.replace(/^\s*<!--[\s\S]*?-->\s*/, '').trim();
	if (!prompt) throw new Error('The agent file has no prompt.');
	return { tools, model: field('model'), prompt };
}

/** Folders the healer may read and search, relative to the repository root. */
export const READ_DIRS = [
	'sap-tests/tests',
	'sap-tests/helpers',
	'sap-tests/blocks',
	'sap-tests/sap-plugin',
	'sap-tests/specs',
	'sap-tests/setup',
	// The mocks and their code, which the IDoc, Mock PLC and OData tests import.
	'sap-tests/idoc',
	'sap-tests/mfs',
	'sap-tests/odata',
	// The browser tools' console logs and snapshots, which their answers link to.
	'.playwright-mcp'
];
/**
 * Folders inside those that stay closed: the IDoc receiver's test certificates with their keys
 * (idoc/certs.mts writes them there), and the OData clients generated from the metadata.
 */
export const READ_CLOSED = ['sap-tests/idoc/certs', 'sap-tests/odata/clients'];
/** Single files it may read besides. */
export const READ_FILES = new Set([
	'sap-tests/CLAUDE.md',
	'sap-tests/playwright.config.ts',
	'sap-tests/systems.json',
	'sap-tests/tsconfig.json',
	// The test data catalog and its made-up example. The values of a real system (one JSON file
	// per system and client next to them) are company master data and stay closed.
	'sap-tests/test-data/catalog.ts',
	'sap-tests/test-data/example.json'
]);
/** Folders it may change files in. */
const WRITE_DIRS = ['sap-tests/tests', 'sap-tests/helpers', 'sap-tests/blocks'];
/** What the healer's own instructions keep it out of; here it is enforced. */
const WRITE_EXCLUDED = [
	'sap-tests/tests/_demo',
	'sap-tests/tests/_plugin',
	'sap-tests/tests/_reference',
	'sap-tests/tests/_agents',
	'sap-tests/tests/fiori/rule-findings.example.spec.ts'
];

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS']);
/**
 * Runs code in the MCP server's process, which holds the test users' passwords, and reads any file
 * through its `filename`: never allowed, whatever the agent file lists. The healer tries locators
 * with browser_evaluate, which runs in the page.
 */
const DENIED_MCP_TOOLS = new Set(['mcp__playwright-test__browser_run_code_unsafe']);
const RESPONSE_PARTS = new Set(['response-headers', 'response-body']);
/** Playwright's raw recordings of a test: the network with its cookies, the trace, the video. */
const RAW_RECORDING = /(^|\/)\.playwright-artifacts|\.(network|trace|zip|webm|stacks)$/i;
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);
/**
 * The tools that load and run test code in the MCP server's process (test_list imports every
 * test file). The browser tools act only on a test these paused, and run nothing new.
 */
export const TEST_CODE_TOOLS = new Set([
	'mcp__playwright-test__test_run',
	'mcp__playwright-test__test_debug',
	'mcp__playwright-test__test_list'
]);

export type ToolDecision = { allow: true; writes?: string } | { allow: false; reason: string };

const inside = (rel: string, dir: string) => rel === dir || rel.startsWith(dir + '/');

/**
 * The path as the repository-relative posix form, following symbolic links of what exists, or
 * null when it lies outside the repository.
 */
function repoPath(root: string, raw: string): { abs: string; rel: string } | null {
	const abs = within(root, raw);
	if (!abs) return null;
	const real = realPath(abs);
	if (!real) return null;
	const realRoot = existsSync(root) ? realpathSync(root) : root;
	const checked = within(realRoot, nodePath.relative(realRoot, real));
	if (!checked) return null;
	return { abs, rel: toPosix(nodePath.relative(realRoot, real)) };
}

/**
 * The path with the symbolic links of what exists followed. A file about to be written may not
 * exist yet: the links of its nearest existing folder are followed.
 */
function realPath(abs: string): string | null {
	let existing = abs;
	while (!existsSync(existing) && nodePath.dirname(existing) !== existing)
		existing = nodePath.dirname(existing);
	try {
		return nodePath.join(realpathSync(existing), nodePath.relative(existing, abs));
	} catch {
		return null;
	}
}

/** Whether the path lies in the folder (absolute), both with their links followed. */
function insideFolder(raw: string, root: string, folder: string): boolean {
	const real = realPath(nodePath.resolve(root, raw));
	const realFolder = realPath(folder);
	return !!real && !!realFolder && within(realFolder, nodePath.relative(realFolder, real)) !== null;
}

/**
 * A name that holds passwords or a signed-in session, wherever it is. Whatever its case: on a
 * file system that ignores case (macOS, Windows) `.ENV` is the settings file too.
 */
function secretName(rel: string): boolean {
	return rel
		.toLowerCase()
		.split('/')
		.some((part) => part.startsWith('.env') || part === '.auth');
}

/**
 * Inside a closed folder, whatever the case of its name: on a file system that ignores case,
 * `idoc/CERTS` is the same folder.
 */
function closedPath(rel: string): boolean {
	return READ_CLOSED.some((d) => inside(rel.toLowerCase(), d));
}

/** A file of the results that holds a session or a raw recording, by its name as given and as resolved. */
function secretPath(abs: string): boolean {
	const names = [toPosix(abs), toPosix(realPath(abs) ?? abs)];
	return names.some((name) => secretName(name) || RAW_RECORDING.test(name));
}

/** The one test a session may run and debug: the healer's failed test. */
export type OnlyTest = {
	/** Its file, absolute. */
	file: string;
	/**
	 * The line the test starts at in the file as it is now, or undefined when the file no longer
	 * holds it (renamed or removed since the run).
	 */
	line: number | undefined;
	/** Whether it is the only test of its file, so that the file alone selects it. */
	alone: boolean;
	/** Its id in the run, which is Playwright's. */
	testId: string;
	/** The project it runs in. */
	project: string;
	/** The folders a relative location may start from: the repository and the test project. */
	roots: readonly string[];
};

const strings = (value: unknown): string[] | null =>
	Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null;

/**
 * Why a call of test_run or test_debug is not for the one test, or undefined. Playwright reads a
 * location as a pattern: only the test's own file with the test's line is accepted, so that no
 * folder, no other file and no other test of the file runs with it. The file without a line is
 * enough only when the test is the one test in it.
 */
function otherTest(tool: string, input: ToolInput, only: OnlyTest): string | undefined {
	if (tool === 'mcp__playwright-test__test_run') {
		const locations = input.locations === undefined ? [] : strings(input.locations);
		const projects = input.projects === undefined ? [] : strings(input.projects);
		const same = (location: string) => {
			const [, file = location, line] = /^(.*?):(\d+)(?::\d+)?$/.exec(location) ?? [];
			if (!only.roots.some((root) => nodePath.resolve(root, file) === only.file)) return false;
			return line === undefined ? only.alone : Number(line) === only.line;
		};
		if (!locations || locations.length === 0 || !locations.every((l) => same(l))) {
			if (only.line === undefined && !only.alone)
				return `The failing test is no longer found in ${only.file}, which holds other tests, so it cannot be run alone. Finish with your report and say so.`;
			const at = only.line === undefined ? only.file : `${only.file}:${only.line}`;
			const whole = only.alone ? '' : ' The file without that line would run its other tests too.';
			return `Run only the failing test: give test_run the location ${at} (project "${only.project}") and no other.${whole}`;
		}
		if (!projects || projects.some((p) => p !== only.project))
			return `Run the failing test only in its project "${only.project}".`;
		return undefined;
	}
	if (tool === 'mcp__playwright-test__test_debug') {
		const test = toolInput(input.test);
		return test.id === only.testId
			? undefined
			: `Debug only the failing test (id ${only.testId}). If its id changed since the run, run it with test_run at ${only.file} (project "${only.project}").`;
	}
	return undefined;
}

/** A tool call's input as Claude Code passes it: JSON whose shape depends on the tool. */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- tool inputs are untyped JSON from the model; each field is checked where it is read
export type ToolInput = Record<string, unknown>;

/** The input of a tool call, or an empty one when it is not an object. */
export function toolInput(value: unknown): ToolInput {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value))
		: {};
}

const text = (input: ToolInput, key: string) =>
	typeof input[key] === 'string' ? input[key] : undefined;

/**
 * Whether the healer may make this tool call. Only the tools its agent file lists are allowed.
 * Reading and searching stay inside the test project's code (never a settings file or a saved
 * session), changes inside sap-tests/tests, sap-tests/helpers and sap-tests/blocks, outside the folders the healer
 * must not touch. `outputDir` holds the results of the test runs it starts, which it may read too.
 * `writes` is the file a change is about to modify.
 */
export function toolDecision(
	tool: string,
	input: ToolInput,
	root: string,
	allowed: ReadonlySet<string>,
	outputDir?: string,
	/** Test code may not run now: code the healer wrote has not been read (healer-review.ts). */
	testCodeBlocked = false,
	/** The only test test_run and test_debug may start; without it, any. */
	only?: OnlyTest
): ToolDecision {
	if (!allowed.has(tool) || DENIED_MCP_TOOLS.has(tool))
		return { allow: false, reason: `${tool} is not one of the tools available here.` };
	if (testCodeBlocked && TEST_CODE_TOOLS.has(tool))
		return {
			allow: false,
			reason:
				'In this app, test code you changed runs only after a person has read it. Do not run tests any more: finish with your report and say that the repair has not been run.'
		};
	if (tool.startsWith('mcp__playwright-test__')) {
		// Saving to or reading from a file through the browser tools passes no check of the paths.
		if (input.filename !== undefined)
			return { allow: false, reason: 'Do not save to files; take the result as the answer.' };
		// A request's headers and body hold the session cookies and, at the sign-in, the password.
		if (
			tool === 'mcp__playwright-test__browser_network_request' &&
			!RESPONSE_PARTS.has(String(input.part))
		)
			return {
				allow: false,
				reason: 'Look at a request only with part "response-headers" or "response-body".'
			};
		const other = only && otherTest(tool, input, only);
		if (other) return { allow: false, reason: other };
		return { allow: true };
	}
	if (READ_TOOLS.has(tool)) {
		const raw = text(input, 'file_path') ?? text(input, 'path');
		if (!raw)
			return {
				allow: false,
				reason: `Give ${tool} a path inside ${READ_DIRS.join(', ')}.`
			};
		// A search pattern must not climb out of the folder it searches.
		for (const key of ['pattern', 'glob']) {
			const value = tool === 'Grep' && key === 'pattern' ? undefined : text(input, key);
			if (value && (value.includes('..') || nodePath.isAbsolute(value)))
				return { allow: false, reason: `The ${key} must stay inside the folder searched.` };
		}
		if (outputDir && insideFolder(raw, root, outputDir))
			// The name as given and as the file system resolves it: neither a link nor another case
			// hides what the file is.
			return tool === 'Read' && !secretPath(nodePath.resolve(root, raw))
				? { allow: true }
				: {
						allow: false,
						reason:
							'In the results of its test runs, read the files the tools name (error-context.md); do not search them.'
					};
		const path = repoPath(root, raw);
		if (!path || secretName(path.rel) || closedPath(path.rel))
			return { allow: false, reason: `${raw} is not something the healer may read.` };
		const ok =
			READ_DIRS.some((d) => inside(path.rel, d)) || (tool === 'Read' && READ_FILES.has(path.rel));
		if (!ok) return { allow: false, reason: `Read only inside ${READ_DIRS.join(', ')}.` };
		// A search of an allowed folder searches the closed folders in it too, once they exist.
		const holds = READ_CLOSED.filter(
			(d) =>
				tool !== 'Read' && inside(d, path.rel.toLowerCase()) && existsSync(nodePath.join(root, d))
		);
		return holds.length > 0
			? {
					allow: false,
					reason: `A search of ${path.rel} would also search ${holds.join(', ')}, which the healer may not read: search a folder inside it, or read its files one by one.`
				}
			: { allow: true };
	}
	if (WRITE_TOOLS.has(tool)) {
		const raw = text(input, 'file_path');
		const path = raw ? repoPath(root, raw) : null;
		if (!raw || !path || secretName(path.rel))
			return { allow: false, reason: 'Change only test files.' };
		if (!WRITE_DIRS.some((d) => inside(path.rel, d)) || !path.rel.endsWith('.ts'))
			return {
				allow: false,
				reason: 'Change only .ts files in sap-tests/tests, sap-tests/helpers and sap-tests/blocks.'
			};
		// Whatever its case: `_AGENTS` is the same folder where the file system ignores case.
		if (WRITE_EXCLUDED.some((d) => inside(path.rel.toLowerCase(), d)))
			return { allow: false, reason: `${path.rel} is not to be touched by the healer.` };
		return { allow: true, writes: path.abs };
	}
	return { allow: false, reason: `${tool} is not available to the healer.` };
}

/** A tool call of the healer, as data for its progress line. Paths are from the repository root. */
export function toolCallOf(tool: string, input: ToolInput, root: string): ToolCall {
	const raw = text(input, 'file_path') ?? text(input, 'path') ?? '';
	const inRepo = raw ? within(root, raw) : null;
	const path = inRepo ? toPosix(nodePath.relative(root, inRepo)) || '.' : raw;
	const name = tool.replace(/^mcp__playwright-test__/, '');
	switch (name) {
		case 'Read':
			return { does: 'reads', subject: path };
		case 'Glob':
		case 'Grep':
		case 'LS':
			return path ? { does: 'searches', subject: path } : { does: 'searches' };
		case 'Edit':
		case 'MultiEdit':
		case 'Write':
			return { does: 'changes', subject: path };
		case 'test_run':
			return { does: 'runsTest' };
		case 'test_debug':
			return { does: 'debugsTest' };
		case 'test_list':
			return { does: 'listsTests' };
		case 'browser_snapshot':
			return { does: 'looksAtPage' };
		case 'browser_wait_for':
			return { does: 'waitsForPage' };
		case 'browser_evaluate':
		case 'browser_run_code_unsafe':
			return { does: 'inspectsPage' };
		case 'browser_generate_locator':
			return { does: 'asksLocator' };
		case 'sap_locator_check':
			return typeof input.controlType === 'string' && input.controlType
				? { does: 'checksLocator', subject: input.controlType.slice(0, 80) }
				: { does: 'checksLocator' };
		case 'browser_console_messages':
			return { does: 'readsConsole' };
		case 'browser_network_requests':
		case 'browser_network_request':
			return { does: 'readsNetwork' };
		default:
			return { does: 'other', subject: name };
	}
}

/** One line of the healer's progress, for a tool call, in English. */
export function describeTool(tool: string, input: ToolInput, root: string): string {
	return toolCallText(toolCallOf(tool, input, root));
}

const CONTEXT = 3;

/**
 * A unified diff of two texts, line by line (longest common subsequence; test files are small).
 * Empty when they are equal. `null` stands for a file that does not exist.
 */
export function unifiedDiff(before: string | null, after: string | null, name: string): string {
	if (before === after) return '';
	const a = before === null ? [] : before.split('\n');
	const b = after === null ? [] : after.split('\n');
	// lcs[i][j]: length of the common subsequence of a[i..] and b[j..].
	const lcs = Array.from({ length: a.length + 1 }, () =>
		Array.from({ length: b.length + 1 }, () => 0)
	);
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			lcs[i]![j] =
				a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
	type Op = { kind: ' ' | '-' | '+'; line: string; ai: number; bi: number };
	const ops: Op[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			ops.push({ kind: ' ', line: a[i]!, ai: i, bi: j });
			i++;
			j++;
		} else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
			// Removed lines before added ones, as git shows them.
			ops.push({ kind: '-', line: a[i]!, ai: i, bi: j });
			i++;
		} else {
			ops.push({ kind: '+', line: b[j]!, ai: i, bi: j });
			j++;
		}
	}
	const out = [
		`--- ${before === null ? '/dev/null' : name}`,
		`+++ ${after === null ? '/dev/null' : name}`
	];
	let k = 0;
	while (k < ops.length) {
		if (ops[k]!.kind === ' ') {
			k++;
			continue;
		}
		// A hunk: from CONTEXT lines before this change to CONTEXT lines after the last change that
		// is less than 2 * CONTEXT unchanged lines away.
		const start = Math.max(0, k - CONTEXT);
		let end = k;
		let quiet = 0;
		for (let m = k; m < ops.length; m++) {
			if (ops[m]!.kind === ' ') {
				quiet++;
				if (quiet > 2 * CONTEXT) break;
			} else {
				quiet = 0;
				end = m;
			}
		}
		const stop = Math.min(ops.length, end + CONTEXT + 1);
		const hunk = ops.slice(start, stop);
		const aLines = hunk.filter((o) => o.kind !== '+').length;
		const bLines = hunk.filter((o) => o.kind !== '-').length;
		const first = hunk[0]!;
		out.push(
			`@@ -${aLines ? first.ai + 1 : first.ai},${aLines} +${bLines ? first.bi + 1 : first.bi},${bLines} @@`
		);
		for (const o of hunk) out.push(o.kind + o.line);
		k = stop;
	}
	return out.join('\n');
}
