import { stepTitle, type ProcessOutline, type ProcessStep } from './signavio.js';

// The paths through a process that a plan gets a scenario for: the main path, and one more for
// every branch of a decision that the paths before it did not take. Not every combination of
// branches: three decisions with two branches each give four paths, not eight.

/** The most paths a process gives. A diagram with more decisions than this names the rest. */
const MAX_PATHS = 40;

interface PathItem {
	step: ProcessStep;
	/** At a decision: the branch this path takes, by its label or by the step it leads to. */
	taken?: string;
}

export interface ProcessPath {
	name: string;
	steps: PathItem[];
	/**
	 * How it stops: at an end event, at a step it passed before (a loop), or at a step from which
	 * the diagram leads nowhere.
	 */
	ends: 'end' | 'loop' | 'open';
	/** With `loop`: the step the flow returns to. */
	back?: ProcessStep;
}

interface Edge {
	to: string;
	label?: string;
}

/**
 * The flow with the sub-processes opened: a sub-process leads into its first step, and the last
 * steps inside it lead on to what follows the sub-process.
 */
function flow(steps: ProcessStep[]) {
	const byId = new Map(steps.map((s) => [s.id, s]));
	const own = (step: ProcessStep) => step.next.filter(({ to }) => byId.has(to));
	const entered = new Set(steps.flatMap((s) => own(s).map((e) => e.to)));
	// The steps inside a sub-process that no connection leads to: where it begins.
	const entries = new Map<string, string[]>();
	for (const step of steps) {
		if (step.inside === undefined || !byId.has(step.inside) || entered.has(step.id)) continue;
		entries.set(step.inside, [...(entries.get(step.inside) ?? []), step.id]);
	}
	const exits = (step: ProcessStep, seen = new Set<string>()): Edge[] => {
		const next = own(step);
		const parent = step.inside === undefined ? undefined : byId.get(step.inside);
		if (next.length > 0 || !parent || seen.has(parent.id)) return next;
		return exits(parent, seen.add(parent.id));
	};
	const edges = new Map<string, Edge[]>();
	const reached = new Set<string>();
	const roots: ProcessStep[] = [];
	for (const step of steps) {
		const [first, ...others] = entries.get(step.id) ?? [];
		const list = first === undefined ? exits(step) : [{ to: first }];
		edges.set(step.id, list);
		for (const { to } of list) reached.add(to);
		// A second beginning inside a sub-process (an attached event) is a path of its own.
		for (const id of others) {
			const other = byId.get(id);
			if (other) roots.push(other);
		}
	}
	const outer = steps.filter((s) => !reached.has(s.id) && !roots.includes(s));
	// Start events first: an attached event has no connection leading to it either.
	roots.unshift(
		...outer.filter((s) => s.kind === 'start'),
		...outer.filter((s) => s.kind !== 'start')
	);
	const [firstStep] = steps;
	if (roots.length === 0 && firstStep) roots.push(firstStep);
	// How many connections lead to a step, without those that lead back (loops): where more
	// than one arrives, branches meet.
	const into = new Map<string, number>();
	const state = new Map<string, 'open' | 'done'>();
	const visit = (id: string) => {
		state.set(id, 'open');
		for (const { to } of edges.get(id) ?? []) {
			if (state.get(to) === 'open') continue;
			into.set(to, (into.get(to) ?? 0) + 1);
			if (!state.has(to)) visit(to);
		}
		state.set(id, 'done');
	};
	for (const root of roots) if (!state.has(root.id)) visit(root.id);
	return { byId, edges, into, roots };
}

const isParallel = (step: ProcessStep) => step.element === 'parallelGateway';

/** One branch of a decision, as a key. */
const branch = (id: string, index: number) => `${id}\n${index}`;

/** The paths through a process, and how many branches got none because there are too many. */
export function processPaths(
	outline: ProcessOutline,
	limit: number = MAX_PATHS
): { paths: ProcessPath[]; more: number } {
	const { byId, edges, into, roots } = flow(outline.steps);
	const out = (id: string) => edges.get(id) ?? [];
	const choice = (step: ProcessStep) => out(step.id).length > 1 && !isParallel(step);

	/** Follows the flow from `root`, taking at each decision the branch `decisions` names, or the first. */
	const walk = (root: string, decisions: Map<string, number>) => {
		const steps: PathItem[] = [];
		const seen = new Set<string>();
		const took = new Set<string>();
		// After a parallel split: the branches still to follow, each with the steps that led to it,
		// and the steps where branches meet, which wait until every branch has arrived.
		const waiting: { to: string; trail: Set<string> }[] = [];
		const joins: string[] = [];
		// The steps that led to where the walk is now. A step among them is a loop; one that only
		// another branch passed is where the branches meet.
		let trail = new Set<string>();
		let ends: ProcessPath['ends'] = 'open';
		let back: ProcessStep | undefined;
		let at: string | undefined = root;
		let resumed = false;
		while (at !== undefined) {
			const step = byId.get(at);
			let next: string | undefined;
			if (!step) {
				// Not a step of this outline.
			} else if (seen.has(step.id)) {
				if (trail.has(step.id)) {
					ends = 'loop';
					back = step;
				}
			} else if (
				(into.get(step.id) ?? 0) > 1 &&
				!resumed &&
				(waiting.length > 0 || joins.length > 0)
			) {
				if (!joins.includes(step.id)) joins.push(step.id);
			} else {
				seen.add(step.id);
				trail.add(step.id);
				const item: PathItem = { step };
				steps.push(item);
				const list = out(step.id);
				const [only] = list;
				if (!only) {
					if (back === undefined) ends = step.kind === 'end' ? 'end' : 'open';
				} else if (choice(step)) {
					const wanted = decisions.get(step.id) ?? 0;
					const index = wanted < list.length ? wanted : 0;
					const edge = list[index] ?? only;
					took.add(branch(step.id, index));
					const target = byId.get(edge.to);
					item.taken = edge.label || (target ? `to "${stepTitle(target)}"` : `branch ${index + 1}`);
					next = edge.to;
				} else {
					const before = trail;
					waiting.push(
						...list
							.slice(1)
							.map((e) => ({ to: e.to, trail: new Set(before) }))
							.toReversed()
					);
					next = only.to;
				}
			}
			resumed = false;
			if (next === undefined) {
				const branchLeft = waiting.pop();
				if (branchLeft) {
					next = branchLeft.to;
					({ trail } = branchLeft);
				} else {
					next = joins.shift();
					resumed = next !== undefined;
					// Every branch led here: what any of them passed lies behind it.
					trail = new Set(seen);
				}
			}
			at = next;
		}
		return { steps, ends, back, took };
	};

	/** The decisions that lead from a beginning to `target`, by the shortest way. */
	const wayTo = (target: string): { root: string; decisions: Map<string, number> } | undefined => {
		const from = new Map<string, { id: string; index: number } | null>();
		const queue: string[] = [];
		for (const root of roots) {
			from.set(root.id, null);
			queue.push(root.id);
		}
		for (let head = 0; head < queue.length; head += 1) {
			const id = queue[head];
			if (id === undefined || id === target) break;
			for (const [index, { to }] of out(id).entries()) {
				if (from.has(to)) continue;
				from.set(to, { id, index });
				queue.push(to);
			}
		}
		if (!from.has(target)) return undefined;
		const decisions = new Map<string, number>();
		let at = target;
		for (let prior = from.get(at); prior; prior = from.get(at)) {
			const step = byId.get(prior.id);
			if (step && choice(step)) decisions.set(prior.id, prior.index);
			at = prior.id;
		}
		return { root: at, decisions };
	};

	const paths: ProcessPath[] = [];
	const covered = new Set<string>();
	const signatures = new Set<string>();
	const add = (name: string, walked: ReturnType<typeof walk>) => {
		const signature = walked.steps.map((i) => `${i.step.id}\n${i.taken ?? ''}`).join('\n\n');
		for (const key of walked.took) covered.add(key);
		if (walked.steps.length === 0 || signatures.has(signature)) return;
		signatures.add(signature);
		const path: ProcessPath = { name, steps: walked.steps, ends: walked.ends };
		if (walked.back) path.back = walked.back;
		paths.push(path);
	};

	for (const [index, root] of roots.entries())
		add(index === 0 ? 'Main path' : `From "${stepTitle(root)}"`, walk(root.id, new Map()));

	let more = 0;
	for (const step of outline.steps) {
		if (!choice(step)) continue;
		for (const [index, edge] of out(step.id).entries()) {
			if (covered.has(branch(step.id, index))) continue;
			const way = wayTo(step.id);
			if (!way) continue;
			if (paths.length >= limit) {
				more += 1;
				continue;
			}
			const walked = walk(way.root, way.decisions.set(step.id, index));
			// Not reached after all (the way led through a join that never opened): no path for it.
			if (!walked.took.has(branch(step.id, index))) continue;
			const target = byId.get(edge.to);
			const label = edge.label || (target ? `to "${stepTitle(target)}"` : `branch ${index + 1}`);
			add(`${stepTitle(step)}: ${label}`, walked);
		}
	}
	return { paths, more };
}
