import { command, getRequestEvent, query } from '$app/server';
import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { currentUser, requireAdmin } from '#lib/server/auth/access.js';
import { authMode } from '#lib/server/auth/policy.js';
import { inviteRefusal } from '#lib/server/auth/rules.js';
import { LANGUAGES } from '#lib/shared/i18n/lang.js';
import { defaultTechnical } from '#lib/shared/person-view.js';
import { requestLang } from '#lib/server/request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/** Bun's SQLite and Better Auth, loaded only with sign-in on. */
async function signedIn() {
	if (authMode() === 'off') error(400, texts(requestLang()).server.auth.signInOff);
	const { signIn } = await import('#lib/server/auth/auth.js');
	return signIn();
}

/** The admin plugin's endpoints, as the admin asking: it checks their permissions again. */
const asMe = () => ({ headers: getRequestEvent().request.headers });

/** An admin plugin refusal (blocking yourself, the last admin) as a message for the page. */
async function adminCall<T>(call: () => Promise<T>): Promise<T> {
	try {
		return await call();
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		return error(400, message);
	}
}

/**
 * One change to people at a time. The last-admin rule (rules.ts) is checked before the change is
 * written, with awaits in between; in turn, two admins cannot both pass it and take each other's
 * role. Better Auth's admin endpoints are refused when asked directly, so every change comes here.
 */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const mine = turn.then(work, work);
	turn = mine.catch(() => null);
	return mine;
}

/**
 * Who is signed in, or none with sign-in off. `technical` is the person's choice of "Technical
 * details", or what their role starts with; `language` the language they chose, or null when they
 * never chose. Both are null with sign-in off, where the browser keeps them.
 */
export const getMe = query(async () => {
	const user = currentUser() ?? null;
	if (authMode() === 'off' || !user)
		return { auth: authMode() !== 'off', user, technical: null, language: null, target: null };
	const { store } = await signedIn();
	return {
		auth: true,
		user,
		technical: store.technical(user.id) ?? defaultTechnical(user.role),
		language: store.language(user.id) ?? null,
		target: store.target(user.id) ?? null
	};
});

/** Keeps the signed-in person's choice of "Technical details", so another browser shows it too. */
export const setMyTechnical = command(z.boolean(), async (technical) => {
	const user = currentUser();
	// With sign-in off there is no person to keep it for; the browser does.
	if (authMode() === 'off' || !user) return;
	(await signedIn()).store.setTechnical(user.id, technical);
	await getMe().refresh();
});

/** Keeps the signed-in person's choice of language, so another browser shows it too. */
export const setMyLanguage = command(z.enum(LANGUAGES), async (language) => {
	const user = currentUser();
	if (authMode() === 'off' || !user) return;
	(await signedIn()).store.setLanguage(user.id, language);
	await getMe().refresh();
});

/** Keeps the landscape the signed-in person chose to run on, so another browser starts with it. */
export const setMyTarget = command(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), async (target) => {
	const user = currentUser();
	if (authMode() === 'off' || !user) return;
	(await signedIn()).store.setTarget(user.id, target);
	await getMe().refresh();
});

export const getPeople = query(async () => {
	requireAdmin();
	if (authMode() === 'off') return [];
	return (await signedIn()).store.people();
});

export const getActivity = query(async () => {
	requireAdmin();
	if (authMode() === 'off') return [];
	return (await signedIn()).store.activity(requestLang());
});

/** The invite links that still work. */
export const getInvites = query(async () => {
	requireAdmin();
	if (authMode() === 'off') return [];
	return (await signedIn()).store.invites();
});

/** An invite link for one passkey; the token is shown once and only its hash is kept. */
export const createInvite = command(
	z.object({ name: z.string().trim().min(1).max(80), role: z.enum(['admin', 'member']) }),
	async ({ name, role }) => {
		requireAdmin();
		const { store, auth } = await signedIn();
		// An admin invite is a way to a new admin account, so it needs a fresh sign-in (rules.ts).
		const session = role === 'admin' ? await auth.api.getSession(asMe()) : null;
		const age = session ? Date.now() - new Date(session.session.createdAt).getTime() : null;
		const refused = inviteRefusal(role, age);
		if (refused) error(403, refused);
		const me = currentUser() ?? null;
		const invite = store.createInvite(name, role, me?.id ?? null);
		store.record(me, { key: 'invited', name, role });
		await Promise.all([getInvites().refresh(), getActivity().refresh()]);
		return invite;
	}
);

/** Ends an invite nobody has used: its link stops working. */
export const revokeInvite = command(
	z.object({ id: z.string().regex(/^[0-9a-f]{64}$/) }),
	async ({ id }) => {
		requireAdmin();
		const { store } = await signedIn();
		const invite = store.revokeInvite(id);
		if (!invite) {
			// The list this admin sees is out of date: bring it up to date with the refusal.
			await getInvites().refresh();
			error(404, texts(requestLang()).server.auth.inviteGone);
		}
		store.record(currentUser() ?? null, {
			key: 'inviteRevoked',
			name: invite.name,
			role: invite.role
		});
		await Promise.all([getInvites().refresh(), getActivity().refresh()]);
	}
);

const target = z.object({ id: z.string().min(1) });

function personNamed(people: { id: string; name: string }[], id: string): string {
	const person = people.find((p) => p.id === id);
	if (!person) error(404, texts(requestLang()).server.auth.noPerson);
	return person.name;
}

/**
 * Notes the change. With `invitesOf`, also ends the unused invites that person made: someone who
 * is removed, blocked or no admin any more must not come back through a link they kept.
 */
async function changed(
	change: 'madeAdmin' | 'madeMember' | 'blocked' | 'unblocked' | 'removed',
	name: string,
	invitesOf?: string
) {
	const { store } = await signedIn();
	const revoked = invitesOf ? store.revokeInvitesBy(invitesOf) : 0;
	store.record(currentUser() ?? null, { key: 'personChanged', change, name, revoked });
	await Promise.all([getPeople().refresh(), getInvites().refresh(), getActivity().refresh()]);
}

export const setPersonRole = command(
	target.extend({ role: z.enum(['admin', 'member']) }),
	async ({ id, role }) => {
		requireAdmin();
		const { auth, store } = await signedIn();
		const name = personNamed(store.people(), id);
		await inTurn(() =>
			adminCall(() => auth.api.setRole({ body: { userId: id, role }, ...asMe() }))
		);
		await changed(
			role === 'admin' ? 'madeAdmin' : 'madeMember',
			name,
			role === 'admin' ? undefined : id
		);
	}
);

/** Blocks a person: their sessions end, and they cannot sign in until unblocked. */
export const blockPerson = command(
	target.extend({ blocked: z.boolean() }),
	async ({ id, blocked }) => {
		requireAdmin();
		const { auth, store } = await signedIn();
		const name = personNamed(store.people(), id);
		await inTurn(() =>
			adminCall(() =>
				blocked
					? auth.api.banUser({ body: { userId: id }, ...asMe() })
					: auth.api.unbanUser({ body: { userId: id }, ...asMe() })
			)
		);
		await changed(blocked ? 'blocked' : 'unblocked', name, blocked ? id : undefined);
	}
);

/** Removes a person. Nobody removes themselves (the admin plugin refuses). */
export const removePerson = command(target, async ({ id }) => {
	requireAdmin();
	const { auth, store } = await signedIn();
	const name = personNamed(store.people(), id);
	// Their sessions and passkeys go with them (the schema deletes them in cascade).
	await inTurn(() => adminCall(() => auth.api.removeUser({ body: { userId: id }, ...asMe() })));
	await changed('removed', name, id);
});
