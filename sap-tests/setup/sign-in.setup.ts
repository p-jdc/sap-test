// Signs in once per run to each system of systems.json and saves the session its tests start
// with. Each system's sign-in project (playwright.config.ts) runs only that system's sign-in, picked
// by its tag, and runs without a trace: the password typed here must not end up in one (see
// sap-plugin/session.ts). This is also the only place that gets a password: the test workers'
// environment has none (sap-plugin/sign-in-broker.ts).
import {
	test as setup,
	clearSession,
	saveSession,
	signIn,
	signingIn,
	signInSystems,
	signInTag
} from '../sap-plugin';
import { isHeld, signInPassword } from '../sap-plugin/sign-in-broker';
import { noteSignInFailure } from '../sap-plugin/session';
import { userSessionKey } from '../sap-plugin/users';
import { targetProblem, targetWarning } from '../sap-plugin/target';
import { requireEnv } from '../helpers/env';

// Also here, not only in the config: an option set in a test file wins over `--trace on` on the
// command line, which would otherwise record the password.
setup.use({ trace: 'off', video: 'off' });

for (const system of signInSystems()) {
	setup(`sign in to ${system.title}`, { tag: signInTag(system) }, async ({ page }) => {
		// Before anything can fail or skip, so no older session is left for the tests.
		clearSession(system.id);
		requireEnv(system.env.url, system.env.user, system.env.password);
		// Before the password is even asked for: the address must be one the tests may run on.
		const address = process.env[system.env.url];
		const problem = targetProblem(system, address);
		if (problem) throw new Error(problem);
		const warning = targetWarning(system, address);
		if (warning) {
			console.warn(warning);
			setup.info().annotations.push({ type: 'warning', description: warning });
		}
		const password = await signInPassword(system);
		await signingIn(page, () => signIn(page, system, password));
		await saveSession(page, system.id);
	});

	// The system's test users (systems.json, "users"; sap-plugin/users.ts), each in a browser of its
	// own. One that is not set up is skipped. One whose sign-in fails does not stop the run: the
	// note of why fails only the tests that need that user.
	for (const user of system.users ?? []) {
		setup(
			`sign in to ${system.title} as ${user.id}`,
			{ tag: signInTag(system) },
			async ({ page }) => {
				const key = userSessionKey(system.id, user.id);
				clearSession(key);
				// The system's address too: without it the system's own sign-in is skipped, and so is this.
				const settings = [system.env.url, user.env.user, user.env.password];
				const missing = settings.filter((name) => !process.env[name] && !isHeld(name));
				setup.skip(missing.length > 0, `${user.id} is not set up: ${missing.join(', ')}`);
				// The system's address was checked by its own sign-in, which runs in this project too; again
				// here, as this one may run first.
				const problem = targetProblem(system, process.env[system.env.url]);
				if (problem) throw new Error(problem);
				try {
					const password = await signInPassword(user);
					await signingIn(page, () => signIn(page, system, password, user.env));
					await saveSession(page, key);
				} catch (error) {
					const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
					noteSignInFailure(key, reason);
					console.warn(`Sign-in to ${system.title} as ${user.id} failed: ${reason}`);
					setup.info().annotations.push({ type: 'warning', description: `${user.id}: ${reason}` });
				}
			}
		);
	}
}
