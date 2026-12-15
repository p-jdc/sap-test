import {
	chmodSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_ROOT } from './paths.js';
import { formatTest, staticCheck, staticTold, type StaticCheck } from './static-check.js';
import { sessionLineText } from '#lib/shared/session-line.js';

const FILE = 'sap-tests/tests/fiori/order.spec.ts';

const found = (findings: string[]): StaticCheck => ({ checked: true, findings });

/** A test project of its own, so that no file with errors lies in sap-tests while other checks run. */
function project(files: Record<string, string>, bin?: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), 'static-check-'));
	mkdirSync(join(root, 'sap-tests', 'tests'), { recursive: true });
	writeFileSync(
		join(root, 'sap-tests', 'tsconfig.json'),
		JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['tests'] })
	);
	for (const [name, code] of Object.entries(files)) writeFileSync(join(root, name), code);
	if (bin) {
		// Stand-ins for the tools, to see how an answer that cannot be read is taken.
		mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true });
		for (const [name, script] of Object.entries(bin)) {
			const file = join(root, 'node_modules', '.bin', name);
			writeFileSync(file, `#!/bin/sh\n${script}\n`);
			chmodSync(file, 0o755);
		}
	} else symlinkSync(join(APP_ROOT, 'node_modules'), join(root, 'node_modules'));
	return root;
}

describe('staticCheck with the real tools', () => {
	let root: string;
	beforeAll(() => {
		root = project({
			'sap-tests/tests/wrong.spec.ts': 'export const n: number = "one";\ndebugger;\n',
			'sap-tests/tests/other.spec.ts': 'export const s: string = 2;\n',
			'sap-tests/tests/right.spec.ts': 'export const n: number = 1;\n'
		});
	});
	afterAll(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it("names the type errors and the linter's findings of the file, not of others", async () => {
		expect(await staticCheck(root, 'sap-tests/tests/wrong.spec.ts')).toEqual({
			checked: true,
			findings: [
				expect.stringMatching(
					/^sap-tests\/tests\/wrong\.spec\.ts\(1,14\): error TS2322/
				) as unknown,
				expect.stringMatching(/^sap-tests\/tests\/wrong\.spec\.ts:2:1: .*no-debugger/) as unknown
			]
		});
	}, 60_000);

	it('finds nothing in a file without errors, while another file has some', async () => {
		expect(await staticCheck(root, 'sap-tests/tests/right.spec.ts')).toEqual({
			checked: true,
			findings: []
		});
	}, 60_000);
});

describe('staticCheck when the tools give no answer', () => {
	const roots: string[] = [];
	const make = (bin?: Record<string, string>) => {
		const root = project({ 'sap-tests/tests/a.spec.ts': 'export {};\n' }, bin);
		roots.push(root);
		return root;
	};
	afterAll(() => {
		for (const root of roots) rmSync(root, { recursive: true, force: true });
	});

	it('is unchecked without the tools (a server without the development packages)', async () => {
		const root = mkdtempSync(join(tmpdir(), 'static-check-'));
		roots.push(root);
		const check = await staticCheck(root, 'sap-tests/tests/a.spec.ts');
		expect(check).toEqual({
			checked: false,
			why: expect.stringMatching(/^The type check did not run/) as unknown
		});
	});

	it('is unchecked when the type check fails without naming an error', async () => {
		const root = make({ tsc: 'echo "cannot read tsconfig" >&2; exit 2', oxlint: 'exit 0' });
		expect(await staticCheck(root, 'sap-tests/tests/a.spec.ts')).toEqual({
			checked: false,
			why: 'The type check ended with 2: cannot read tsconfig'
		});
	});

	it('is unchecked when the linter fails without a finding of the file', async () => {
		const root = make({ tsc: 'exit 0', oxlint: 'echo "Failed to parse config" >&2; exit 1' });
		expect(await staticCheck(root, 'sap-tests/tests/a.spec.ts')).toEqual({
			checked: false,
			why: 'The linter ended with 1: Failed to parse config'
		});
	});

	it('is unchecked when a tool takes too long', async () => {
		const root = make({ tsc: 'exec sleep 5', oxlint: 'exit 0' });
		expect(await staticCheck(root, 'sap-tests/tests/a.spec.ts', { limit: 200 })).toEqual({
			checked: false,
			why: 'The type check did not run: stopped after 0.2 s'
		});
	});

	it('is unchecked when the session stops', async () => {
		const root = make({ tsc: 'exec sleep 5', oxlint: 'exec sleep 5' });
		const abort = new AbortController();
		setTimeout(() => {
			abort.abort();
		}, 100);
		const started = Date.now();
		const check = await staticCheck(root, 'sap-tests/tests/a.spec.ts', { signal: abort.signal });
		expect(check.checked).toBe(false);
		expect(Date.now() - started).toBeLessThan(4000);
	});
});

describe('formatTest', () => {
	const TEST = 'sap-tests/tests/order.spec.ts';
	/** As the generator writes a test, against the rules of the repository's formatter. */
	const UNFORMATTED =
		'import { test, expect } from \'../sap-plugin\';\n\ntest("order", async ({ page }) => {\n  await expect(page.getByText("989,00 EUR")).toBeVisible({ timeout: 5000, });\n});\n';
	const roots: string[] = [];
	/** A project with the real formatter and the repository's settings for it, holding `code`. */
	function withFormatter(code: string): string {
		const root = project({ [TEST]: code });
		copyFileSync(join(APP_ROOT, '.oxfmtrc.json'), join(root, '.oxfmtrc.json'));
		roots.push(root);
		return root;
	}
	const holds = (root: string) => readFileSync(join(root, TEST), 'utf8');
	afterAll(() => {
		for (const root of roots) rmSync(root, { recursive: true, force: true });
	});

	it('formats a test as `bun run format` does', async () => {
		const root = withFormatter(UNFORMATTED);
		expect(await formatTest(root, TEST)).toBe(true);
		expect(holds(root)).toBe(
			"import { test, expect } from '../sap-plugin';\n\ntest('order', async ({ page }) => {\n\tawait expect(page.getByText('989,00 EUR')).toBeVisible({ timeout: 5000 });\n});\n"
		);
		// Formatted already: nothing to write.
		expect(await formatTest(root, TEST)).toBe(false);
	}, 60_000);

	it('leaves code it cannot parse as it is, for the type check to name', async () => {
		const root = withFormatter('test("order", async ({ page }) => {\n');
		expect(await formatTest(root, TEST)).toBe(false);
		expect(holds(root)).toBe('test("order", async ({ page }) => {\n');
	}, 60_000);

	it('changes nothing without the formatter, or for a file that is not there', async () => {
		const root = project({ [TEST]: UNFORMATTED }, {});
		roots.push(root);
		expect(await formatTest(root, TEST)).toBe(false);
		expect(holds(root)).toBe(UNFORMATTED);
		expect(await formatTest(root, 'sap-tests/tests/gone.spec.ts')).toBe(false);
	});

	it('keeps what the generator wrote while the formatter worked', async () => {
		// A stand-in that formats slowly: the file is written again before its answer comes.
		const root = project(
			{ [TEST]: UNFORMATTED },
			{ oxfmt: `cat >/dev/null\nprintf 'written again' > ${TEST}\nprintf 'formatted'` }
		);
		roots.push(root);
		expect(await formatTest(root, TEST)).toBe(false);
		expect(holds(root)).toBe('written again');
	});
});

describe('staticTold', () => {
	it('tells the generator when nothing was found', () => {
		expect(staticTold(FILE, found([]), true)).toEqual({
			line: { kind: 'staticClean', file: FILE },
			tell: `The type check and the linter found nothing in ${FILE}.`
		});
	});

	it('lists the findings and asks for a correction before the run', () => {
		const told = staticTold(FILE, found([`${FILE}(3,1): error TS2322: x`]), true);
		expect(sessionLineText(told.line)).toBe(
			`  ${FILE}: the type check and the linter found 1 problem`
		);
		expect(sessionLineText(told.line, 'de')).toBe(
			`  ${FILE}: Typprüfung und Linter haben 1 Problem gefunden`
		);
		expect(told.tell).toBe(
			[
				`The type check (tsc) and the linter (oxlint, with the rules for SAP tests) found 1 problem in ${FILE}:`,
				`- ${FILE}(3,1): error TS2322: x`,
				'Correct it by writing the whole file again, before you run it, without removing or weakening an assertion.'
			].join('\n')
		);
	});

	it('says that the lines are those of the formatted file when the app formatted it', () => {
		const told = staticTold(FILE, found([`${FILE}(27,1): error TS2322: x`]), true, true);
		expect(told.tell.split('\n').at(-2)).toBe(
			`The app formatted ${FILE} after your write, so the lines and columns are those of the file as it is now, not of the text you wrote: read it before you write it again.`
		);
		// Nothing found: no line to look for.
		expect(staticTold(FILE, found([]), true, true).tell).not.toContain('formatted');
	});

	it('asks for no run where the generator cannot run its tests', () => {
		const told = staticTold(FILE, found(['a', 'b']), false);
		expect(told.tell).toContain(
			'Correct them by writing the whole file again, without removing or weakening an assertion.'
		);
	});

	it('passes on at most 20 findings, each cut to 400 characters, and counts the rest', () => {
		const many = Array.from({ length: 23 }, (_, i) => `${FILE}:${i + 1}:1: ${'x'.repeat(500)}`);
		const lines = staticTold(FILE, found(many), true).tell.split('\n');
		expect(lines.filter((line) => line.startsWith(`- ${FILE}`))).toHaveLength(20);
		expect(lines[1]).toHaveLength(2 + 400 + 1);
		expect(lines).toContain('- and 3 more');
	});

	it('tells the generator when the file could not be checked', () => {
		expect(staticTold(FILE, { checked: false, why: 'The linter ended with 1' }, true)).toEqual({
			line: { kind: 'staticSkipped', file: FILE, why: 'The linter ended with 1' },
			tell: `The app could not type-check and lint ${FILE}: The linter ended with 1.`
		});
	});
});
