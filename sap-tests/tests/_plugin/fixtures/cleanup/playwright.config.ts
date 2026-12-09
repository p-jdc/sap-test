// For tests/_plugin/cleanup.spec.ts only: runs cleanup.run.ts in a Playwright run of its own. The
// file does not end in .spec.ts, so the project's own runs never pick it up.
import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: '.',
	testMatch: '*.run.ts',
	workers: 1,
	retries: 0,
	use: { browserName: 'chromium', headless: true }
});
