import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

/** The longest line handed out, in characters. What follows up to the next newline is dropped. */
const MAX_LINE = 8_000_000;

/**
 * Turns a stream of text chunks into whole lines. A chunk can end in the middle of a line, so the
 * rest is kept until the next chunk; `flush` hands out a last line that has no newline. Output
 * without a newline must not grow the buffer without limit: a line is cut at `maxLine` characters
 * and the rest of it is dropped.
 */
export function lineSplitter(onLine: (line: string) => void, maxLine = MAX_LINE) {
	let buffer = '';
	/** The line in progress was already handed out, cut: skip up to its newline. */
	let skipping = false;
	return {
		push(chunk: string) {
			let rest = chunk;
			if (skipping) {
				const end = rest.indexOf('\n');
				if (end === -1) return;
				rest = rest.slice(end + 1);
				skipping = false;
			}
			const lines = (buffer + rest).split('\n');
			buffer = lines.pop() ?? '';
			for (const line of lines) onLine(line.length > maxLine ? line.slice(0, maxLine) : line);
			if (buffer.length > maxLine) {
				onLine(buffer.slice(0, maxLine));
				buffer = '';
				skipping = true;
			}
		},
		flush() {
			if (buffer) onLine(buffer);
			buffer = '';
			skipping = false;
		}
	};
}

/** Starts a line of which tailLines read only the end. */
export const CUT_LINE = '… (line cut) ';

/**
 * The last `count` lines of a text file, read from its end: at most `maxBytes` are read, however
 * large the file is. A line cut off by that limit is left out, unless it is the only one with
 * text: then its end is kept, marked with CUT_LINE.
 */
export function tailLines(path: string, count: number, maxBytes = 1_000_000): string[] {
	let fd: number;
	try {
		fd = openSync(path, 'r');
	} catch {
		return [];
	}
	try {
		const { size } = fstatSync(fd);
		const length = Math.min(size, maxBytes);
		const bytes = Buffer.alloc(length);
		let read = 0;
		while (read < length) {
			const n = readSync(fd, bytes, read, length - read, size - length + read);
			if (n === 0) break;
			read += n;
		}
		const lines = bytes.subarray(0, read).toString('utf8').split('\n');
		// The read started inside a line (and maybe inside a character).
		if (length < size) {
			const cut = lines.shift() ?? '';
			// A character the read started inside decodes to U+FFFD: those go.
			if (!lines.some((line) => line !== '')) lines.unshift(CUT_LINE + cut.replace(/^\uFFFD+/, ''));
		}
		return lines.slice(-count);
	} finally {
		closeSync(fd);
	}
}
