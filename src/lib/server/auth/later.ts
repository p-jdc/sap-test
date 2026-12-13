import type { ActivityEvent } from '#lib/shared/activity.js';
import { authMode } from './policy.js';

// What the app does later in a person's name, outside any request: a start that waited in the
// workflows' queue. Nobody is asking then, so who it was is kept with the work and checked here.

/** Whether this person is still an admin who can sign in; anyone is with sign-in off. */
export async function adminStill(userId: string | undefined): Promise<boolean> {
	if (authMode() === 'off') return true;
	if (!userId) return false;
	const { signIn } = await import('./auth.js');
	return (await signIn()).store
		.people()
		.some((person) => person.id === userId && person.role === 'admin' && !person.blocked);
}

/** Notes in the activity log what the app did for a person, with sign-in on. */
export async function recordFor(who: { id: string; name: string } | null, what: ActivityEvent) {
	if (authMode() === 'off') return;
	const { signIn } = await import('./auth.js');
	(await signIn()).store.record(who, what);
}
