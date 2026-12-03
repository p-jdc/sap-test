// Runs in Playwright's main process before the first worker starts (playwright.config.ts,
// `globalSetup`): from here on the systems' passwords are held by the main process, and the
// workers' environment has none (sign-in-broker.ts).
import { randomUUID } from 'node:crypto';
import { RUN } from './session';
import { startBroker } from './sign-in-broker';
import { signInSystems } from './systems';

export default function globalSetup(): Promise<() => Promise<void>> {
	// The workers inherit it: the sign-out ends only the session this run saved (session.ts).
	process.env[RUN] ??= randomUUID();
	return startBroker(signInSystems());
}
