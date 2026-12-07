// How the Mock PLC's channels are connected: over TCP, as EWM connects to a PLC, or in memory for tests on the
// virtual clock (clock.mts). In memory, what one side writes has arrived at the other before the next timer
// runs; over TCP that is up to the operating system.
import { connect, createServer } from 'node:net';
import { Duplex } from 'node:stream';

/** One end of a connection: a TCP socket, or its in-memory stand-in. */
export interface Connection extends Duplex {
	/** The address of the other side; an in-memory connection has none. */
	remoteAddress?: string;
	setKeepAlive?(enable: boolean, initialDelay: number): unknown;
}

export interface Listener {
	readonly port: number;
	close(): Promise<void>;
}

export interface Network {
	/** Port 0: any free port. */
	listen(
		port: number,
		host: string,
		onConnection: (connection: Connection) => void
	): Promise<Listener>;
	/** Rejects when nothing listens there. */
	connect(port: number, host: string): Promise<Connection>;
}

export const tcpNetwork: Network = {
	async listen(port, host, onConnection) {
		const server = createServer(onConnection);
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject);
			server.listen(port, host, () => resolve());
		});
		const address = server.address();
		return {
			port: typeof address === 'object' && address ? address.port : port,
			close: () => new Promise<void>((resolve) => server.close(() => resolve()))
		};
	},
	connect(port, host) {
		return new Promise<Connection>((resolve, reject) => {
			const socket = connect(port, host, () => {
				socket.off('error', reject);
				resolve(socket);
			});
			socket.once('error', reject);
		});
	}
};

/** One end of an in-memory connection. Closing either end closes the other, as a TCP connection does. */
class MemoryEnd extends Duplex {
	peer: MemoryEnd | undefined;

	override _read(): void {
		// Data is pushed by the other end as it is written.
	}

	override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
		// Never inside the sender's own write: like a socket, the other end hears of it afterwards. Otherwise an
		// answer could come back before the sender has finished sending.
		const peer = this.peer;
		process.nextTick(() => {
			if (peer && !peer.destroyed) peer.push(chunk);
		});
		done();
	}

	override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
		const peer = this.peer;
		this.peer = undefined;
		if (peer && !peer.destroyed) process.nextTick(() => peer.destroy());
		done(error);
	}
}

/** Connections inside this process. Ports are only names here: nothing is opened on the computer. */
export class MemoryNetwork implements Network {
	#listeners = new Map<number, (connection: Connection) => void>();
	#nextPort = 40_000;

	listen(
		port: number,
		_host: string,
		onConnection: (connection: Connection) => void
	): Promise<Listener> {
		const taken = port === 0 ? this.#nextPort++ : port;
		if (this.#listeners.has(taken))
			return Promise.reject(new Error(`listen EADDRINUSE: port ${taken} is in use`));
		this.#listeners.set(taken, onConnection);
		return Promise.resolve({
			port: taken,
			close: () => {
				this.#listeners.delete(taken);
				return Promise.resolve();
			}
		});
	}

	connect(port: number, _host?: string): Promise<Connection> {
		const onConnection = this.#listeners.get(port);
		if (!onConnection)
			return Promise.reject(new Error(`connect ECONNREFUSED: nothing listens on port ${port}`));
		const here = new MemoryEnd();
		const there = new MemoryEnd();
		here.peer = there;
		there.peer = here;
		onConnection(there);
		return Promise.resolve(here);
	}
}
