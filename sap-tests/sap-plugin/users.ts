// Test users per role (systems.json, "users"; README, "Test users per role"). The sign-in setup
// signs in each user of a system that is set up and saves its session beside the system's own;
// a test that names a role starts with the session of a user that has it (`test.use({ user })`)
// or opens a page as another one (`userPage`). No test types a password.
import { hasSession, signInFailure } from './session';
import type { SignInSystem, SystemUser } from './systems-schema';

/** Which test user to run as: one with the role, or with `without` one that lacks it. */
export type UserChoice = { role: string; without?: boolean };

/** The test user a page runs as. */
export type TestUser = {
	id: string;
	roles: string[];
	/** The user name from its setting, for checks like "locked by user …". */
	name: string;
};

/** The saved session of a test user: beside the system's own, named by both (session.ts). */
export const userSessionKey = (system: string, user: string) => `${system}.${user}`;

/** Where a user's sign-in stands in this run: signed in, failed with a reason, or neither. */
export type UserStatus = { signedIn: boolean; failure?: string };

const savedStatus = (system: string, user: string): UserStatus => {
	const key = userSessionKey(system, user);
	const failure = signInFailure(key);
	return { signedIn: hasSession(key), ...(failure ? { failure } : {}) };
};

const described = ({ role, without }: UserChoice) =>
	without ? `without the role "${role}"` : `with the role "${role}"`;

export type Chosen = { user: SystemUser } | { skip: string } | { fail: string };

/**
 * A signed-in user of the system that matches the choice and is not in `exclude`. With several,
 * `spread` picks one (a worker's index), so tests side by side use different users. Fails when
 * systems.json declares no such user, or every one's sign-in failed; skips when none is set up.
 */
export function chooseUser(
	system: Pick<SignInSystem, 'id' | 'title' | 'users'>,
	choice: UserChoice,
	{
		exclude = [],
		spread = 0,
		status = (user: SystemUser) => savedStatus(system.id, user.id)
	}: { exclude?: string[]; spread?: number; status?: (user: SystemUser) => UserStatus } = {}
): Chosen {
	const declared = (system.users ?? []).filter(
		(user) =>
			user.roles.includes(choice.role) !== (choice.without ?? false) && !exclude.includes(user.id)
	);
	if (declared.length === 0)
		return {
			fail: `systems.json declares no user of "${system.id}" ${described(choice)}${exclude.length > 0 ? ` besides ${exclude.join(', ')}` : ''}: add one to the system's "users" (README, "Test users per role")`
		};
	const states = declared.map((user) => ({ user, ...status(user) }));
	const signedIn = states.filter((s) => s.signedIn);
	if (signedIn.length > 0) return { user: signedIn[Math.abs(spread) % signedIn.length].user };
	const failed = states.filter((s) => s.failure);
	if (failed.length > 0)
		return {
			fail: `no user ${described(choice)} is signed in to ${system.title}: ${failed.map((s) => `the sign-in of ${s.user.id} failed (${s.failure})`).join('; ')}`
		};
	const settings = declared.map((u) => `${u.env.user} and ${u.env.password}`).join(', or ');
	return {
		skip: `no user ${described(choice)} is set up for ${system.title}: set ${settings} on the Settings page or in sap-tests/.env`
	};
}

/** What a test sees of a user: never the password. */
export const testUser = (user: SystemUser): TestUser => ({
	id: user.id,
	roles: [...user.roles],
	name: process.env[user.env.user] ?? ''
});
