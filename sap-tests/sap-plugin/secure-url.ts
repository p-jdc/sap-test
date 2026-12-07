// Where a password may go: over https, or over http only to this computer (a local mock or
// stand-in). Over http to any other host it would cross the network unencrypted. The test app's
// Settings page applies the same rule (app/src/lib/server/origin.ts); this one also covers values
// from .env.

/** A host on this computer: localhost, a name under .localhost, or a loopback address. */
export function isLoopback(hostname: string): boolean {
	const name = hostname.replaceAll(/^\[|\]$/g, '').toLowerCase();
	return (
		name === 'localhost' ||
		name.endsWith('.localhost') ||
		name === '::1' ||
		/^127(?:\.\d{1,3}){3}$/.test(name)
	);
}

/**
 * True for an http:// URL to another computer: no password may be sent there. Also true for text
 * that is no URL at all: what cannot be checked is not trusted.
 */
export function isInsecureHttp(url: string): boolean {
	if (!URL.canParse(url)) return true;
	const { protocol, hostname } = new URL(url);
	return protocol === 'http:' && !isLoopback(hostname);
}
