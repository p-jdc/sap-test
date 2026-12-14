import { beforeEach, vi } from 'vitest';
import { forgetProcessState } from '#lib/server/process-state.js';
import type { SecretStore } from '#lib/server/secret-store.js';

// The server tests run on Bun, like the app, where Bun.secrets is the real credential store of
// this computer (the macOS Keychain). No test reads or writes it: the store is empty and cannot be
// written. secret-store.test.ts tests the real module with stand-ins for Bun's API.
vi.mock('#lib/server/secret-store.js', () => ({
	keychain: (): SecretStore => ({
		get: () => Promise.resolve(null),
		set: () => Promise.reject(new Error('No credential store in tests.')),
		delete: () => Promise.reject(new Error('No credential store in tests.')),
		available: () => Promise.resolve(false)
	})
}));

// The stand-ins for Playwright's and the recorder's CLI (runner.test.ts, recorder.test.ts) are told
// what to do through these variables, which the app hands to a child process only when named here
// (childEnv in node-cli.ts).
process.env.TEST_APP_CHILD_ENV = 'FAKE_RUN,FAKE_RECORDER';

// What the server keeps for the process (process-state.ts) outlives vi.resetModules, by design: each
// test starts without the sessions and runs of the one before.
beforeEach(() => {
	forgetProcessState();
});
