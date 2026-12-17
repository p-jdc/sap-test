// Test users per role (systems.json, "users"; README, "Test users per role"). The sign-in setup
// signs in each user of a system that is set up and saves its session beside the system's own;
// a test that names a role starts with the session of a user that has it (`test.use({ user })`)
// or opens a page as another one (`userPage`). No test types a password.
import { hasSession, signInFailure } from './session';
import { isHeld } from './sign-in-broker';
import type { SignInSystem, SystemUser } from './systems-schema';

/**
 * Which test user to run as: one with the role, or with `without` one that lacks it. With
 * `language`, one that signs in with that language (systems.json, a user's "language"); without
 * it, one that has none, so a test that does not ask for a language never gets one. With `id`,
 * the user of that id in systems.json, whatever its roles and language: for a test that goes
 * through every user, such as the smoke test of each one's sign-in.
 */
export type UserChoice = { role: string; without?: boolean; language?: string } | { id: string };

/** The test user a page runs as. */
export type TestUser = {
	id: string;
	roles: string[];
	/** The user name from its setting, for checks like "locked by user …". */
	name: string;
	/** The language it signed in with, when systems.json gives it one. */
	language?: string;
};

/** The saved session of a test user: beside the system's own, named by both (session.ts). */
export const userSessionKey = (system: string, user: string) => `${system}.${user}`;

/** Where a user's sign-in stands in this run: signed in, failed with a reason, or neither. */
export type UserStatus = { signedIn: boolean; failure?: string };

/** The settings a user's sign-in needs: the system's address and the user's own two. */
export const userSettings = (system: Pick<SignInSystem, 'env'>, user: SystemUser): string[] => [
	system.env.url,
	user.env.user,
	user.env.password
];

/**
 * Whether a user is set up: all its settings have a value, a password also when the test run
 * holds it (sign-in-broker.ts). The sign-in setup signs in only these.
 */
export const userSetUp = (
	system: Pick<SignInSystem, 'env'>,
	user: SystemUser,
	env: NodeJS.ProcessEnv = process.env
): boolean => userSettings(system, user).every((name) => env[name] || isHeld(name, env));

// A user that is not set up has no sign-in this run: a session or note an earlier run left counts
// for nothing.
const savedStatus = (system: Pick<SignInSystem, 'id' | 'env'>, user: SystemUser): UserStatus => {
	if (!userSetUp(system, user)) return { signedIn: false };
	const key = userSessionKey(system.id, user.id);
	const failure = signInFailure(key);
	return { signedIn: hasSession(key), ...(failure ? { failure } : {}) };
};

/** The choice in words, as messages name it: `with the role "sales"`, `with the id "sales-1"`. */
export function describeChoice(choice: UserChoice): string {
	if ('id' in choice) return `with the id "${choice.id}"`;
	const { role, without, language } = choice;
	return `${without ? `without the role "${role}"` : `with the role "${role}"`}${language ? ` and the language ${language}` : ''}`;
}

/** Whether `user` is one the choice asks for. */
const fits = (user: SystemUser, choice: UserChoice) =>
	'id' in choice
		? user.id === choice.id
		: user.roles.includes(choice.role) !== (choice.without ?? false) &&
			user.language === choice.language;

export type Chosen = { user: SystemUser } | { skip: string } | { fail: string };

/**
 * A signed-in user of the system that matches the choice and is not in `exclude`. With several,
 * `spread` picks one (a worker's index), so tests side by side use different users. Fails when
 * systems.json declares no such user, or every one's sign-in failed; skips when none is set up.
 */
export function chooseUser(
	system: Pick<SignInSystem, 'id' | 'title' | 'env' | 'users'>,
	choice: UserChoice,
	{
		exclude = [],
		spread = 0,
		status = (user: SystemUser) => savedStatus(system, user)
	}: { exclude?: string[]; spread?: number; status?: (user: SystemUser) => UserStatus } = {}
): Chosen {
	const declared = (system.users ?? []).filter(
		(user) => fits(user, choice) && !exclude.includes(user.id)
	);
	if (declared.length === 0)
		return {
			fail: `systems.json declares no user of "${system.id}" ${describeChoice(choice)}${exclude.length > 0 ? ` besides ${exclude.join(', ')}` : ''}: add one to the system's "users" (README, "Test users per role")`
		};
	const states = declared.map((user) => ({ user, ...status(user) }));
	const signedIn = states.filter((s) => s.signedIn);
	if (signedIn.length > 0) return { user: signedIn[Math.abs(spread) % signedIn.length].user };
	const failed = states.filter((s) => s.failure);
	if (failed.length > 0)
		return {
			fail: `no user ${describeChoice(choice)} is signed in to ${system.title}: ${failed.map((s) => `the sign-in of ${s.user.id} failed (${s.failure})`).join('; ')}`
		};
	const settings = declared.map((u) => `${u.env.user} and ${u.env.password}`).join(', or ');
	return {
		skip: `no user ${describeChoice(choice)} is set up for ${system.title}: set ${settings} on the Settings page or in sap-tests/.env`
	};
}

/** What a test sees of a user: never the password. */
export const testUser = (user: SystemUser): TestUser => ({
	id: user.id,
	roles: [...user.roles],
	name: process.env[user.env.user] ?? '',
	...(user.language ? { language: user.language } : {})
});
