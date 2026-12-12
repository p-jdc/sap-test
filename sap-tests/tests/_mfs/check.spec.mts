// KI-generiert, geprüft von: <Name>
// `bun run mfs:check` for setups and scenarios (mfs/check.mts), and the JSON Schemas editors check the Mock
// PLC's files with (mfs/schemas.mts). Telegram layouts and telegrams held against them: layout-check.spec.mts.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { test, expect } from '../../sap-plugin';
import { jsonSchemaOf, SCHEMA_KINDS, schemaFileName } from '../../mfs/schemas.mts';

const mfsDir = new URL('../../mfs/', import.meta.url);
const script = fileURLToPath(new URL('check.mts', mfsDir));
const read = (path: string) =>
	z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(new URL(path, mfsDir), 'utf8')));
const putaway = read('scenarios/putaway.json');
const example = read('setups/sap-example/setup.json');
/** Runs the command as typed in the repository. */
const command = (...args: string[]) =>
	spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
/** A file of one's own, outside the repository; `folder` puts it in a folder of that name. */
const written = (name: string, content: unknown, folder = '') => {
	const dir = join(mkdtempSync(join(tmpdir(), 'mfs-check-')), folder);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, name);
	writeFileSync(file, JSON.stringify(content));
	return file;
};

test('a scenario by its name is checked against its setup and summed up', () => {
	const checked = command('retrieval-pick-point');

	expect(checked.stdout).toContain(
		'scenarios/retrieval-pick-point.json: the scenario is consistent.'
	);
	expect(checked.stdout).toContain('setup sap-example; runs only with the simulated EWM');
	expect(checked.stdout).toMatch(/\d+ steps, \d+ expected results, HUs A\n/);
	expect(checked.status).toBe(0);
	expect(command('putaway-ewm').stdout).toContain('runs against a real EWM');
});

test('a scenario file with a mistyped key, or a point its setup does not have, is refused with the place', () => {
	const mistyped = command(
		written('typo.json', { ...putaway, steps: [{ enter: 'A' }, { wiat: { hu: 'A', at: 'bin' } }] })
	);
	expect(mistyped.stderr).toContain('typo.json is invalid:');
	expect(mistyped.stderr).toContain('steps');
	expect(mistyped.status).toBe(1);

	const references = command(
		written('references.json', {
			...putaway,
			steps: [
				{ enter: 'A', at: 'NOWHERE' },
				{ wait: { hu: 'B', at: 'bin' } },
				{ device: 'SRM9', status: 'DOWN' }
			]
		})
	);
	expect(references.stderr).toContain(
		[
			'references.json is invalid:',
			'- step 1: unknown point "NOWHERE"',
			'- step 2: HU B is used before it enters',
			'- step 3: unknown device "SRM9"'
		].join('\n')
	);
	expect(references.status).toBe(1);

	const noSetup = command(written('elsewhere.json', { ...putaway, setup: 'not-here' }));
	expect(noSetup.stderr).toContain('elsewhere.json: setup "not-here" cannot be used:');
	expect(noSetup.status).toBe(1);
});

test('a setup by its name is checked with its telegram layout and summed up', () => {
	const checked = command('sap-example');

	expect(checked.stdout).toContain('setups/sap-example/setup.json: the setup is consistent.');
	expect(checked.stdout).toContain('sap-example: EWM is EWM1, telegram layout demo (DEMO)');
	expect(checked.stdout).toContain('  CONS: CV-GR, IP, CV-CLR, TCAR');
	expect(checked.stdout).toContain(
		'points 11, conveyors 2, identification points 1, transfer cars 1, stacker cranes 3'
	);
	expect(checked.status).toBe(0);
});

test('a setup file is refused for what is wrong in itself and with its telegram layout', () => {
	const devices = z.array(z.record(z.string(), z.unknown())).parse(example.devices);
	const broken = command(
		written(
			'setup.json',
			{
				...example,
				ewm: 'EWM-TOO-LONG',
				devices: devices.map((device) =>
					device.id === 'SRM1' ? { ...device, plc: 'SRM9', infeed: 'NOWHERE' } : device
				)
			},
			'sap-example'
		)
	);
	expect(broken.stderr).toContain(
		[
			'setup.json is invalid:',
			'- SRM1: unknown PLC "SRM9"',
			'- SRM1: unknown point "NOWHERE"',
			'- "EWM-TOO-LONG" is longer than the sender field (4 characters)'
		].join('\n')
	);
	expect(broken.status).toBe(1);

	const noLayout = command(
		written('setup.json', { ...example, telegramLayout: 'not-here' }, 'sap-example')
	);
	expect(noLayout.stderr).toContain('setup.json: telegram layout "not-here" cannot be used:');
	expect(noLayout.status).toBe(1);
});

test('a file or folder name the Mock PLC or the app would not take is a problem, as is a setup named unlike its folder', () => {
	// In scenarios/ this file would fail the list of all scenarios.
	const scenario = command(written('Putaway_2.json', putaway));
	expect(scenario.stderr).toContain(
		'- the file name "Putaway_2" is no scenario name (lower case letters, digits and hyphens, at most 63): the Mock PLC would refuse it, and with it the list of all scenarios'
	);
	expect(scenario.status).toBe(1);

	const setup = command(written('warehouse.json', example, 'Hall_7'));
	expect(setup.stderr).toContain(
		[
			'warehouse.json is invalid:',
			"- the file must be called setup.json, in a folder of the setup's name",
			'- the folder "Hall_7" is no setup name (lower case letters, digits and hyphens): the app would not list it',
			'- "name" is "sap-example", but the folder is "Hall_7": scenarios written for either would be refused'
		].join('\n')
	);
	expect(setup.status).toBe(1);

	// The same setup in a folder of its name has nothing wrong.
	expect(command(written('setup.json', example, 'sap-example')).status).toBe(0);
});

test('what a file is shows by what it holds; telegrams only go with a layout', () => {
	const neither = command(written('notes.json', { remark: 'nothing the Mock PLC reads' }));
	expect(neither.stderr).toContain(
		'notes.json is neither a telegram layout (interfaceType), a setup (plcs, devices) nor a scenario (steps)'
	);
	expect(neither.status).toBe(1);

	const noJson = written('broken.json', '');
	writeFileSync(noJson, '{ "title": ');
	expect(command(noJson).stderr).toContain('broken.json is not JSON:');

	const withTelegrams = command('putaway', 'telegrams.txt');
	expect(withTelegrams.stderr).toMatch(
		/^telegrams are held against a telegram layout; .*putaway\.json is a scenario$/m
	);
	expect(withTelegrams.status).toBe(1);
	expect(command().stderr).toContain('usage: bun run mfs:check');
});

test('--all checks every layout, setup and scenario of the repository', () => {
	const all = command('--all');
	const scenarios = readdirSync(new URL('scenarios/', mfsDir)).filter((file) =>
		file.endsWith('.json')
	);

	expect(all.stderr).toBe('');
	expect(all.status).toBe(0);
	const lines = all.stdout.trim().split('\n');
	expect(lines).toContain('ok  sap-tests/mfs/layouts/demo.telegram.json');
	expect(lines).toContain('ok  sap-tests/mfs/setups/sap-example/setup.json');
	for (const file of scenarios) expect(lines).toContain(`ok  sap-tests/mfs/scenarios/${file}`);
	expect(lines).toHaveLength(scenarios.length + 2);
});

test('a name or file that does not exist is refused', () => {
	const noName = command('no-such-name');
	expect(noName.stderr).toContain(
		'no "no-such-name": neither the name of a layout, setup or scenario in'
	);
	expect(noName.status).toBe(1);
	expect(command(join(tmpdir(), 'mfs-check-missing', 'missing.json')).status).toBe(1);
});

test('the JSON Schema files are the ones made from the code, character by character', () => {
	for (const kind of SCHEMA_KINDS) {
		const file = readFileSync(new URL(`schemas/${schemaFileName(kind)}`, mfsDir), 'utf8');

		// Out of step after a change to a schema: `bun run mfs:schema` writes the files again, formatted as the
		// project's formatter wants them.
		expect(JSON.parse(file), kind).toEqual(JSON.parse(JSON.stringify(jsonSchemaOf(kind))));
		expect(command('--print-schema', kind).stdout, kind).toBe(file);
	}
	expect(command('--print-schema', 'nothing').stderr).toContain(
		'no schema "nothing": there are telegram-layout, setup, scenario'
	);
});

// Whether a schema accepts the files is not checked here: that needs a JSON Schema validator (draft 2020-12),
// which the project does not have. Each file is read with the zod schema the JSON Schema is made from.
test('every layout, setup and scenario names its schema', () => {
	expect(read('layouts/demo.telegram.json').$schema).toBe('../schemas/telegram-layout.schema.json');
	expect(example.$schema).toBe('../../schemas/setup.schema.json');
	for (const file of readdirSync(new URL('scenarios/', mfsDir)))
		expect(read(`scenarios/${file}`).$schema, file).toBe('../schemas/scenario.schema.json');

	// What an editor flags: a key the file may not have, and a key it must have.
	expect(read('schemas/scenario.schema.json')).toMatchObject({
		additionalProperties: false,
		required: expect.arrayContaining(['title', 'description', 'setup', 'modes', 'steps'])
	});
	expect(read('schemas/scenario.schema.json').required).not.toContain('expect');
	expect(read('schemas/setup.schema.json')).toMatchObject({
		required: expect.arrayContaining(['name', 'telegramLayout', 'ewm', 'plcs', 'points', 'devices'])
	});
});
