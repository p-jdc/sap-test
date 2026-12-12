import { texts } from './i18n/catalogue.js';
import type { Lang } from './i18n/lang.js';

type Refusal = keyof ReturnType<typeof texts>['signin']['refused'];

/**
 * The refusals a person can meet when signing in or creating a passkey, by the codes Better Auth's
 * passkey client gives them: its own (`@better-auth/passkey`) and SimpleWebAuthn's, which it passes
 * on. A code that is not here (the app set up wrongly, an unknown error) keeps the library's
 * English message.
 */
const REFUSALS = new Map<string, Refusal>([
	// The browser's dialog was closed or ran out of time.
	['AUTH_CANCELLED', 'cancelled'],
	['REGISTRATION_CANCELLED', 'cancelled'],
	['ERROR_CEREMONY_ABORTED', 'cancelled'],
	['ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY', 'cancelled'],
	['PREVIOUSLY_REGISTERED', 'previouslyRegistered'],
	['ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED', 'previouslyRegistered'],
	['PASSKEY_NOT_FOUND', 'unknownPasskey'],
	['AUTHENTICATION_FAILED', 'notChecked'],
	['CHALLENGE_NOT_FOUND', 'tooLong'],
	['FAILED_TO_VERIFY_REGISTRATION', 'notCreated'],
	['UNABLE_TO_CREATE_SESSION', 'noSession'],
	['YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY', 'notAllowed']
]);

/** Why signing in or creating a passkey did not work, in the person's language where it can be. */
export function signInErrorText(error: { code?: string; message?: string }, lang: Lang): string {
	const t = texts(lang).signin;
	// Better Auth's own refusal of a blocked person; auth.ts words it the same.
	if (error.code === 'BANNED_USER') return t.banned;
	const refusal = error.code === undefined ? undefined : REFUSALS.get(error.code);
	if (refusal) return t.refused[refusal];
	return error.message ?? t.failed;
}
