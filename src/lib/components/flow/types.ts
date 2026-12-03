import type { StepOverlay } from '#lib/shared/flow-overlay.js';
import type { FlowStep } from '#lib/shared/types.js';

/** `why`: for the failed step, why it failed, in words. */
export type StepNodeData = { step: FlowStep; overlay?: StepOverlay; why?: string };
export type TerminalNodeData = { label: string; sub?: string; status?: string };
