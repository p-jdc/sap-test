import type {
	ProcessChanges,
	ProcessOutline,
	ProcessStep,
	StepDifference
} from '#lib/shared/signavio.js';

/**
 * Compares two versions of a diagram. Steps are matched by their BPMN ID, which stays the same
 * when a step is renamed or moved; a step that was deleted and drawn again has a new ID and
 * shows as one removed and one added.
 */

const targets = (step: ProcessStep) =>
	step.next
		.map((n) => `${n.to}\n${n.label ?? ''}`)
		.toSorted()
		.join('\n\n');

function differences(was: ProcessStep, now: ProcessStep): StepDifference[] {
	const differs: StepDifference[] = [];
	if (was.name !== now.name) differs.push('name');
	if (was.kind !== now.kind || was.element !== now.element) differs.push('kind');
	if (was.lane !== now.lane || was.pool !== now.pool || was.inside !== now.inside)
		differs.push('lane');
	if (targets(was) !== targets(now)) differs.push('flow');
	if (JSON.stringify(was.details ?? {}) !== JSON.stringify(now.details ?? {}))
		differs.push('details');
	return differs;
}

/** What `now` changed against `was`: steps added, removed, and changed in name, kind, place, flow or description. */
export function compareOutlines(
	was: ProcessOutline,
	now: ProcessOutline
): Pick<ProcessChanges, 'added' | 'removed' | 'changed'> {
	const before = new Map(was.steps.map((s) => [s.id, s]));
	const after = new Set(now.steps.map((s) => s.id));
	const changes: Pick<ProcessChanges, 'added' | 'removed' | 'changed'> = {
		added: [],
		removed: was.steps.filter((s) => !after.has(s.id)),
		changed: []
	};
	for (const step of now.steps) {
		const old = before.get(step.id);
		if (!old) {
			changes.added.push(step);
			continue;
		}
		const differs = differences(old, step);
		if (differs.length > 0) changes.changed.push({ id: step.id, was: old, now: step, differs });
	}
	return changes;
}

/** Whether an import changed any step. */
export const hasChanges = (changes: Pick<ProcessChanges, 'added' | 'removed' | 'changed'>) =>
	changes.added.length + changes.removed.length + changes.changed.length > 0;
