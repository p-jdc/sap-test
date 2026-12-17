// The marker of a test that must never run on a protected landscape (systems.json, a target with
// `protected`): it posts what cannot be reversed, closes a period or changes data in bulk. Set as a
// Playwright tag on the test or its describe block, `{ tag: '@destructive' }`, or in its title.
// playwright.config.ts leaves such tests out of a run on a protected landscape; the Test Lab app
// reads the tag from the file as written (spec-parser.ts) and names them. No imports: the app
// imports this file.

export const DESTRUCTIVE_TAG = '@destructive';

/**
 * Matches the tag in the text Playwright's grep sees (the title path and the tags, joined by
 * spaces): the tag on its own, not `@destructive-check`.
 */
export const DESTRUCTIVE = new RegExp(`${DESTRUCTIVE_TAG}(?:\\s|$)`);
