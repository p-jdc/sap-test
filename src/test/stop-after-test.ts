import { onTestFinished, vi } from 'vitest';

/**
 * After the test, stops what `stop` stops and waits until `running` says it has ended. For tests that
 * start a mock from a copy of its module they imported themselves: the afterEach of the file stops
 * only what its own copy knows of.
 */
export function stopAfterTest(stop: () => boolean, running: () => boolean, timeout: number) {
	onTestFinished(async () => {
		if (!stop()) return;
		await vi.waitFor(
			() => {
				if (running()) throw new Error('still running');
			},
			{ timeout, interval: 100 }
		);
	});
}
