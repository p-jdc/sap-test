import type { StepState } from '#lib/shared/process-view.js';
import type { ProcessStep } from '#lib/shared/signavio.js';

/** `title`: the step's label, or what it is where the diagram gives none. `tests`: how many are linked. */
export type ProcessNodeData = { step: ProcessStep; title: string; state: StepState; tests: number };
export type LaneNodeData = { name: string; width: number; height: number };
