import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { APP_ROOT, TESTS_DIR, within } from './paths.js';

/**
 * The comment AI-written tests carry for the person who read them (sap-tests/CLAUDE.md), while it
 * still waits for a name: `<Name>` as the agents write it, or nothing.
 */
const UNSIGNED = /^([ \t]*\/\/[ \t]*KI-generiert,[ \t]*geprüft von:)[ \t]*(?:<name>[ \t]*)?$/im;

/**
 * A name as it may stand in a line comment: letters, digits, spaces and the marks names use. Nothing
 * that could end the comment or the line.
 */
export function commentName(name: string): string {
	return name
		.replaceAll(/[^\p{L}\p{M}\p{N} .,'-]/gu, ' ')
		.replaceAll(/\s+/g, ' ')
		.trim()
		.slice(0, 80);
}

/** The source with the reviewer's name in the comment, or null when it has none to fill. */
export function signedSource(source: string, name: string): string | null {
	const clean = commentName(name);
	if (!clean || !UNSIGNED.test(source)) return null;
	return source.replace(UNSIGNED, (_, head: string) => `${head} ${clean}`);
}

/** A file the app signed: its absolute path, and what it held before and holds now. */
export type Signed = { abs: string; before: string; after: string };

/**
 * After a person read AI-written tests and ran or kept them: their name goes into the comment of
 * each file (relative to the repository root, under sap-tests/tests). The app writes it, so
 * nobody edits a file for it; committing it stays for a person who works with the repository.
 * Written whole or not at all: a run may be loading the file. Returns the files it signed.
 */
export function signReviewed(files: readonly string[], name: string): Signed[] {
	const signedFiles: Signed[] = [];
	for (const file of files) {
		const abs = resolve(APP_ROOT, file);
		if (!within(TESTS_DIR, relative(TESTS_DIR, abs)) || !existsSync(abs)) continue;
		try {
			const before = readFileSync(abs, 'utf8');
			const signed = signedSource(before, name);
			if (signed === null) continue;
			const temp = `${abs}.${process.pid}.signing`;
			writeFileSync(temp, signed);
			renameSync(temp, abs);
			signedFiles.push({ abs, before, after: signed });
		} catch {
			// The name is a courtesy: the review counts without it.
		}
	}
	return signedFiles;
}
