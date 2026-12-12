// Checks the files a Mock PLC is described with before they are used, without a Mock PLC or an EWM:
//   bun run mfs:check <name or file> [telegrams]
//   bun run mfs:check --all
// <name or file> is a telegram layout, a setup or a scenario: its name (demo, sap-example, putaway) or the path
// of its file. The command says what is wrong with it, references to the other files included (a scenario's
// points and devices in its setup, a setup's ids in its telegram layout), or sums up what it holds.
// [telegrams], for a layout: a text file with telegrams from a real system, one per line (empty lines and lines
// starting with # are skipped). Each is held against the layout, and the place where it stops fitting is named.
// --all checks every layout, setup and scenario of the repository.
// A path that is not absolute counts from the repository root, wherever the command is typed: `bun run` starts
// a script in the folder of package.json and does not say where it was called from.
//   bun run mfs:schema   writes schemas/*.schema.json, the JSON Schemas editors check these files with.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { checkTelegram, describeCheck, describeLayout } from './layout-check.mts';
import { enteringHus, SCENARIO_NAME, ScenarioSchema, validateScenario } from './scenario.mts';
import { jsonSchemaOf, SCHEMA_KINDS, schemaFileName } from './schemas.mts';
import { loadLayout, loadSetup, SETUP_NAME, setupProblems, SetupSchema } from './setup.mts';
import { TelegramLayoutSchema } from './telegram.mts';

const mfsDir = fileURLToPath(new URL('./', import.meta.url));
const from = fileURLToPath(new URL('../../', import.meta.url));

class Problem extends Error {}

/** What a file is: told by where it lies or, for a file elsewhere, by what it holds. */
type Kind = 'layout' | 'setup' | 'scenario';
const fileOf: Record<Kind, (name: string) => string> = {
	layout: (name) => resolve(mfsDir, 'layouts', `${name}.telegram.json`),
	setup: (name) => resolve(mfsDir, 'setups', name, 'setup.json'),
	scenario: (name) => resolve(mfsDir, 'scenarios', `${name}.json`)
};
const KINDS: Kind[] = ['layout', 'setup', 'scenario'];

function readJsonFile(file: string): unknown {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch (error) {
		throw new Problem(
			`${file} is not JSON: ${error instanceof Error ? error.message : String(error)}`
		);
	}
}

function parsed<T>(file: string, schema: z.ZodType<T>, json: unknown): T {
	const result = schema.safeParse(json);
	if (!result.success) throw new Problem(`${file} is invalid:\n${z.prettifyError(result.error)}`);
	return result.data;
}

/** The other file a file names (a setup's layout, a scenario's setup), or why it cannot be used. */
function named<T>(file: string, what: string, load: () => T): T {
	try {
		return load();
	} catch (error) {
		throw new Problem(
			`${file}: ${what} cannot be used: ${error instanceof Error ? error.message : String(error)}`
		);
	}
}

function listed(file: string, problems: string[]): void {
	if (problems.length > 0) throw new Problem(`${file} is invalid:\n- ${problems.join('\n- ')}`);
}

function kindOf(file: string, json: unknown): Kind {
	const keys = z.record(z.string(), z.unknown()).safeParse(json).data ?? {};
	if ('interfaceType' in keys) return 'layout';
	if ('steps' in keys) return 'scenario';
	if ('devices' in keys || 'plcs' in keys) return 'setup';
	throw new Problem(
		`${file} is neither a telegram layout (interfaceType), a setup (plcs, devices) nor a scenario (steps)`
	);
}

/** The file an argument stands for: a name in layouts/, setups/ or scenarios/, or a path. */
function find(given: string): { file: string; kind?: Kind } {
	const byName = /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(given)
		? KINDS.map((kind) => ({ kind, file: fileOf[kind](given) })).filter(({ file }) =>
				existsSync(file)
			)
		: [];
	if (byName.length > 1)
		throw new Problem(
			`"${given}" is ${byName.map(({ kind }) => `a ${kind}`).join(' and ')}: give the path of the file you mean\n${byName.map(({ file }) => `- ${file}`).join('\n')}`
		);
	const [only] = byName;
	if (only) return only;
	const file = resolve(from, given);
	if (!existsSync(file))
		throw new Problem(
			`no "${given}": neither the name of a layout, setup or scenario in ${mfsDir} nor a file`
		);
	return { file };
}

function checkLayout(file: string, json: unknown, telegramFile: string | undefined): string {
	const layout = parsed(file, TelegramLayoutSchema, json);
	const lines = [`${file}: the layout is consistent.`, '', describeLayout(layout)];
	if (telegramFile === undefined) return lines.join('\n');
	if (!existsSync(telegramFile)) throw new Problem(`no file ${telegramFile}`);
	// Only the line ends are cut off: spaces at the end of a telegram are part of it. A line starting with #
	// is a comment, unless telegrams of this layout start with that character.
	const comment = (line: string) => layout.start !== '#' && line.startsWith('#');
	const telegrams = readFileSync(telegramFile, 'utf8')
		.split(/\r?\n/)
		.filter((line) => line !== '' && !comment(line));
	// Nothing checked is not a layout that fits.
	if (telegrams.length === 0)
		throw new Problem(`${telegramFile} holds no telegrams: nothing was checked`);
	const checks = telegrams.map((telegram) => checkTelegram(layout, telegram));
	lines.push('', `Telegrams from ${telegramFile}:`, '');
	for (const one of checks) lines.push(describeCheck(one, layout.fill), '');
	const wrong = checks.filter((one) => one.problems.length > 0).length;
	if (wrong > 0) {
		console.log(lines.join('\n'));
		throw new Problem(`${wrong} of ${checks.length} telegrams do not fit the layout.`);
	}
	lines.push(`All ${checks.length} telegrams fit the layout.`);
	return lines.join('\n');
}

function checkSetup(file: string, json: unknown): string {
	const setup = parsed(file, SetupSchema, json);
	const layout = named(file, `telegram layout "${setup.telegramLayout}"`, () =>
		loadLayout(setup.telegramLayout)
	);
	// A setup is found by its folder: the Mock PLC and the scenarios name it so, and the app lists folders.
	const folder = basename(dirname(file));
	listed(file, [
		...(basename(file) === 'setup.json'
			? []
			: ["the file must be called setup.json, in a folder of the setup's name"]),
		...(SETUP_NAME.test(folder)
			? []
			: [
					`the folder "${folder}" is no setup name (lower case letters, digits and hyphens): the app would not list it`
				]),
		...(setup.name === folder
			? []
			: [
					`"name" is "${setup.name}", but the folder is "${folder}": scenarios written for either would be refused`
				]),
		...setupProblems(setup, layout)
	]);
	const count = (type: string) => setup.devices.filter((device) => device.type === type).length;
	return [
		`${file}: the setup is consistent.`,
		'',
		`${setup.name}: EWM is ${setup.ewm}, telegram layout ${setup.telegramLayout} (${layout.interfaceType})`,
		...setup.plcs.map((plc) => {
			const devices = setup.devices.filter((device) => device.plc === plc.id);
			return `  ${plc.id}: ${devices.map((device) => device.id).join(', ') || 'no devices'}`;
		}),
		`  points ${setup.points.length}, conveyors ${count('conveyor')}, identification points ${count('id-point')}, transfer cars ${count('transfer-car')}, stacker cranes ${count('stacker-crane')}`,
		setup.view ? '  drawn on the page' : '  no view: runs, but is not drawn on the page'
	].join('\n');
}

function checkScenario(file: string, json: unknown): string {
	const scenario = { name: basename(file, '.json'), ...parsed(file, ScenarioSchema, json) };
	const setup = named(file, `setup "${scenario.setup}"`, () => loadSetup(scenario.setup));
	listed(file, [
		// The Mock PLC lists every file in scenarios/ by its name, and one bad name fails the whole list.
		...(SCENARIO_NAME.test(scenario.name)
			? []
			: [
					`the file name "${scenario.name}" is no scenario name (lower case letters, digits and hyphens, at most 63): the Mock PLC would refuse it, and with it the list of all scenarios`
				]),
		...validateScenario(scenario, setup)
	]);
	const hus = enteringHus(scenario);
	return [
		`${file}: the scenario is consistent.`,
		'',
		scenario.title,
		`  setup ${scenario.setup}; runs ${scenario.modes.includes('ewm') ? 'against a real EWM' : 'only with the simulated EWM'}${scenario.modes.length > 1 ? ' and with the simulated one' : ''}`,
		`  ${scenario.steps.length} steps, ${scenario.expect.length} expected results, HUs ${hus.join(', ') || 'none'}`
	].join('\n');
}

/** Checks one file and returns what to say about it. Throws a Problem with everything that is wrong. */
function check(given: string, telegrams?: string): string {
	const found = find(given);
	const json = readJsonFile(found.file);
	const kind = found.kind ?? kindOf(found.file, json);
	if (telegrams !== undefined && kind !== 'layout')
		throw new Problem(`telegrams are held against a telegram layout; ${found.file} is a ${kind}`);
	if (kind === 'layout')
		return checkLayout(found.file, json, telegrams && resolve(from, telegrams));
	return kind === 'setup' ? checkSetup(found.file, json) : checkScenario(found.file, json);
}

/** Every layout, setup and scenario of the repository, by its file. */
function allFiles(): string[] {
	const names = (dir: string, ending: string) =>
		readdirSync(resolve(mfsDir, dir))
			.filter((entry) => entry.endsWith(ending))
			.map((entry) => entry.slice(0, -ending.length));
	return [
		...names('layouts', '.telegram.json').map(fileOf.layout),
		...readdirSync(resolve(mfsDir, 'setups'))
			.map(fileOf.setup)
			.filter((file) => existsSync(file)),
		...names('scenarios', '.json').map(fileOf.scenario)
	];
}

function writeSchemas(print: string | undefined): void {
	const kinds = SCHEMA_KINDS.filter((kind) => print === undefined || kind === print);
	if (kinds.length === 0)
		throw new Problem(`no schema "${print}": there are ${SCHEMA_KINDS.join(', ')}`);
	for (const kind of kinds) {
		const file = resolve(mfsDir, 'schemas', schemaFileName(kind));
		// As the project's formatter writes it: the files are checked in, and the format check reads them too.
		const text = execFileSync(
			resolve(from, 'node_modules/.bin/oxfmt'),
			['--stdin-filepath', file],
			{
				cwd: from,
				encoding: 'utf8',
				// Spread out, one key per line: the formatter keeps that and only joins short lists.
				input: JSON.stringify(jsonSchemaOf(kind), null, '\t')
			}
		);
		if (print === undefined) {
			writeFileSync(file, text);
			console.log(`written: ${file}`);
		} else process.stdout.write(text);
	}
}

function main([first, second]: string[]): void {
	if (first === '--write-schema') return writeSchemas(undefined);
	if (first === '--print-schema') return writeSchemas(second ?? '');
	if (first === '--all') {
		const failed: string[] = [];
		for (const file of allFiles())
			try {
				check(file);
				console.log(`ok  ${relative(from, file)}`);
			} catch (error) {
				if (!(error instanceof Problem)) throw error;
				failed.push(error.message);
				console.log(`✗   ${relative(from, file)}`);
			}
		if (failed.length > 0) throw new Problem(`\n${failed.join('\n\n')}`);
		return;
	}
	if (!first)
		throw new Problem(
			'usage: bun run mfs:check <layout, setup or scenario: name or file> [file with telegrams]\n       bun run mfs:check --all\nA path that is not absolute counts from the repository root.'
		);
	console.log(check(first, second));
}

try {
	main(process.argv.slice(2));
} catch (error) {
	if (!(error instanceof Problem)) throw error;
	console.error(error.message);
	process.exitCode = 1;
}
