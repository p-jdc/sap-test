import { testsOfProcess } from '#lib/shared/process-view.js';
import {
	stepTitle,
	type LinkAbout,
	type LinkedTest,
	type ProcessCoverage,
	type ProcessOutline,
	type SignavioCoverage
} from '#lib/shared/signavio.js';
import type { SpecFile, TestStatus } from '#lib/shared/types.js';

// Which tests cover which steps of the imported processes. The links are written in the specs
// (a Playwright annotation of type `signavio`, read by spec-parser.ts), so they travel with the
// tests in Git; nothing about them is stored in the app.

/** Adds a test to a list once: two links of one test to the same place count as one. */
function add(list: LinkedTest[], test: LinkedTest): LinkedTest[] {
	if (!list.some((t) => t.key === test.key && t.line === test.line)) list.push(test);
	return list;
}

/**
 * Sorts the links of all specs to the imported processes. `latest` gives a test's latest result by
 * its key. A link to a step the stored process does not have is kept as lost, and a link to a
 * model that is not imported is listed apart: neither disappears.
 */
export function signavioCoverage(
	processes: { id: string; outline: ProcessOutline }[],
	specs: SpecFile[],
	latest: ReadonlyMap<string, TestStatus> = new Map()
): SignavioCoverage {
	const known = new Map(
		processes.map((p) => [p.id, new Set(p.outline.steps.map((s) => s.id))] as const)
	);
	const coverage = new Map<string, ProcessCoverage>(
		processes.map((p) => [p.id, { steps: [], tasks: 0, whole: [], lost: [] }])
	);
	// By model, then by step. Maps, not objects: a BPMN ID may be "constructor".
	const found = new Map<string, Map<string, LinkedTest[]>>();
	const lost = new Map<string, Map<string, LinkedTest[]>>();
	const elsewhere = new Map<string, LinkedTest[]>();

	for (const spec of specs) {
		for (const test of spec.tests) {
			if (!test.covers) continue;
			const linked: LinkedTest = {
				key: test.key,
				file: test.file,
				title: test.titlePath.join(' › '),
				line: test.line
			};
			const status = test.dynamic ? undefined : latest.get(test.key);
			if (status) linked.status = status;
			for (const link of test.covers) {
				const process = coverage.get(link.model);
				if (!process) {
					elsewhere.set(link.model, add(elsewhere.get(link.model) ?? [], linked));
				} else if (link.step === undefined) {
					add(process.whole, linked);
				} else if (known.get(link.model)?.has(link.step)) {
					const steps = found.get(link.model) ?? new Map<string, LinkedTest[]>();
					steps.set(link.step, add(steps.get(link.step) ?? [], linked));
					found.set(link.model, steps);
				} else {
					const steps = lost.get(link.model) ?? new Map<string, LinkedTest[]>();
					steps.set(link.step, add(steps.get(link.step) ?? [], linked));
					lost.set(link.model, steps);
				}
			}
		}
	}
	for (const [model, steps] of lost) {
		const process = coverage.get(model);
		if (process) process.lost = [...steps].map(([step, tests]) => ({ step, tests }));
	}
	for (const { id, outline } of processes) {
		const process = coverage.get(id);
		const steps = found.get(id);
		if (!process || !steps) continue;
		// In the order of the flow, as the page lists the steps.
		process.steps = outline.steps.flatMap((s) => {
			const tests = steps.get(s.id);
			return tests ? [{ step: s.id, tests }] : [];
		});
		process.tasks = outline.steps.filter((s) => s.kind === 'task' && steps.has(s.id)).length;
	}
	return {
		processes: Object.fromEntries(coverage),
		elsewhere: [...elsewhere].map(([model, tests]) => ({ model, tests }))
	};
}

/**
 * What a run of a process's tests is given: the tests linked to it, or to one of its steps, each
 * once as `file:line`, and what the selection is called. A file whose tests are all linked is
 * given as the file, which keeps the list short. No files when nothing is linked.
 */
export function linkedSelection(
	process: { model: { id: string; name: string }; outline: ProcessOutline },
	specs: SpecFile[],
	step?: string
): { files: string[]; about: string; link: LinkAbout } {
	const { id, name } = process.model;
	const coverage = signavioCoverage([{ id, outline: process.outline }], specs);
	const tests = testsOfProcess(coverage.processes[id], step);
	const inStep = process.outline.steps.find((s) => s.id === step);
	// A step the process no longer has is named by its ID: tests may still be linked to it.
	const stepName = inStep ? `"${stepTitle(inStep)}"` : step;
	const lines = new Map<string, Set<number>>();
	for (const t of tests) lines.set(t.file, (lines.get(t.file) ?? new Set<number>()).add(t.line));
	const files = [...lines].flatMap(([file, chosen]) => {
		const all = new Set(specs.find((s) => s.file === file)?.tests.map((t) => t.line));
		return chosen.size === all.size ? [file] : [...chosen].map((line) => `${file}:${line}`);
	});
	return {
		files,
		// For the activity list, which stays English (#169); `link` for a sentence in any language.
		about:
			step === undefined
				? `the process "${name}"`
				: `the step ${stepName} of the process "${name}"`,
		link:
			step === undefined
				? { process: name }
				: {
						process: name,
						step: inStep
							? { name: stepTitle(inStep), labelled: true }
							: { name: step, labelled: false }
					}
	};
}
