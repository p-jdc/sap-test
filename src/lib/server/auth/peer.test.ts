import { getIP } from '@better-auth/core/utils/ip';
import { describe, expect, it } from 'vitest';
import { clientIpHeaders, PEER_HEADER, withPeer } from './peer.js';

/** The address Better Auth counts the request by, with the headers the app tells it to read. */
function counted(request: Request, configured?: string): string | null {
	return getIP(request, {
		advanced: { ipAddress: { ipAddressHeaders: clientIpHeaders(configured) } }
	});
}

function signInCall(headers: Record<string, string> = {}): Request {
	return new Request('https://lab.example/api/auth/passkey/verify-authentication', {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body: '{"response":1}'
	});
}

describe('the client address for the sign-in rate limit', () => {
	it('is the address of the connection, so each client has a limit of its own', () => {
		const one = withPeer(signInCall(), () => '203.0.113.7');
		const other = withPeer(signInCall(), () => '203.0.113.8');
		expect(counted(one)).toBe('203.0.113.7');
		expect(counted(other)).toBe('203.0.113.8');
	});

	it('is never what the client wrote into the header itself', () => {
		const forged = signInCall({ [PEER_HEADER]: '198.51.100.1', 'x-forwarded-for': '198.51.100.2' });
		expect(counted(withPeer(forged, () => '203.0.113.7'))).toBe('203.0.113.7');
	});

	it('drops the header of the client when the connection has no address', () => {
		const forged = signInCall({ [PEER_HEADER]: '198.51.100.1' });
		const sent = withPeer(forged, () => {
			throw new Error('no address');
		});
		expect(sent.headers.has(PEER_HEADER)).toBe(false);
		expect(withPeer(forged, () => ' ').headers.has(PEER_HEADER)).toBe(false);
		expect(withPeer(forged, () => '1.1.1.1, 2.2.2.2').headers.has(PEER_HEADER)).toBe(false);
	});

	it('keeps the rest of the request', async () => {
		const sent = withPeer(signInCall({ cookie: 'a=b' }), () => '203.0.113.7');
		expect(sent.method).toBe('POST');
		expect(sent.url).toBe('https://lab.example/api/auth/passkey/verify-authentication');
		expect(sent.headers.get('cookie')).toBe('a=b');
		expect(await sent.text()).toBe('{"response":1}');
	});

	it('leaves the request alone with a header the proxy sets, and reads only that one', () => {
		const request = signInCall({ 'x-real-ip': '203.0.113.9', [PEER_HEADER]: '198.51.100.1' });
		const sent = withPeer(request, () => '10.0.0.1', 'x-real-ip');
		expect(sent).toBe(request);
		expect(counted(sent, 'x-real-ip')).toBe('203.0.113.9');
	});
});
