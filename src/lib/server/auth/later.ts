import type { ActivityEvent } from '#lib/shared/activity.js';
import { authMode } from './policy.js';

// What the app does later in a person's name, outside any request: a start that waited in the
// workflows' queue. Nobody is asking then, so who it was is kept with the work and checked here.

/** Whether this person is still an admin who can sign in; anyone is with sign-in off. */
export async function adminStill(userId?: string): Promise<boolean> {
	if (authMode() === 'off') return true;
	if (!userId) return false;
	const { signIn } = await import('./auth.js');
	return (await signIn()).store
		.people()
		.some((person) => person.id === userId && person.role === 'admin' && !person.blocked);
}

/**
 * Whether the person who asked for something that happens later can still sign in, admin or not;
 * always with sign-in off. A run that waited in the queue starts for them only then.
 */
export async function personStill(userId?: string): Promise<boolean> {
	if (authMode() === 'off') return true;
	if (!userId) return false;
	const { signIn } = await import('./auth.js');
	return (await signIn()).store.people().some((person) => person.id === userId && !person.blocked);
}

/** Notes in the activity log what the app did for a person, with sign-in on. */
export async function recordFor(who: { id: string; name: string } | null, what: ActivityEvent) {
	if (authMode() === 'off') return;
	const { signIn } = await import('./auth.js');
	(await signIn()).store.record(who, what);
}
