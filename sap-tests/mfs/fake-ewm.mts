// A stand-in for EWM, so the emulator can run and be tested without an SAP system. It does what EWM's MFS does
// in the simplest form: connects to each PLC channel, reacts to identification results, finds a bin, sends one
// warehouse task per stage between communication points (like layout-oriented storage control) and moves on when
// the PLC confirms. Real EWM replaces it; nothing here is meant to imitate EWM's Customizing or strategies.
import {
	Channel,
	type ChannelFaults,
	type ChannelTiming,
	type LogEntry,
	type Unacknowledged
} from './channel.mts';
import { realClock, type Clock, type Timer } from './clock.mts';
import { tcpNetwork, type Connection, type Network } from './network.mts';
import { craneBins, deviceFor, type LoadedSetup, type StackerCraneDef } from './setup.mts';
import { fromWire, toWire, type Fields, type Telegram } from './telegram.mts';

export type EwmHuStatus =
	| 'routing'
	| 'stored'
	| 'in-clearing'
	| 'at-pick-point'
	| 'shipped'
	| 'error';

export interface EwmTask {
	tanum: string;
	hu: string;
	src: string;
	dst: string;
	plc: string;
	status: 'open' | 'confirmed' | 'failed';
	result?: string;
	/** Sent with sendTask: not part of an HU's route, so its result doesn't change the HU. */
	raw?: boolean;
	/** Confirmations that came after the task was closed: ignored, as EWM does not confirm a task twice. */
	lateConfirmations?: number;
}

export interface EwmHu {
	/** The HU ident, or NOREAD-<n> for an HU the identification point couldn't read. */
	hu: string;
	status: EwmHuStatus;
	location: string;
	bin?: string;
	/** Locations confirmed by the PLCs, in order. */
	path: string[];
	/** The identification result EWM received. */
	scan?: string;
	error?: string;
}

interface Plan {
	stages: { src: string; dst: string }[];
	final: EwmHuStatus;
}

export class FakeEwm {
	readonly tasks = new Map<string, EwmTask>();
	readonly hus = new Map<string, EwmHu>();
	#setup: LoadedSetup;
	#timing: ChannelTiming;
	#channels = new Map<string, Channel>();
	#plans = new Map<string, Plan>();
	#craneDown = new Set<string>();
	#reserved = new Set<string>();
	#tanum = 0;
	#noRead = 0;
	#nextAisle = 0;
	#log: (entry: LogEntry) => void;
	#outbox = new Map<string, Unacknowledged[]>();
	/** Per PLC, kept across connections: what EWM's side of the channel does wrong (demo scenarios). */
	#faults = new Map<string, ChannelFaults>();
	#timers = new Set<Timer>();
	#clock: Clock;
	#network: Network;
	#closed = false;
	/** Set while EWM's communication is down for a restart: nothing connects until it is over. */
	#down = false;
	/** The timer that ends the restart under way. */
	#back: Timer | undefined;
	/** Where the PLCs listen, from `connect`: a restart connects to them again. */
	#ports: Record<string, number> = {};
	#host = '127.0.0.1';
	#reconnectMs: number;

	constructor(options: {
		setup: LoadedSetup;
		timing?: Partial<ChannelTiming>;
		log?: (entry: LogEntry) => void;
		/** Wait before connecting again after a PLC dropped the connection. */
		reconnectMs?: number;
		/** The same clock and network as the Mock PLC it talks to. */
		clock?: Clock;
		network?: Network;
	}) {
		this.#setup = options.setup;
		this.#timing = { ackTimeoutMs: 2000, maxResends: 3, lifeIntervalMs: 10_000, ...options.timing };
		this.#log = options.log ?? (() => undefined);
		this.#reconnectMs = options.reconnectMs ?? 1000;
		this.#clock = options.clock ?? realClock;
		this.#network = options.network ?? tcpNetwork;
	}

	/**
	 * Connects to every PLC (`ports` as returned by Emulator.start). Like EWM, it connects again when a PLC drops
	 * the connection, and keeps telegrams it could not send until then.
	 */
	async connect(ports: Record<string, number>, host = '127.0.0.1'): Promise<void> {
		this.#closed = false;
		this.#ports = ports;
		this.#host = host;
		await Promise.all(
			this.#setup.plcs.map((plc) => {
				const port = ports[plc.id];
				if (port === undefined) return Promise.reject(new Error(`no port for PLC ${plc.id}`));
				return this.#open(plc.id, port, host);
			})
		);
	}

	async #open(plc: string, port: number, host: string): Promise<void> {
		// A refused attempt is retried, like a lost connection, once this PLC was connected before.
		const again = () => {
			if (this.#channels.has(plc) && !this.#closed && !this.#down) this.#reconnect(plc, port, host);
		};
		let socket: Connection;
		try {
			socket = await this.#network.connect(port, host);
		} catch (error) {
			again();
			throw error;
		}
		socket.once('error', again);
		const channel = new Channel({
			name: plc,
			local: this.#setup.ewm,
			remote: plc,
			layout: this.#setup.layout,
			socket,
			clock: this.#clock,
			timing: this.#timing,
			log: this.#log,
			onTelegram: (telegram) => this.#onTelegram(telegram),
			onClose: (unacknowledged) => {
				// EWM keeps its telegrams: what the PLC never acknowledged goes out again, first, once it is
				// connected again. The PLC may have had it already; telling that is the PLC's business.
				if (unacknowledged.length > 0)
					this.#outbox.set(plc, [...unacknowledged, ...(this.#outbox.get(plc) ?? [])]);
				if (!this.#closed && !this.#down) this.#reconnect(plc, port, host);
			}
		});
		channel.faults = this.#faultsOf(plc);
		this.#channels.set(plc, channel);
		const waiting = this.#outbox.get(plc) ?? [];
		this.#outbox.delete(plc);
		for (const { type, fields, brokeConnection } of waiting)
			channel.send(type, fields, { brokeConnection });
	}

	#reconnect(plc: string, port: number, host: string) {
		const retry = this.#clock.setTimeout(() => {
			this.#timers.delete(retry);
			// The timer callback only starts the attempt; a failed attempt schedules the next one itself.
			this.#open(plc, port, host).catch(() => undefined);
		}, this.#reconnectMs);
		this.#timers.add(retry);
	}

	/**
	 * EWM's communication is restarted: every connection ends from EWM's side, EWM is away for `downMs`, then
	 * connects to every PLC again. As in EWM, nothing is forgotten meanwhile: tasks stay open, and telegrams not
	 * sent or not acknowledged go out after the restart.
	 */
	restart(downMs: number): void {
		if (this.#closed || this.#channels.size === 0) throw new Error('EWM is not connected');
		if (this.#down) throw new Error('EWM is restarting already');
		this.#down = true;
		for (const timer of this.#timers) this.#clock.clear(timer);
		this.#timers.clear();
		for (const channel of this.#channels.values()) channel.close();
		const back = this.#clock.setTimeout(() => this.#comeBack(), downMs);
		this.#timers.add(back);
		this.#back = back;
	}

	/** The restart is over: EWM connects to every PLC again. */
	#comeBack() {
		if (this.#back === undefined) return;
		this.#clock.clear(this.#back);
		this.#timers.delete(this.#back);
		this.#back = undefined;
		this.#down = false;
		if (this.#closed) return;
		for (const plc of this.#setup.plcs) {
			const port = this.#ports[plc.id];
			// A PLC that does not answer is tried again, like one that dropped the connection.
			if (port !== undefined) this.#open(plc.id, port, this.#host).catch(() => undefined);
		}
	}

	close(): void {
		this.#closed = true;
		this.#down = false;
		this.#back = undefined;
		for (const timer of this.#timers) this.#clock.clear(timer);
		this.#timers.clear();
		for (const channel of this.#channels.values()) channel.close();
	}

	/** Forgets every HU, task and blocked bin: the warehouse EWM knows is empty again (demo scenarios). */
	reset(): void {
		// Telegrams of the warehouse that is gone must not reach the PLCs of the new one, and a restart under
		// way ends now: the next scenario starts with EWM connecting, not away for the rest of an old step.
		this.#outbox.clear();
		this.#faults.clear();
		for (const [plc, channel] of this.#channels) channel.faults = this.#faultsOf(plc);
		for (const channel of this.#channels.values())
			channel.dropOutstanding('the warehouse was reset');
		this.#comeBack();
		this.tasks.clear();
		this.hus.clear();
		this.#plans.clear();
		this.#craneDown.clear();
		this.#reserved.clear();
		this.#noRead = 0;
		this.#nextAisle = 0;
	}

	/**
	 * EWM does not acknowledge the next `count` telegrams it receives from the PLC (life telegrams aside), on
	 * this connection and the ones after it. The PLC sends them again, and gives up on one that stays
	 * unacknowledged on a second connection.
	 */
	withholdAcks(plc: string, count: number): void {
		if (!this.#setup.plcs.some((def) => def.id === plc)) throw new Error(`unknown PLC "${plc}"`);
		this.#faultsOf(plc).dropAcks = count;
	}

	#faultsOf(plc: string): ChannelFaults {
		const known = this.#faults.get(plc);
		if (known) return known;
		const faults: ChannelFaults = {};
		this.#faults.set(plc, faults);
		return faults;
	}

	hu(hu: string): EwmHu | undefined {
		return this.hus.get(hu);
	}

	/** HUs and the most recent tasks, for the control API. */
	snapshot(lastTasks = 100) {
		return { hus: [...this.hus.values()], tasks: [...this.tasks.values()].slice(-lastTasks) };
	}

	/**
	 * Sends a warehouse task as is, without checking it: for tests of the emulator's own checks. With `again`,
	 * under the number of an earlier task instead of a new one.
	 */
	sendTask(plc: string, hu: string, src: string, dst: string, again?: string): string {
		const tanum = again ?? this.#newTanum();
		this.tasks.set(tanum, { tanum, hu, src, dst, plc, status: 'open', raw: true });
		this.#sendTask(plc, hu, src, dst, tanum);
		return tanum;
	}

	/** Removes a stored HU to goods issue or to the pick point. */
	retrieve(hu: string, to: string): void {
		const record = this.hus.get(hu);
		if (record?.status !== 'stored' || !record.bin) throw new Error(`HU ${hu} is not stored`);
		const crane = this.#craneOfBin(record.bin);
		this.#start(record, {
			stages: [
				{ src: record.bin, dst: crane.outfeed },
				{ src: crane.outfeed, dst: to }
			],
			final: this.#role(to) === 'pick-point' ? 'at-pick-point' : 'shipped'
		});
	}

	/** Picking at the pick point is done: the rest goes back into storage. */
	picked(hu: string): void {
		const record = this.hus.get(hu);
		if (record?.status !== 'at-pick-point') throw new Error(`HU ${hu} is not at the pick point`);
		this.#putaway(record);
	}

	#onTelegram(telegram: Telegram) {
		const message = fromWire(this.#setup.layout, telegram);
		if (!message) return;
		const { values, code } = message;
		switch (message.kind) {
			case 'scan':
				return this.#onScan(
					values.point ?? '',
					values.hu ?? '',
					code === 'ok',
					values.result ?? ''
				);
			case 'confirmation':
				return this.#onConfirmation(this.#taskOf(values), code, values.result ?? '');
			case 'status':
				if (code === 'down') this.#craneDown.add(values.device ?? '');
				else this.#craneDown.delete(values.device ?? '');
				return;
			default:
				return;
		}
	}

	#onScan(cp: string, hu: string, ok: boolean, result: string) {
		const id = hu || `NOREAD-${++this.#noRead}`;
		const record: EwmHu = { hu: id, status: 'routing', location: cp, path: [cp], scan: result };
		this.hus.set(id, record);
		if (ok && hu) return this.#putaway(record);
		const clearing = this.#setup.points.find((point) => point.role === 'clearing');
		if (!clearing)
			return this.#fail(
				record,
				`HU at ${cp} failed identification (${result}) and there is no clearing point`
			);
		this.#start(record, { stages: [{ src: cp, dst: clearing.id }], final: 'in-clearing' });
	}

	#putaway(record: EwmHu) {
		const crane = this.#chooseCrane();
		if (!crane) return this.#fail(record, 'no stacker crane available');
		const bin = this.#freeBin(crane);
		if (!bin) return this.#fail(record, `aisle ${crane.aisle} is full`);
		this.#reserved.add(bin);
		record.bin = bin;
		this.#start(record, {
			stages: [
				{ src: record.location, dst: crane.infeed },
				{ src: crane.infeed, dst: bin }
			],
			final: 'stored'
		});
	}

	#start(record: EwmHu, plan: Plan) {
		record.status = 'routing';
		this.#plans.set(record.hu, plan);
		this.#next(record);
	}

	#next(record: EwmHu) {
		const plan = this.#plans.get(record.hu);
		const stage = plan?.stages.shift();
		if (!plan || !stage) {
			record.status = plan?.final ?? record.status;
			this.#plans.delete(record.hu);
			return;
		}
		const device = deviceFor(this.#setup, stage.src, stage.dst);
		if (!device) return this.#fail(record, `no route from ${stage.src} to ${stage.dst}`);
		// An HU without ident (no read) is addressed by its position: the task carries no HU number.
		const hu = record.hu.startsWith('NOREAD-') ? '' : record.hu;
		const tanum = this.#newTanum();
		this.tasks.set(tanum, {
			tanum,
			hu: record.hu,
			src: stage.src,
			dst: stage.dst,
			plc: device.plc,
			status: 'open'
		});
		this.#sendTask(device.plc, hu, stage.src, stage.dst, tanum);
	}

	/**
	 * The task a confirmation belongs to: by its number, or, in a layout whose telegrams carry none, the oldest
	 * open task for the same move (and the same HU, when the confirmation names one).
	 */
	#taskOf(values: Record<string, string | undefined>): EwmTask | undefined {
		// Numeric telegram fields arrive with leading zeros.
		if (values.task !== undefined) return this.tasks.get(values.task.replace(/^0+(?=\d)/, ''));
		return [...this.tasks.values()].find(
			(task) =>
				task.status === 'open' &&
				task.src === values.source &&
				task.dst === values.destination &&
				(!values.hu || task.hu === values.hu)
		);
	}

	#onConfirmation(task: EwmTask | undefined, code: string | undefined, result: string) {
		if (!task) return;
		// A PLC that reports twice must not move the HU on twice.
		if (task.status !== 'open') {
			task.lateConfirmations = (task.lateConfirmations ?? 0) + 1;
			return;
		}
		const { tanum } = task;
		task.result = result;
		const record = task.raw ? undefined : this.hus.get(task.hu);
		if (code !== 'ok') {
			task.status = 'failed';
			if (!record) return;
			// The crane found the bin occupied: block it and route the HU to another bin of the same aisle.
			if (code === 'occupied' && record.bin === task.dst) {
				const crane = this.#craneOfBin(task.dst);
				const bin = this.#freeBin(crane);
				if (!bin)
					return this.#fail(
						record,
						`bin ${task.dst} occupied and aisle ${crane.aisle} has no other free bin`
					);
				this.#reserved.add(bin);
				record.bin = bin;
				this.#plans.set(record.hu, { stages: [{ src: task.src, dst: bin }], final: 'stored' });
				return this.#next(record);
			}
			return this.#fail(record, `task ${tanum} ${task.src} → ${task.dst} failed: ${result}`);
		}
		task.status = 'confirmed';
		if (!record) return;
		if (record.bin && task.src === record.bin) {
			this.#reserved.delete(record.bin);
			record.bin = undefined;
		}
		record.location = task.dst;
		record.path.push(task.dst);
		this.#next(record);
	}

	#fail(record: EwmHu, error: string) {
		record.status = 'error';
		record.error = error;
		this.#plans.delete(record.hu);
	}

	#cranes(): StackerCraneDef[] {
		return this.#setup.devices.filter(
			(device): device is StackerCraneDef => device.type === 'stacker-crane'
		);
	}

	/** Round robin over the aisles whose crane is up. */
	#chooseCrane(): StackerCraneDef | undefined {
		const cranes = this.#cranes();
		for (let i = 0; i < cranes.length; i++) {
			const crane = cranes[(this.#nextAisle + i) % cranes.length];
			if (crane && !this.#craneDown.has(crane.id)) {
				this.#nextAisle = (this.#nextAisle + i + 1) % cranes.length;
				return crane;
			}
		}
		return undefined;
	}

	#freeBin(crane: StackerCraneDef): string | undefined {
		return craneBins(crane).find((bin) => !this.#reserved.has(bin));
	}

	#craneOfBin(bin: string): StackerCraneDef {
		const crane = this.#cranes().find((candidate) => bin.startsWith(`${candidate.aisle}-`));
		if (!crane) throw new Error(`no crane serves bin ${bin}`);
		return crane;
	}

	#role(point: string) {
		return this.#setup.points.find((candidate) => candidate.id === point)?.role;
	}

	#sendTask(plc: string, hu: string, source: string, destination: string, task: string) {
		const telegram = toWire(this.#setup.layout, 'task', { hu, source, destination, task });
		if (telegram) this.#send(plc, telegram.type, telegram.fields);
	}

	/** Sends now, or once the PLC is connected again. */
	#send(plc: string, type: string, fields: Fields) {
		const channel = this.#channels.get(plc);
		if (channel?.open) return channel.send(type, fields);
		this.#outbox.set(plc, [...(this.#outbox.get(plc) ?? []), { type, fields }]);
	}

	#newTanum(): string {
		return String(++this.#tanum);
	}
}
