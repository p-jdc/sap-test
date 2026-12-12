// KI-generiert, geprüft von: <Name>
// Checking a telegram layout before it is used (mfs/layout-check.mts, `bun run mfs:check`): where the fields
// sit, whether telegrams from a real system fit, and the JSON Schema editors check a layout file with.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { test, expect } from '../../sap-plugin';
import {
	checkTelegram,
	describeLayout,
	fieldPlaces,
	layoutJsonSchema,
	telegramLength
} from '../../mfs/layout-check.mts';
import { encode, TelegramLayoutSchema } from '../../mfs/telegram.mts';
import { foreign, foreignLayout } from './foreign-layout.mts';

const layoutsDir = new URL('../../mfs/layouts/', import.meta.url);
const demoJson = z
	.record(z.string(), z.unknown())
	.parse(JSON.parse(readFileSync(new URL('demo.telegram.json', layoutsDir), 'utf8')));
const demo = TelegramLayoutSchema.parse(demoJson);
const head = { sender: 'EWM1', receiver: 'CONS', seq: '7' };
const task = { hu: '112345678000004711', src: 'IP', dst: 'A1-IN', tanum: '42' };
/** A task telegram as the demo layout sends it, without start and end characters. */
const wt = encode(demo, 'WT', head, task).slice(1, -1);
const script = fileURLToPath(new URL('../../mfs/check-layout.mts', import.meta.url));
/** Runs the command as typed in the repository. */
const command = (...args: string[]) =>
	spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
const problemsOf = (input: unknown) =>
	TelegramLayoutSchema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];

test('every field of a telegram type has its place, counted from 1 as in a structure', () => {
	expect(fieldPlaces(demo, 'ACK')).toEqual([
		{ part: 'header', name: 'sender', from: 1, to: 4, length: 4, type: 'char' },
		{ part: 'header', name: 'receiver', from: 5, to: 8, length: 4, type: 'char' },
		{ part: 'header', name: 'seq', from: 9, to: 12, length: 4, type: 'numc' },
		{ part: 'header', name: 'type', from: 13, to: 16, length: 4, type: 'char' },
		{ part: 'body', name: 'ackseq', from: 17, to: 20, length: 4, type: 'numc' }
	]);
	expect(telegramLength(demo, 'WT')).toBe(wt.length);
	// With a fixed telegram length every type is that long, whatever its fields add up to.
	expect(telegramLength(foreignLayout, 'ALIVE')).toBe(90);

	const text = describeLayout(foreignLayout);
	expect(text).toContain(
		'Interface type FOREIGN: start none, end none, fill "."; a telegram ends after 90 characters'
	);
	expect(text).toContain('ALIVE (life telegram): 90 characters, 61 of them fill at the end');
	expect(text).toContain('TCONF (confirmation): 90 characters, 3 of them fill at the end');
	expect(text).toContain('\n    30-47    18  char  SOURCE\n');
	expect(describeLayout(demo)).toContain('ACK (acknowledgement): 20 characters');
});

test('a telegram that the layout itself would send fits, with or without its start and end characters', () => {
	for (const text of [wt, encode(demo, 'WT', head, task)]) {
		const check = checkTelegram(demo, text);
		expect(check).toMatchObject({ raw: wt, type: 'WT', problems: [], hints: [] });
		expect(check.values.map((entry) => [entry.name, entry.value])).toEqual([
			['sender', 'EWM1'],
			['receiver', 'CONS'],
			['seq', '0007'],
			['type', 'WT  '],
			['hu', '112345678000004711  '],
			['src', 'IP        '],
			['dst', 'A1-IN     '],
			['tanum', '000000000042']
		]);
	}
	const filled = encode(foreignLayout, 'TCONF', { SENDER: 'CONS', SEQU_NO: '1' }, { ERROR: '00' });
	expect(checkTelegram(foreignLayout, filled).problems).toEqual([]);
});

test('header fields of another length: the telegram type is found where it really stands', () => {
	// The real system has six characters for sender and receiver, the layout four.
	const check = checkTelegram(demo, `EWM1  CONS  0007WT  ${wt.slice(16)}`);

	expect(check.type).toBeUndefined();
	expect(check.problems).toEqual([
		'seq (characters 9-12) is numc in the layout but holds "NS  ": a field before it has another length, or the field is not numeric',
		'the type field "type" (characters 13-16) holds "0007", which is no telegram type of the layout (LIFE, ACK, WT, WTCO, SCAN, STAT). "WT" stands at character 17: the header fields before "type" are together 4 characters longer than the layout says?'
	]);
	expect(check.hints).toEqual([
		'receiver (characters 5-8) holds "  CO", with fill before the value: a field boundary before it may be off'
	]);
});

test('a telegram longer or shorter than its type says names what is left over or where it ends', () => {
	expect(checkTelegram(demo, `${wt}PAL1`).problems).toEqual([
		'telegram WT has 72 characters, 4 more than the layout says (68): "PAL1" follows the last character. A field is missing in the layout, or one is too short'
	]);
	expect(checkTelegram(demo, wt.slice(0, 50)).problems).toEqual([
		'telegram WT has 50 characters, 18 fewer than the layout says (68): it ends in dst (characters 47-56). If it ended in fill characters, the file may have lost them (spaces at the end of a line)'
	]);
	expect(checkTelegram(demo, 'EWM1CONS').problems).toEqual([
		'8 characters, shorter than the header of the layout (16)'
	]);
});

test('with a fixed length, what lies behind the last field must be fill', () => {
	const alive = encode(foreignLayout, 'ALIVE', { SENDER: 'CONS', SEQU_NO: '1' });
	const withMore = `${alive.slice(0, 29)}X1${alive.slice(31)}`;

	expect(checkTelegram(foreignLayout, withMore).problems).toEqual([
		expect.stringMatching(
			/^characters 30-90 lie behind the last field \(HANDSHAKE\) and should be fill, but hold "X1\.+": a field is missing in the layout$/
		)
	]);
});

test('a binary character is named with its place', () => {
	const binary = `${wt.slice(0, 20)}\u0001${wt.slice(21)}`;

	expect(checkTelegram(demo, binary).problems).toEqual([
		'character 21 ("\\u0001") is outside printable ASCII: the Mock PLC reads no binary fields'
	]);
});

test('a layout that would lose or mix up values is refused when read', () => {
	expect(
		problemsOf({
			...foreign,
			header: [...foreign.header, { name: 'SENDER', length: 1 }],
			telegrams: {
				...foreign.telegrams,
				TORDER: [...foreign.telegrams.TORDER, { name: 'DEST', length: 2 }]
			},
			roles: { ...foreign.roles, receiverField: 'SENDER' }
		})
	).toEqual([
		'the header has the field "SENDER" more than once',
		'telegram TORDER has the field "DEST" more than once',
		'roles.receiverField: "SENDER" is roles.senderField already'
	]);
});

test('framing characters that are also fill, or each other, are refused', () => {
	expect(problemsOf({ ...demoJson, start: '#', end: '#' })).toEqual([
		'start and end must be different characters'
	]);
	expect(problemsOf({ ...demoJson, fill: '\u0003' })).toEqual([
		'end: the fill character cannot also be the end character'
	]);
});

test('a code, handshake value or type name its field cannot carry is refused when read, not when sent', () => {
	const numeric = { name: 'ERROR', length: 2, type: 'numc' };
	expect(
		problemsOf({
			...foreign,
			header: foreign.header.map((def) =>
				def.name === 'HANDSHAKE' ? { ...def, type: 'numc' } : def
			),
			telegrams: {
				...foreign.telegrams,
				'A.': [],
				TCONF: [...foreign.telegrams.TCONF.slice(0, 3), numeric]
			},
			messages: {
				...foreign.messages,
				confirmation: { ...foreign.messages.confirmation, codes: { ok: '00', error: 'E1' } },
				scan: { ...foreign.messages.scan, codes: { ok: '00', error: '9.' } }
			}
		})
	).toEqual([
		'handshake.request: "R" is not digits only, but its field is numc',
		'handshake.confirm: "A" is not digits only, but its field is numc',
		'messages.confirmation.codes.error: "E1" is not digits only, but its field is numc',
		'messages.scan.codes.error: "9." has characters outside printable ASCII, or ends in the fill character',
		'telegram type "A." has characters outside printable ASCII, or ends in the fill character'
	]);
});

test('the JSON Schema file is the one made from the code, and the demo layout names it', () => {
	const file: unknown = JSON.parse(
		readFileSync(new URL('telegram-layout.schema.json', layoutsDir), 'utf8')
	);

	// Out of step after a change to the layout's schema: `bun run mfs:schema` writes it again.
	expect(file).toEqual(JSON.parse(JSON.stringify(layoutJsonSchema())));
	// What that command writes is the file character by character, so the format check accepts it too.
	expect(execFileSync(process.execPath, [script, '--print-schema'], { encoding: 'utf8' })).toBe(
		readFileSync(new URL('telegram-layout.schema.json', layoutsDir), 'utf8')
	);
	expect(demoJson).toMatchObject({ $schema: './telegram-layout.schema.json' });
	expect(file).toMatchObject({
		type: 'object',
		additionalProperties: false,
		required: expect.arrayContaining(['interfaceType', 'fill', 'header', 'telegrams', 'roles'])
	});
});

test('the command prints the places, checks a file of telegrams and ends with an error when one does not fit', () => {
	const dir = mkdtempSync(join(tmpdir(), 'mfs-check-'));
	const fitting = join(dir, 'fitting.txt');
	const mixed = join(dir, 'mixed.txt');
	writeFileSync(fitting, `# a task from the telegram log\n${wt}\n\n`);
	writeFileSync(mixed, `${wt}\r\n${wt}PAL1\r\n`);
	// From another folder, and with a caller's folder in the environment as some runners set it: neither counts.
	const run = (...args: string[]) =>
		spawnSync(process.execPath, [script, ...args], {
			encoding: 'utf8',
			cwd: dir,
			env: { ...process.env, INIT_CWD: dir }
		});

	const plain = execFileSync(process.execPath, [script, 'demo'], { encoding: 'utf8' });
	expect(plain).toContain('the layout is consistent.');
	expect(plain).toContain('WT (task): 68 characters');

	const good = run('demo', fitting);
	expect(good.stdout).toContain('All 1 telegrams fit the layout.');
	expect(good.status).toBe(0);

	const bad = run('demo', mixed);
	expect(bad.stdout).toContain('✗ telegram WT has 72 characters, 4 more than the layout says (68)');
	expect(bad.stdout).toContain('1 of 2 telegrams do not fit the layout.');
	expect(bad.status).toBe(1);

	// A layout file of one's own, by its path; a broken one is refused with every problem.
	const own = join(dir, 'own.telegram.json');
	writeFileSync(own, JSON.stringify({ ...demoJson, start: '#', end: '#' }));
	const refused = run(own);
	expect(refused.stderr).toContain('start and end must be different characters');
	expect(refused.status).toBe(1);
	expect(run('no-such-layout').stderr).toContain('no layout "no-such-layout"');

	// A path that is not absolute counts from the repository root, wherever the command is typed.
	const relative = run('sap-tests/mfs/layouts/demo.telegram.json');
	expect(relative.stdout).toContain('the layout is consistent.');
	expect(relative.status).toBe(0);
	expect(run('demo', 'fitting.txt').stderr).toMatch(/^no file .*sap-test.*fitting\.txt$/m);
});

test('a # starts a comment only where it cannot start a telegram, and no telegrams is an error', () => {
	const dir = mkdtempSync(join(tmpdir(), 'mfs-check-'));
	const hashed = join(dir, 'hashed.telegram.json');
	writeFileSync(hashed, JSON.stringify({ ...demoJson, start: '#', end: '$' }));
	const telegrams = join(dir, 'telegrams.txt');
	writeFileSync(telegrams, `#${wt}$\n#${wt}PAL1$\n`);
	const onlyComments = join(dir, 'comments.txt');
	writeFileSync(onlyComments, '# nothing but a remark\n\n');

	// With # as the start character these lines are telegrams, and the second does not fit.
	const checked = command(hashed, telegrams);
	expect(checked.stdout).toContain('1 of 2 telegrams do not fit the layout.');
	expect(checked.status).toBe(1);
	// For the demo layout the same lines are comments: nothing is left, which is not a pass.
	for (const file of [telegrams, onlyComments]) {
		const nothing = command('demo', file);
		expect(nothing.stderr, file).toContain('holds no telegrams: nothing was checked');
		expect(nothing.status, file).toBe(1);
	}
});
