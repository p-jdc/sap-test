import { lookup } from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';

/**
 * A forward proxy on this computer that reaches only the hosts of one planner session. The
 * planner's browser sends every request through it (the seed tests set it as the context's proxy),
 * so the limit also holds where Playwright's request routing does not look: the target of a
 * redirect, a service worker, a WebSocket. A request to another host or port, this computer and
 * the network the app runs in included, gets 403 and no connection is made.
 *
 * Each host's name is resolved once, when the session starts, and every connection goes to that
 * address: a name that later answers with another address (of this computer, of the app's
 * network) changes nothing. An address on this computer or in the app's network is reached only
 * where the caller allows it (`mayBeInternal`).
 *
 * It connects straight to the host: an application reachable only through a company proxy
 * (HTTPS_PROXY) cannot be planned from the app.
 */
export type HostProxy = {
	url: string;
	close: () => void;
	/** The hosts whose name had no address at the start: the proxy refuses them. */
	unresolved: string[];
	/**
	 * The hosts whose address lies on this computer or in the network the app runs in, and that the
	 * session may not reach there (`mayBeInternal`): the proxy refuses them.
	 */
	internal: string[];
};

/** Where an address lies when it is not one of the public internet. */
export type InternalKind = 'loopback' | 'link-local' | 'private';

/** The four numbers of an IPv4 address. */
const octets = (address: string) => address.split('.').map(Number);

function internalV4(address: string): InternalKind | null {
	const [a = 0, b = 0] = octets(address);
	// 0.0.0.0/8 reaches this computer on most systems.
	if (a === 127 || a === 0) return 'loopback';
	// With the metadata service of a cloud (169.254.169.254).
	if (a === 169 && b === 254) return 'link-local';
	if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
	// Carrier-grade NAT, which cluster networks use too.
	if (a === 100 && b >= 64 && b <= 127) return 'private';
	return null;
}

/**
 * Whether an IP address lies on this computer (loopback), on the link (link-local, where a cloud's
 * metadata service answers) or in a private network, or null for a public one. An IPv6 address
 * that holds an IPv4 one (`::ffff:10.0.0.1`, `64:ff9b::…`) counts as that one.
 */
export function internalKind(address: string): InternalKind | null {
	const ip = hostName(address);
	if (net.isIPv4(ip)) return internalV4(ip);
	if (!net.isIPv6(ip)) return null;
	const mapped = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
	if (mapped) return internalV4(mapped[1]!);
	const mappedHex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
	if (mappedHex) {
		const high = Number.parseInt(mappedHex[1]!, 16);
		const low = Number.parseInt(mappedHex[2]!, 16);
		return internalV4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
	}
	if (/^(0{0,4}:){1,7}0{0,3}[01]$/.test(ip) || ip === '::') return 'loopback';
	const first = Number.parseInt(ip.split(':')[0] || '0', 16);
	if ((first & 0xffc0) === 0xfe80) return 'link-local';
	// Unique local addresses, and the site-local ones they replaced.
	if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfec0) return 'private';
	return null;
}

/**
 * Whether a session may reach the endpoint `at` (`host:port`) at an address of that kind. The
 * default allows every endpoint: the caller decides (planner-rules.ts, internalHosts). It is asked
 * per endpoint, not per host: a host named for one port is not open on its other ports.
 */
export type MayBeInternal = (at: string, kind: InternalKind) => boolean;

/** Finds the address of a host name; the default asks the system, IPv4 first. */
export type Resolve = (host: string) => Promise<string>;

const systemResolve: Resolve = async (host) => {
	const found = await lookup(host, { all: true });
	const first = found.find((a) => a.family === 4) ?? found[0];
	if (!first) throw new Error(`${host} has no address.`);
	return first.address;
};

/** A host name as the proxy compares it: lower case, an IPv6 address without its brackets. */
const hostName = (host: string) => host.toLowerCase().replaceAll(/^\[|\]$/g, '');

/** `host:port` as the proxy's list holds it. */
export const endpoint = (host: string, port: number) => `${hostName(host)}:${port}`;

/**
 * The endpoint of a web address: its host with the port of its scheme when it names none, or null
 * for anything but http(s).
 */
export function endpointOf(address?: string): string | null {
	try {
		const url = new URL(address ?? '');
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		return endpoint(url.hostname, Number(url.port || (url.protocol === 'https:' ? 443 : 80)));
	} catch {
		return null;
	}
}

/** The host of an endpoint (`host:port`). */
const hostOfEndpoint = (e: string) => e.slice(0, e.lastIndexOf(':'));

const REFUSED = 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';

/** `host:port` of a CONNECT request (`[address]:port` for IPv6), or null when it is not one. */
function authority(value = ''): { host: string; port: number } | null {
	const match = /^(\[[0-9a-f:.]+\]|[^:/@\s]+):(\d{1,5})$/i.exec(value);
	return match ? { host: match[1]!, port: Number(match[2]) } : null;
}

/**
 * Starts the proxy on a free port of 127.0.0.1. `endpoints` are the `host:port` it may connect to
 * (see `endpoint`). A host whose name has no address is not reachable in this session.
 */
export async function startHostProxy(
	endpoints: ReadonlySet<string>,
	resolve: Resolve = systemResolve,
	mayBeInternal: MayBeInternal = () => true
): Promise<HostProxy> {
	// Once per host, now: what a name answers later does not matter.
	const pinned = new Map<string, string>();
	const unresolved: string[] = [];
	const internal = new Set<string>();
	/** The endpoints the proxy connects to: those of `endpoints` it may reach where they lie. */
	const reachable = new Set<string>();
	await Promise.all(
		[...new Set([...endpoints].map((e) => hostOfEndpoint(e)))].map(async (host) => {
			const address = net.isIP(host) ? host : await resolve(host).catch(() => null);
			if (!address || !net.isIP(address)) {
				unresolved.push(host);
				return;
			}
			pinned.set(host, address);
			// Checked on the address the connections go to, not on the name: a name anyone can
			// register may answer with an address of this computer or of the app's network.
			const kind = internalKind(address);
			for (const at of endpoints) {
				if (hostOfEndpoint(at) !== host) continue;
				if (kind && !mayBeInternal(at, kind)) internal.add(host);
				else reachable.add(at);
			}
		})
	);
	/** The address to connect to, or null when the proxy must not or cannot. */
	const target = (host: string, port: number) =>
		reachable.has(endpoint(host, port)) ? (pinned.get(hostName(host)) ?? null) : null;

	const open = new Set<net.Socket>();
	/** The requests to hosts over plain http that are under way. */
	const forwarded = new Set<http.ClientRequest>();
	const track = (socket: net.Socket) => {
		open.add(socket);
		socket.once('close', () => {
			open.delete(socket);
		});
		socket.on('error', () => {
			socket.destroy();
		});
	};

	// Plain http: the browser sends the whole address in the request line.
	const server = http.createServer((request, response) => {
		let url: URL;
		try {
			url = new URL(request.url ?? '');
		} catch {
			response.writeHead(400).end();
			return;
		}
		const port = Number(url.port || 80);
		const address = url.protocol === 'http:' ? target(url.hostname, port) : null;
		if (!address) {
			response.writeHead(403).end();
			return;
		}
		// The Host header keeps the name; the connection goes to the pinned address.
		const headers = Object.fromEntries(
			Object.entries(request.headers).filter(([name]) => !name.startsWith('proxy-'))
		);
		const upstream = http.request(
			{ host: address, port, method: request.method, path: url.pathname + url.search, headers },
			(answer) => {
				// A host that drops the connection in the middle of its answer.
				answer.on('error', () => {
					response.destroy();
				});
				response.writeHead(answer.statusCode ?? 502, answer.headers);
				answer.pipe(response);
			}
		);
		forwarded.add(upstream);
		upstream.on('error', () => {
			if (response.headersSent) response.destroy();
			else response.writeHead(502).end();
		});
		upstream.once('close', () => {
			forwarded.delete(upstream);
		});
		// The browser gave up, or the session ended: the connection to the host goes too.
		response.once('close', () => {
			upstream.destroy();
		});
		request.pipe(upstream);
	});

	// https and WebSockets: a tunnel to the host, which the browser encrypts itself.
	server.on('connect', (request, client: net.Socket, head: Buffer) => {
		track(client);
		const to = authority(request.url);
		const address = to ? target(to.host, to.port) : null;
		if (!to || !address) {
			client.end(REFUSED);
			return;
		}
		const upstream = net.connect(to.port, address, () => {
			client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
			upstream.write(head);
			upstream.pipe(client);
			client.pipe(upstream);
		});
		track(upstream);
		upstream.once('error', () => {
			client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
		});
		upstream.once('close', () => {
			client.destroy();
		});
		client.once('close', () => {
			upstream.destroy();
		});
	});
	server.on('connection', track);

	await new Promise<void>((resolveListen, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', resolveListen);
	});
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('The proxy has no port.');
	return {
		url: `http://127.0.0.1:${address.port}`,
		close: () => {
			server.close();
			for (const socket of open) socket.destroy();
			for (const request of forwarded) request.destroy();
		},
		unresolved,
		internal: [...internal]
	};
}
