// Runs in Playwright's main process before the first worker starts (playwright.config.ts,
// `globalSetup`): from here on the systems' passwords are held by the main process, and the
// workers' environment has none (sign-in-broker.ts).
import { startBroker } from './sign-in-broker';
import { signInSystems } from './systems';

export default function globalSetup(): Promise<() => Promise<void>> {
	return startBroker(signInSystems());
}
