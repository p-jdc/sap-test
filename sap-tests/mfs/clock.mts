// Where the Mock PLC takes its time from. Everything that waits (acknowledgement timeouts, life telegrams, travel
// times, scenario pauses and limits) asks a clock, so that tests can run on a virtual one: time then moves only
// when the test says so, a whole putaway takes no real time, and no timeout fires because the computer was busy.
// The Mock PLC that people and EWM talk to always runs on the real clock.

/** A timeout or an interval that is still to run, or has run. */
export interface Timer {
	cancel(): void;
}

export interface Clock {
	/** Milliseconds, like Date.now(). */
	now(): number;
	setTimeout(action: () => void, ms: number): Timer;
	setInterval(action: () => void, ms: number): Timer;
	/** Cancels a timeout or an interval; a timer that is gone, or none, is fine. */
	clear(timer: Timer | undefined): void;
}

export const realClock: Clock = {
	now: () => Date.now(),
	setTimeout: (action, ms) => {
		const timer = setTimeout(action, ms);
		return { cancel: () => clearTimeout(timer) };
	},
	setInterval: (action, ms) => {
		const timer = setInterval(action, ms);
		return { cancel: () => clearInterval(timer) };
	},
	clear: (timer) => timer?.cancel()
};

interface Scheduled {
	at: number;
	/** Timers due at the same moment run in the order they were set. */
	order: number;
	action: () => void;
	every?: number;
}

/** Lets everything that was triggered run: stream events and promise chains finish before the next timer. */
const settled = () =>
	new Promise<void>((resolve) => {
		setImmediate(() => setImmediate(resolve));
	});

/**
 * A clock that stands still until it is told to move. It only makes sense where everything that waits is on
 * it and connections are in memory (network.mts): then whatever one timer sets off has happened before the
 * next timer runs, and a run is the same every time.
 */
export class VirtualClock implements Clock {
	#now: number;
	#order = 0;
	#timers = new Set<Scheduled>();

	constructor(start = Date.UTC(2026, 0, 1)) {
		this.#now = start;
	}

	now(): number {
		return this.#now;
	}

	setTimeout(action: () => void, ms: number): Timer {
		return this.#add(action, ms);
	}

	setInterval(action: () => void, ms: number): Timer {
		return this.#add(action, ms, Math.max(1, ms));
	}

	clear(timer: Timer | undefined): void {
		timer?.cancel();
	}

	/** Moves time on by `ms`, running every timer that comes due on the way. */
	async advance(ms: number): Promise<void> {
		const end = this.#now + ms;
		await settled();
		while (await this.#runNext(end));
		this.#now = end;
	}

	/**
	 * Moves time on, timer by timer, until `done` holds. Fails when it still does not hold after `limitMs` of
	 * virtual time, or when no timer is left that could change anything.
	 */
	async until(done: () => boolean, limitMs = 600_000): Promise<void> {
		const end = this.#now + limitMs;
		await settled();
		while (!done()) {
			if (!(await this.#runNext(end)))
				throw new Error(
					this.#timers.size === 0
						? 'virtual clock: not reached, and no timer is left to wait for'
						: `virtual clock: not reached within ${limitMs / 1000} s`
				);
		}
	}

	/** Moves time on until the promise settles, and returns what it resolved with. */
	async during<T>(promise: Promise<T>, limitMs = 600_000): Promise<T> {
		let pending = true;
		const tracked = promise.finally(() => {
			pending = false;
		});
		// A rejection is reported by the `await` below, not as an unhandled one while time still moves.
		tracked.catch(() => undefined);
		await this.until(() => !pending, limitMs);
		return tracked;
	}

	#add(action: () => void, ms: number, every?: number): Timer {
		const timer: Scheduled = {
			at: this.#now + Math.max(0, ms),
			order: this.#order++,
			action,
			every
		};
		this.#timers.add(timer);
		return { cancel: () => this.#timers.delete(timer) };
	}

	/** Runs the next timer due by `end` and lets what it set off finish. False when there is none. */
	async #runNext(end: number): Promise<boolean> {
		let next: Scheduled | undefined;
		for (const timer of this.#timers)
			if (!next || timer.at < next.at || (timer.at === next.at && timer.order < next.order))
				next = timer;
		if (!next || next.at > end) return false;
		this.#now = Math.max(this.#now, next.at);
		if (next.every === undefined) this.#timers.delete(next);
		else {
			next.at += next.every;
			next.order = this.#order++;
		}
		next.action();
		await settled();
		return true;
	}
}
