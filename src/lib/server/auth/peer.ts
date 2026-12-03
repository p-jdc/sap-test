// The client address Better Auth counts its rate limit by. Better Auth reads it from a request
// header only. With a header the reverse proxy is known to set (TEST_APP_CLIENT_IP_HEADER), that
// one is read. Without, the app writes the address of the connection itself into a header of its
// own before the request reaches Better Auth, so each client has its own limit and none can use
// up the sign-in limit of all the others. Nothing a client sends in that header survives.

/** The app's own header; a client's copy is always replaced or removed. */
export const PEER_HEADER = 'x-test-app-peer';

/** The headers Better Auth reads the client address from (`advanced.ipAddress.ipAddressHeaders`). */
export function clientIpHeaders(configured?: string): string[] {
	return configured ? [configured] : [PEER_HEADER];
}

/**
 * The request as Better Auth gets it: with the connection's address in the app's header, or
 * without that header when the address is not known. With a configured proxy header the request
 * stays as it is, because the app's header is not read then.
 */
export function withPeer(request: Request, address: () => string, configured?: string): Request {
	if (configured) return request;
	const headers = new Headers(request.headers);
	headers.delete(PEER_HEADER);
	try {
		const peer = address().trim();
		// One address only: Better Auth takes a list as a proxy chain and trusts none of it.
		if (peer && !peer.includes(',')) headers.set(PEER_HEADER, peer);
	} catch {
		// No address (a prerendered or internal request): the shared limit applies.
	}
	return new Request(request, { headers });
}
