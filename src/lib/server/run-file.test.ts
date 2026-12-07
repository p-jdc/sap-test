import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { healerFileRefused, runFile } from './run-file.js';

const ID = '20260101-120000-ab12';

function runs(): string {
	const dir = mkdtempSync(join(tmpdir(), 'run-file-'));
	for (const folder of ['report/trace', 'report/data', 'results/a'])
		mkdirSync(join(dir, ID, folder), { recursive: true });
	for (const file of [
		'report/index.html',
		'report/trace/index.html',
		'report/trace/sw.bundle.js',
		'report/data/abc.html',
		'results/a/page.svg'
	])
		writeFileSync(join(dir, ID, file), 'x');
	writeFileSync(join(dir, 'secret.txt'), 'secret');
	return dir;
}

test("the report and its trace viewer are the app's own pages", () => {
	const dir = runs();
	expect(runFile(dir, ID, '')).toMatchObject({ own: true });
	expect(runFile(dir, ID, 'report')).toMatchObject({ own: true });
	expect(runFile(dir, ID, 'report/trace')).toMatchObject({ own: true });
	expect(runFile(dir, ID, 'report/trace/sw.bundle.js')).toMatchObject({ own: true });
});

test('what a test wrote is not, an HTML attachment in the report included', () => {
	const dir = runs();
	expect(runFile(dir, ID, 'report/data/abc.html')).toMatchObject({ own: false });
	expect(runFile(dir, ID, 'results/a/page.svg')).toMatchObject({ own: false });
});

test('only a run id names a run, and the path stays in its folder', () => {
	const dir = runs();
	for (const id of ['.', '..', 'x', `${ID}x`]) expect(runFile(dir, id, 'secret.txt')).toBeNull();
	expect(runFile(dir, ID, '../secret.txt')).toBeNull();
	expect(runFile(dir, ID, 'report/missing.html')).toBeNull();
});

test('a link a test left in the run folder does not lead out of it', () => {
	const dir = runs();
	symlinkSync(join(dir, 'secret.txt'), join(dir, ID, 'results/a/link.txt'));
	symlinkSync(dir, join(dir, ID, 'results/up'));
	expect(runFile(dir, ID, 'results/a/link.txt')).toBeNull();
	expect(runFile(dir, ID, 'results/up/secret.txt')).toBeNull();
});

test("a link to a test's file under the name of the report is still the test's file", () => {
	const dir = runs();
	symlinkSync(join(dir, ID, 'report/data/abc.html'), join(dir, ID, 'report/trace/evil.html'));
	expect(runFile(dir, ID, 'report/trace/evil.html')).toMatchObject({ own: false });
});

test("the healer's folder is refused to who is no admin, in any spelling of the path", () => {
	for (const path of [
		'healer/abc123-def456.json',
		'healer',
		'Healer/abc.json',
		'HEALER/abc.json',
		'report/../healer/abc.json',
		'report/../Healer/abc.json',
		'./healer/abc.json',
		'//healer/abc.json',
		'report/data/../../healer/abc.json',
		'../healer/abc.json',
		// As the router hands over %2e%2e, %2F and %5C: decoded.
		decodeURIComponent('report/%2e%2e/healer/abc.json'),
		decodeURIComponent('report%2F..%2Fhealer%2Fabc.json'),
		decodeURIComponent('report%5C..%5Chealer%5Cabc.json')
	]) {
		expect({ path, refused: healerFileRefused(path, false) }).toEqual({ path, refused: true });
		expect({ path, refused: healerFileRefused(path, true) }).toEqual({ path, refused: false });
	}
});

test("other files of a run are not taken for the healer's", () => {
	for (const path of [
		'',
		'report/index.html',
		'report/healer/abc.json',
		'healer.json',
		'healers/abc.json',
		'healer/../report/index.html',
		'test-results/healer/trace.zip'
	])
		expect({ path, refused: healerFileRefused(path, false) }).toEqual({ path, refused: false });
});
