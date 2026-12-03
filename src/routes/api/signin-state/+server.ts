import { authMode } from '#lib/server/auth/policy.js';
import type { RequestHandler } from './$types';

type Tokens = { setup?: unknown; invite?: unknown; recover?: unknown };

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/**
 * What the sign-in page shows: whether sign-in is on, whether the first admin is still missing,
 * whether a setup or recovery link is valid (24 random bytes: not guessable), and the name an
 * invite link was made for. Public, so it says no more than that.
 */
async function signInState(signedIn: boolean, tokens: Tokens): Promise<Response> {
	if (authMode() === 'off') return Response.json({ on: false });
	const { signIn } = await import('#lib/server/auth/auth.js');
	const { store, setupValid } = await signIn();
	const invite = text(tokens.invite);
	const setup = text(tokens.setup);
	const recover = text(tokens.recover);
	return Response.json({
		on: true,
		signedIn,
		needsSetup: store.userCount() === 0,
		setup: setup ? setupValid(setup) : false,
		recover: recover ? store.recoveryValid(recover) : false,
		invite: invite ? (store.invite(invite)?.name ?? null) : null
	});
}

/** Without a link's tokens. Here they are never read from the address, which access logs keep. */
export const GET: RequestHandler = ({ locals }) => signInState(!!locals.user, {});

/** With the tokens of a sign-in link, in the body: `{ setup, invite, recover }`. */
export const POST: RequestHandler = async ({ request, locals }) => {
	let tokens: Tokens = {};
	try {
		const body: unknown = await request.json();
		if (body && typeof body === 'object') tokens = body;
	} catch {
		// No tokens then.
	}
	return signInState(!!locals.user, tokens);
};
