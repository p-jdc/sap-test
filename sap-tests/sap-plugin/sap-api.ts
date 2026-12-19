// The SAP system the OData clients call, from SAP_API_*. Kept apart from odata.ts, which builds
// on Playwright's `test`, so a command outside a test run (tools/leftovers.ts) checks the system
// the same way the tests do.
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { isInsecureHttp } from './secure-url';
import { signInSystems } from './systems';
import { apiTarget } from './target';

let warned = false;

/**
 * SAP_API_URL with SAP_API_USERNAME / SAP_API_PASSWORD (basic authentication) and optionally
 * SAP_CLIENT; without one of the three, no destination and the names of the missing ones.
 * Deliberately no fallback to SAP_URL: API calls write data, and a missing variable must not send
 * them, or the UI user's password, to another system. When systems.json names where the tests may
 * run (`target`), SAP_API_URL must be on one of those hosts and SAP_CLIENT that system's client.
 */
export function sapApiDestination(env: NodeJS.ProcessEnv = process.env): {
	destination?: HttpDestination;
	missing: string[];
} {
	const { SAP_API_URL: url, SAP_API_USERNAME: username, SAP_API_PASSWORD: password } = env;
	const missing = [
		!url && 'SAP_API_URL',
		!username && 'SAP_API_USERNAME',
		!password && 'SAP_API_PASSWORD'
	].filter((name): name is string => !!name);
	if (!url || !username || !password) return { missing };
	// Basic authentication sends the password with every request.
	if (isInsecureHttp(url))
		throw new Error(
			'SAP_API_URL must start with https://: over http:// the password would cross the network unencrypted.'
		);
	const target = apiTarget(signInSystems(), url, env.SAP_CLIENT || undefined);
	if (target.problem) throw new Error(target.problem);
	if (target.warning && !warned) {
		warned = true;
		console.warn(target.warning);
	}
	return {
		missing,
		destination: {
			url,
			username,
			password,
			authentication: 'BasicAuthentication',
			sapClient: target.client
		}
	};
}
