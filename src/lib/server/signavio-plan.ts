import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { slug } from '#lib/shared/slug.js';
import { TESTS_ROOT, within } from './paths.js';
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';
import { BLANK_SEED, PLAN_NAME, SIGNED_IN_SEED } from './planner-rules.js';
import { signInSystems } from './systems.js';
import { processPaths, type ProcessPath } from '#lib/shared/process-paths.js';
import {
	PROCESS_LINK_TEXT,
	processLinkText,
	stepFacts,
	stepTitle,
	type ImportedProcessDetail,
	type MessageEnd,
	type ProcessOutline,
	type ProcessPlanResult,
	type ProcessStep
} from '#lib/shared/signavio.js';
import type { SignInSystemInfo } from '#lib/shared/types.js';

/**
 * Writes the plan skeleton of an imported process into sap-tests/specs: one scenario per path
 * through the diagram, its steps the names of the diagram's tasks. A diagram is no test case: the
 * planner agent, or a person, adds screens, data and expected results by exploring the system.
 */

const SPECS_DIR = resolve(TESTS_ROOT, 'specs');

/**
 * The start of the plan written from a model: `signavio-<model ID>-`. Signavio writes its IDs in
 * lower case; a plan's name has no capitals, so an ID with capitals is written without them.
 */
const prefix = (model: string) => `signavio-${model.toLowerCase()}-`;

/** The longest plan name without its ending (planner-rules.ts, PLAN_NAME). */
const NAME_LENGTH = 81;

/** The plan written from a model before, relative to sap-tests, found by its prefix. */
export function planOf(model: string): string | undefined {
	if (!existsSync(SPECS_DIR)) return undefined;
	const name = readdirSync(SPECS_DIR)
		.toSorted()
		.find((n) => n.startsWith(prefix(model)) && PLAN_NAME.test(n));
	return name && `specs/${name}`;
}

/** What the plan needs of a system of systems.json. */
type PlanSystem = Pick<SignInSystemInfo, 'id' | 'title'>;

/** One line without what would end a link or a code span: the names come from the diagram. */
const oneLine = (text: string) => text.replaceAll(/\s+/g, ' ').trim();
const plain = (text: string) => oneLine(text).replaceAll(/[`[\]]/g, "'");

const words = (text: string) =>
	text
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, ' ')
		.trim();

/** The system of systems.json a lane or pool names: by its ID or its title, as whole words. */
function systemOf(name: string | undefined, systems: PlanSystem[]) {
	const lane = name ? ` ${words(name)} ` : '';
	return systems.find((s) =>
		[s.id, s.title].some((n) => words(n) !== '' && lane.includes(` ${words(n)} `))
	);
}

const where = (step: ProcessStep) =>
	[step.pool, step.lane]
		.filter(Boolean)
		.map((n) => plain(n ?? ''))
		.join(' · ');

/** The lines of one scenario: the steps a test does or checks, with the link a test names. */
function scenarioSteps(model: string, path: ProcessPath): string[] {
	const lines: string[] = [];
	const add = (text: string) => lines.push(`${lines.length + 1}. ${text}`);
	// An ID is written as it is in the diagram: only one that reads as a link is written at all.
	const link = (step: ProcessStep) => {
		const text = processLinkText(model, step.id);
		return PROCESS_LINK_TEXT.test(text)
			? `(link \`${text}\`)`
			: '(no link: its ID cannot be named)';
	};
	const last = path.steps.at(-1)?.step;
	for (const { step, taken } of path.steps) {
		const title = plain(stepTitle(step));
		const lane = where(step) ? `, lane ${where(step)}` : '';
		switch (step.kind) {
			case 'task':
				add(`${title}${lane} ${link(step)}`);
				break;
			case 'subprocess':
				add(`Sub-process: ${title}${lane} ${link(step)}`);
				break;
			case 'event':
				add(`Event: ${title}${lane} ${link(step)}`);
				break;
			case 'gateway':
				// A split into parallel branches, or a join: nothing a test decides.
				if (taken) add(`Decision "${title}": take the branch ${plain(taken)} ${link(step)}`);
				break;
			case 'start':
				if (step.name) add(`Starting point: ${title}${lane}`);
				break;
			case 'end':
				// An end inside a sub-process, or of one parallel branch, is not the end of the scenario.
				if (step.name && step === last) add(`The process ends - expect: ${title}`);
				else if (step.name && step.inside === undefined) add(`A branch ends - expect: ${title}`);
				break;
		}
	}
	if (path.ends === 'loop' && path.back)
		add(
			`The flow returns to "${plain(stepTitle(path.back))}" - expect: the process goes on from there as in the main path`
		);
	return lines;
}

/** The longest text of the diagram written into the plan in one piece. */
const DESCRIPTION_LENGTH = 600;
const short = (text: string) => {
	const line = plain(text);
	return line.length > DESCRIPTION_LENGTH
		? `${line.slice(0, DESCRIPTION_LENGTH - 1).trimEnd()}…`
		: line;
};

const linkOf = (model: string, step: ProcessStep) => {
	const text = processLinkText(model, step.id);
	return PROCESS_LINK_TEXT.test(text) ? ` (link \`${text}\`)` : '';
};

/**
 * What the diagram says about its steps beyond their names, each step once: its description,
 * Signavio's attributes, the data it reads and writes, its IT systems and notes. People wrote
 * these texts in Signavio; they are written as one line each, as what the diagram says.
 */
function stepDetails(model: string, outline: ProcessOutline): string[] {
	const lines: string[] = [];
	for (const step of outline.steps) {
		const { details } = step;
		if (!details) continue;
		const facts = [
			...(details.documentation ? [`Description: ${short(details.documentation)}`] : []),
			...stepFacts(details).map(
				(f) => `${f.technical ? `\`${plain(f.label)}\`` : f.label}: ${short(f.value)}`
			)
		];
		if (facts.length === 0) continue;
		lines.push(
			`- **${plain(stepTitle(step))}**${linkOf(model, step)}`,
			...facts.map((f) => `  - ${f}`)
		);
	}
	return lines;
}

/** The messages between pools, as lines. */
function messageLines(outline: ProcessOutline): string[] {
	const byId = new Map(outline.steps.map((s) => [s.id, s]));
	const end = ({ step, pool }: MessageEnd) => {
		const found = step === undefined ? undefined : byId.get(step);
		if (!found) return pool ? `pool "${plain(pool)}"` : 'a pool without a name';
		return `"${plain(stepTitle(found))}"${found.pool ? ` (${plain(found.pool)})` : ''}`;
	};
	return (outline.messages ?? []).map(
		(m) => `- ${end(m.from)} to ${end(m.to)}${m.label ? `: ${plain(m.label)}` : ''}`
	);
}

export interface PlanInput {
	process: ImportedProcessDetail;
	systems: PlanSystem[];
	writtenOn: string;
}

/** The plan, and how many scenarios it has. */
export function renderProcessPlan(input: PlanInput): { text: string; scenarios: number } {
	const { model, outline } = input.process;
	const name = plain(model.name) || `Signavio model ${model.id}`;
	const { paths, more } = processPaths(outline);
	const lanes = [
		...new Map(
			outline.steps
				.filter((s) => s.lane || s.pool)
				.map((s) => [where(s), systemOf(s.lane, input.systems) ?? systemOf(s.pool, input.systems)])
		)
	];
	// The IT systems drawn at the steps, each once, with the system of systems.json it names.
	const itSystems = [
		...new Map(
			outline.steps
				.flatMap((s) => s.details?.data ?? [])
				.filter((d) => d.kind === 'system')
				.map((d) => [plain(d.name), systemOf(d.name, input.systems)])
		)
	];
	const matched = [
		...new Set([...lanes, ...itSystems].flatMap(([, system]) => (system ? [system] : [])))
	];
	const [only] = matched;
	const seed =
		matched.length === 1 && only
			? `\`${SIGNED_IN_SEED}\` (project \`${only.id}\`)`
			: `\`${BLANK_SEED}\``;
	const lines = [
		`# ${name}`,
		'',
		'## Application Overview',
		'',
		`Written on ${input.writtenOn} from the SAP Signavio model [${name}](${model.link})${model.revision === undefined ? '' : `, revision ${model.revision}`}, as imported on ${input.process.importedAt.slice(0, 10)}.`,
		'',
		'**Not explored yet.** A diagram is no test case. The scenarios are the paths through the diagram: the main path, and one for each branch of a decision. The steps are the names of its tasks. They name no screens, controls, data or expected results: explore the running application (planner agent, or by hand) to add them, and check the plan before code is written from it. Edit the plan here, not in Signavio: writing it again replaces this file only when asked to.',
		'',
		...(model.description
			? [`**The model's description in Signavio:** ${short(model.description)}`, '']
			: []),
		...outline.pools.flatMap((p) =>
			p.documentation
				? [`**Description${p.name ? ` of ${plain(p.name)}` : ''}:** ${short(p.documentation)}`, '']
				: []
		),
		`**Links.** Each step ends with its link. A test that covers a step names it in its details, so that the Processes page shows the test on that step: \`{ annotation: { type: 'signavio', description: '<link>' } }\`. A test for the process as a whole names \`${processLinkText(model.id)}\`.`,
		''
	];
	if (lanes.length > 0) {
		lines.push('**Lanes:**', '');
		for (const [lane, system] of lanes)
			lines.push(
				`- ${lane}${system ? `: system \`${system.id}\` (${plain(system.title)}) of systems.json` : ''}`
			);
		lines.push('');
	}
	if (itSystems.length > 0) {
		lines.push('**IT systems in the diagram:**', '');
		for (const [itSystem, system] of itSystems)
			lines.push(
				`- ${itSystem}${system ? `: system \`${system.id}\` (${plain(system.title)}) of systems.json` : ''}`
			);
		lines.push('');
	}
	if (matched.length > 1)
		lines.push(
			'The diagram names more than one system. A test signs in to one: split a scenario where the lane changes to another system, or say here how the systems are chained.',
			''
		);
	const messages = messageLines(outline);
	if (messages.length > 0) lines.push('**Messages between pools:**', '', ...messages, '');
	const details = stepDetails(model.id, outline);
	if (details.length > 0)
		lines.push(
			'### What the diagram says about its steps',
			'',
			'Written by people in Signavio, each step once: its description, the attributes the workspace keeps for it (named by their ID there), the data and IT systems drawn at it, and its notes. They say where to look and what to expect; whether the application behaves so is found by exploring it.',
			'',
			...details,
			''
		);
	if (more > 0)
		lines.push(
			`**Not all branches.** ${more} more ${more === 1 ? 'branch of a decision has' : 'branches of decisions have'} no scenario: the diagram has more than this plan lists. Add the ones that matter by hand.`,
			''
		);
	lines.push('## Test Scenarios', '', `### 1. ${name}`, '', `**Seed:** ${seed}`, '');
	if (paths.length === 0) lines.push('The diagram has no steps.', '');
	for (const [i, path] of paths.entries()) {
		const steps = scenarioSteps(model.id, path);
		lines.push(
			`#### 1.${i + 1}. ${plain(path.name)}`,
			'',
			'**Steps:**',
			'',
			...(steps.length > 0 ? steps : ['(no task on this path)']),
			''
		);
	}
	return { text: `${lines.join('\n').trimEnd()}\n`, scenarios: paths.length };
}

/**
 * Writes the plan of an imported process. A plan written from the model before is kept, whatever
 * the model is called now, unless `replace` says otherwise: a person may have worked on it.
 */
export function writeProcessPlan(
	process: ImportedProcessDetail,
	replace: boolean,
	now: Date = new Date()
): ProcessPlanResult {
	const start = prefix(process.model.id);
	const rel =
		planOf(process.model.id) ??
		`specs/${start}${slug(process.model.name).slice(0, Math.max(0, NAME_LENGTH - start.length))}`.replace(
			/-$/,
			''
		) + '.plan.md';
	const full = within(TESTS_ROOT, rel);
	if (!full || !PLAN_NAME.test(rel.slice('specs/'.length)))
		throw new Error(texts(requestLang()).server.signavio.noPlanName(process.model.id));
	const plan = renderProcessPlan({
		process,
		systems: signInSystems(),
		writtenOn: now.toISOString().slice(0, 10)
	});
	const exists = existsSync(full);
	if (exists && !replace) return { file: rel, outcome: 'kept', scenarios: plan.scenarios };
	mkdirSync(SPECS_DIR, { recursive: true });
	writeFileSync(full, plan.text);
	return { file: rel, outcome: exists ? 'replaced' : 'written', scenarios: plan.scenarios };
}
