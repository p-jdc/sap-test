import type { LinkedTest, ProcessCoverage, ProcessOutline, ProcessStep } from './signavio.js';

// The Processes page draws an imported process with the app's own layout: the steps from left to
// right in the order of the flow, one band per lane. The positions Signavio's editor gave the
// shapes are not used.

/** The distance between two columns of steps, and between two rows inside a lane. */
export const COLUMN = 208;
export const ROW = 92;
/** The room a step takes, which the nodes are drawn in. */
export const STEP_WIDTH = 168;
export const STEP_HEIGHT = 64;
/** The room at the left of a band for the lane's name, and the space around the steps in it. */
export const LANE_LABEL = 44;
const PAD = 16;

interface PlacedStep {
	id: string;
	x: number;
	y: number;
	/** How far along the flow it is, from 0. */
	column: number;
}

interface LaneBand {
	/**
	 * What the band is called: the lane, with its pool in front where the diagram has several
	 * pools, or the pool where it has no lanes. Empty for the steps outside any lane and pool.
	 */
	name: string;
	pool?: string;
	y: number;
	height: number;
}

export interface ProcessLayout {
	steps: PlacedStep[];
	lanes: LaneBand[];
	width: number;
	height: number;
}

/**
 * The connections that decide how far along a step stands. Besides the flow itself: a sub-process
 * comes before the steps inside it, and those come before what follows the sub-process.
 */
function orderEdges(steps: ProcessStep[]): Map<string, string[]> {
	const known = new Set(steps.map((s) => s.id));
	const after = new Map<string, string[]>(steps.map((s) => [s.id, []]));
	const entered = new Set<string>();
	for (const step of steps) {
		for (const { to } of step.next) {
			if (!known.has(to)) continue;
			after.get(step.id)?.push(to);
			entered.add(to);
		}
	}
	for (const step of steps) {
		const parent = step.inside === undefined ? undefined : steps.find((s) => s.id === step.inside);
		if (!parent) continue;
		if (!entered.has(step.id)) after.get(parent.id)?.push(step.id);
		if (step.next.every(({ to }) => !known.has(to)))
			after.get(step.id)?.push(...parent.next.map((n) => n.to).filter((to) => known.has(to)));
	}
	return after;
}

/**
 * How far along the flow each step stands: one more than the furthest step leading to it. A
 * connection that leads back (a loop) does not count, or the flow would have no beginning.
 */
function columns(steps: ProcessStep[]): Map<string, number> {
	const after = orderEdges(steps);
	const before = new Map<string, string[]>(steps.map((s) => [s.id, []]));
	const state = new Map<string, 'open' | 'done'>();
	const visit = (id: string) => {
		state.set(id, 'open');
		for (const to of after.get(id) ?? []) {
			// Back to a step still being followed: a loop.
			if (state.get(to) === 'open') continue;
			before.get(to)?.push(id);
			if (!state.has(to)) visit(to);
		}
		state.set(id, 'done');
	};
	for (const step of steps) if (!state.has(step.id)) visit(step.id);

	const column = new Map<string, number>();
	const columnOf = (id: string): number => {
		const known = column.get(id);
		if (known !== undefined) return known;
		const value = Math.max(-1, ...(before.get(id) ?? []).map((from) => columnOf(from))) + 1;
		column.set(id, value);
		return value;
	};
	for (const step of steps) columnOf(step.id);
	return column;
}

const bandKey = (pool: string | undefined, lane: string | undefined) =>
	`${pool ?? ''}\n${lane ?? ''}`;

/** Places the steps of a process: columns along the flow, one band per lane, in the diagram's order. */
export function layoutProcess(outline: ProcessOutline): ProcessLayout {
	const column = columns(outline.steps);
	// The lanes in the order of the diagram, then whatever a step names beyond them.
	const bands = new Map<string, { name: string; pool?: string; slots: Map<number, number> }>();
	const pools = new Set(outline.steps.flatMap((s) => (s.pool ? [s.pool] : [])));
	const label = (pool: string | undefined, lane: string | undefined) =>
		lane && pool && pools.size > 1 ? `${pool} · ${lane}` : (lane ?? pool ?? '');
	const band = (pool: string | undefined, lane: string | undefined) => {
		const key = bandKey(pool, lane);
		const found = bands.get(key);
		if (found) return found;
		const made: { name: string; pool?: string; slots: Map<number, number> } = {
			name: label(pool, lane),
			slots: new Map()
		};
		if (pool) made.pool = pool;
		bands.set(key, made);
		return made;
	};
	for (const pool of outline.pools) for (const lane of pool.lanes) band(pool.name, lane);

	// Per band and column, the steps stand below each other in the order of the list.
	const slot = new Map<string, number>();
	for (const step of outline.steps) {
		const at = band(step.pool, step.lane);
		const col = column.get(step.id) ?? 0;
		const taken = at.slots.get(col) ?? 0;
		slot.set(step.id, taken);
		at.slots.set(col, taken + 1);
	}

	const lanes: LaneBand[] = [];
	const top = new Map<string, number>();
	let y = 0;
	for (const [key, at] of bands) {
		// A lane without a step takes no room.
		if (at.slots.size === 0) continue;
		const rows = Math.max(...at.slots.values());
		const height = rows * ROW - (ROW - STEP_HEIGHT) + 2 * PAD;
		const lane: LaneBand = { name: at.name, y, height };
		if (at.pool) lane.pool = at.pool;
		lanes.push(lane);
		top.set(key, y);
		y += height;
	}

	const steps = outline.steps.map((step) => {
		const col = column.get(step.id) ?? 0;
		return {
			id: step.id,
			column: col,
			x: LANE_LABEL + PAD + col * COLUMN,
			y: (top.get(bandKey(step.pool, step.lane)) ?? 0) + PAD + (slot.get(step.id) ?? 0) * ROW
		};
	});
	const last = Math.max(0, ...steps.map((s) => s.column));
	return { steps, lanes, width: LANE_LABEL + 2 * PAD + last * COLUMN + STEP_WIDTH, height: y };
}

const didNotPass = (test: LinkedTest) =>
	test.status !== undefined && test.status !== 'passed' && test.status !== 'skipped';

/**
 * What the tests say about a step: `failed` when one of them failed in its latest run, `passed`
 * when all passed, `open` when one has not run, `gap` for a task without a test. Other steps
 * without a test (events, decisions) are `plain`: nobody expects a test of their own.
 */
export type StepState = 'passed' | 'failed' | 'open' | 'gap' | 'plain';

export function stepState(step: Pick<ProcessStep, 'kind'>, tests: LinkedTest[]): StepState {
	if (tests.length === 0) return step.kind === 'task' ? 'gap' : 'plain';
	if (tests.some((t) => didNotPass(t))) return 'failed';
	return tests.every((t) => t.status === 'passed') ? 'passed' : 'open';
}

/**
 * The tests of a process, each once: those linked to its steps, to the process as a whole, and to
 * steps it no longer has. With `step`, the tests linked to that step alone.
 */
export function testsOfProcess(coverage?: ProcessCoverage, step?: string): LinkedTest[] {
	const all = coverage
		? step === undefined
			? [
					...coverage.steps.flatMap((s) => s.tests),
					...coverage.whole,
					...coverage.lost.flatMap((l) => l.tests)
				]
			: [...coverage.steps, ...coverage.lost].filter((s) => s.step === step).flatMap((s) => s.tests)
		: [];
	return [...new Map(all.map((t) => [`${t.key}:${t.line}`, t])).values()];
}

/**
 * How the tests of a process stand, each counted once (testsOfProcess). `open` are the tests that
 * have not run yet.
 */
export function coverageTally(coverage?: ProcessCoverage): {
	tests: number;
	failed: number;
	open: number;
} {
	const tests = testsOfProcess(coverage);
	return {
		tests: tests.length,
		failed: tests.filter((t) => didNotPass(t)).length,
		open: tests.filter((t) => t.status === undefined || t.status === 'skipped').length
	};
}
