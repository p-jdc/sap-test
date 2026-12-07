import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CUT_LINE, lineSplitter, tailLines } from './lines.js';

function collect(maxLine?: number) {
	const lines: string[] = [];
	const s = lineSplitter((l) => {
		lines.push(l);
	}, maxLine);
	return { lines, s };
}

describe('lineSplitter', () => {
	test('joins a line that arrives in two chunks', () => {
		const { lines, s } = collect();
		s.push('first\nsec');
		expect(lines).toEqual(['first']);
		s.push('ond\n');
		expect(lines).toEqual(['first', 'second']);
	});

	test('flush hands out a last line without a newline, once', () => {
		const { lines, s } = collect();
		s.push('done\n1 passed');
		s.flush();
		s.flush();
		expect(lines).toEqual(['done', '1 passed']);
	});

	test('output without a newline is cut, not kept: the buffer stays small', () => {
		const { lines, s } = collect(10);
		for (let i = 0; i < 1000; i++) s.push('abcdefgh');
		// Handed out once, cut at the limit; the other 7990 characters are dropped.
		expect(lines).toEqual(['abcdefghab']);
		s.push('tail\nnext\n');
		expect(lines).toEqual(['abcdefghab', 'next']);
	});

	test('a long line inside one chunk is cut too', () => {
		const { lines, s } = collect(4);
		s.push('123456789\nok\n');
		expect(lines).toEqual(['1234', 'ok']);
	});
});

describe('tailLines', () => {
	const dir = mkdtempSync(join(tmpdir(), 'lines-'));

	test('the last lines of a small file, as splitting the whole text gives them', () => {
		const file = join(dir, 'small.log');
		writeFileSync(file, 'a\nb\nc\n');
		expect(tailLines(file, 2)).toEqual(['c', '']);
		expect(tailLines(file, 400)).toEqual(['a', 'b', 'c', '']);
	});

	test('reads only the end of a large file and drops the line it started in', () => {
		const file = join(dir, 'large.log');
		writeFileSync(file, 'x'.repeat(5000) + '\nä-line\nlast\n');
		expect(tailLines(file, 400, 20)).toEqual(['ä-line', 'last', '']);
		// The limit falls into the middle of "ä": no broken character comes out.
		expect(tailLines(file, 400, 12)).toEqual(['last', '']);
	});

	test('a file whose only line is longer than the limit keeps its end, marked as cut', () => {
		const file = join(dir, 'one-line.log');
		writeFileSync(file, 'x'.repeat(5000) + 'the end\n');
		expect(tailLines(file, 400, 8)).toEqual([CUT_LINE + 'the end', '']);
		// Not when whole lines follow the cut one.
		writeFileSync(file, 'x'.repeat(5000) + '\nwhole\n');
		expect(tailLines(file, 400, 8)).toEqual(['whole', '']);
	});

	test('a missing file has no lines', () => {
		expect(tailLines(join(dir, 'none.log'), 5)).toEqual([]);
	});
});
