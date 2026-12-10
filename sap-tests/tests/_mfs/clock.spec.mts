// KI-generiert, geprüft von: <Name>
// The virtual clock and the in-memory network (mfs/clock.mts, mfs/network.mts) that the emulator and scenario
// tests run on: time moves only when told to, and what one timer sets off has happened before the next runs.
import { test, expect } from '../../sap-plugin';
import { VirtualClock } from '../../mfs/clock.mts';
import { MemoryNetwork, type Connection } from '../../mfs/network.mts';

const text = (connection: Connection) => {
	let received = '';
	connection.setEncoding('latin1').on('data', (chunk: string) => {
		received += chunk;
	});
	return () => received;
};

test('timers run in the order they come due, and time stands still in between', async () => {
	const clock = new VirtualClock(1000);
	const ran: string[] = [];
	const note = (name: string) => () => ran.push(`${name}@${clock.now() - 1000}`);
	clock.setTimeout(note('late'), 500);
	clock.setTimeout(note('early'), 100);
	clock.setTimeout(note('same moment, set later'), 100);
	const cancelled = clock.setTimeout(note('cancelled'), 200);
	const every = clock.setInterval(note('every'), 200);
	clock.clear(cancelled);
	clock.clear(undefined);

	expect(ran).toEqual([]);
	await clock.advance(450);
	expect(ran).toEqual(['early@100', 'same moment, set later@100', 'every@200', 'every@400']);
	expect(clock.now()).toBe(1450);
	clock.clear(every);
	await clock.advance(1000);
	expect(ran.at(-1)).toBe('late@500');
	expect(ran).toHaveLength(5);
});

test('a timer set by a timer runs at its own time, also within the same advance', async () => {
	const clock = new VirtualClock(0);
	const ran: number[] = [];
	clock.setTimeout(() => {
		ran.push(clock.now());
		clock.setTimeout(() => ran.push(clock.now()), 50);
	}, 100);

	await clock.advance(200);
	expect(ran).toEqual([100, 150]);
});

test('until and during move time as far as needed, and say when that is not enough', async () => {
	const clock = new VirtualClock(0);
	let count = 0;
	clock.setInterval(() => count++, 100);

	await clock.until(() => count === 3);
	expect(clock.now()).toBe(300);
	await expect(clock.until(() => count === 1000, 1000)).rejects.toThrow('not reached within 1 s');

	const answer = new Promise<string>((resolve) => {
		clock.setTimeout(() => resolve('done'), 5000);
	});
	expect(await clock.during(answer)).toBe('done');
	const failing = new Promise<string>((_, reject) => {
		clock.setTimeout(() => reject(new Error('went wrong')), 100);
	});
	await expect(clock.during(failing)).rejects.toThrow('went wrong');

	const idle = new VirtualClock(0);
	await expect(idle.until(() => false)).rejects.toThrow('no timer is left');
});

test('in memory, what one end writes reaches the other, and closing one end closes both', async () => {
	const clock = new VirtualClock(0);
	const network = new MemoryNetwork();
	const accepted: Connection[] = [];
	const listener = await network.listen(0, '127.0.0.1', (connection) => accepted.push(connection));
	const here = await network.connect(listener.port, '127.0.0.1');
	const there = accepted[0];
	if (!there) throw new Error('nothing was accepted');
	const heardHere = text(here);
	const heardThere = text(there);

	// Not inside the write itself: the other end hears of it afterwards, like on a socket.
	here.write('one');
	expect(heardThere()).toBe('');
	there.write('two');
	await clock.advance(0);
	expect(heardThere()).toBe('one');
	expect(heardHere()).toBe('two');

	here.destroy();
	await clock.advance(0);
	expect(there.destroyed).toBe(true);
});

test('in memory, a port is taken once, and nothing connects where nothing listens', async () => {
	const network = new MemoryNetwork();
	const listener = await network.listen(4711, '127.0.0.1', () => undefined);
	await expect(network.listen(4711, '127.0.0.1', () => undefined)).rejects.toThrow('EADDRINUSE');
	await listener.close();
	await expect(network.connect(4711, '127.0.0.1')).rejects.toThrow('ECONNREFUSED');
	expect((await network.listen(0, '127.0.0.1', () => undefined)).port).not.toBe(
		(await network.listen(0, '127.0.0.1', () => undefined)).port
	);
});
