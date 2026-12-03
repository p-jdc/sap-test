// Ends, after the tests of a system that signs in with the SAP login, the session they ran with,
// and deletes the saved session. Each such system's sign-in project names this as its teardown
// (playwright.config.ts), so it runs once the last test that depends on the sign-in is done. A
// trace of a failed test holds the session's cookies; signed out, they open nothing.
// Systems with a login page of their own (Ariba, an identity service) keep their saved session:
// they have no address in common that ends it, and the app's recorder starts from it.
import { test as teardown, removeSession, signInSystems, signOut, signOutTag } from '../sap-plugin';

// Like the sign-in: this browser holds the session, and no trace or video may record it.
teardown.use({ trace: 'off', video: 'off', screenshot: 'off' });

for (const system of signInSystems().filter((s) => s.signIn.method === 'sapLogin')) {
	teardown(`sign out of ${system.title}`, { tag: signOutTag(system) }, async ({ page }) => {
		try {
			await signOut(page, system);
		} catch (error) {
			// The tests are done and their result stands; a system that cannot be reached now ends the
			// session by its own time limit.
			console.warn(
				`Could not sign out of ${system.title}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
			);
		} finally {
			removeSession(system.id);
		}
	});
}
