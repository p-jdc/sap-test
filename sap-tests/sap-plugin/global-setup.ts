// Runs in Playwright's main process before the first worker starts (playwright.config.ts,
// `globalSetup`): from here on the systems' passwords are held by the main process, and the
// workers' environment has none (sign-in-broker.ts): each system's own user and its further users.
import { randomUUID } from 'node:crypto';
import { RUN } from './session';
import { startBroker } from './sign-in-broker';
import { signInSystems } from './systems';
import { signInAccounts } from './systems-schema';

export default function globalSetup(): Promise<() => Promise<void>> {
	// The workers inherit it: the sign-out ends only the session this run saved (session.ts).
	process.env[RUN] ??= randomUUID();
	return startBroker(signInAccounts(signInSystems()));
}
