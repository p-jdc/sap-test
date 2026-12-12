// Checks a telegram layout before it is used, without a Mock PLC or an EWM:
//   bun run mfs:check <layout> [telegrams]
// <layout> is a name in layouts/ (demo) or the path of a .telegram.json file. It prints what is wrong with the
// file, or where every field of every telegram type sits, to hold next to the structures in EWM.
// [telegrams] is a text file with telegrams from a real system, one per line (empty lines and lines starting
// with # are skipped): each is held against the layout, and the place where it stops fitting is named.
//   bun run mfs:schema   writes layouts/telegram-layout.schema.json, the JSON Schema editors check layouts with.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { checkTelegram, describeCheck, describeLayout, layoutJsonSchema } from './layout-check.mts';
import { TelegramLayoutSchema } from './telegram.mts';

const layoutsDir = fileURLToPath(new URL('layouts/', import.meta.url));
// Where the command was typed: `bun run` starts scripts in the folder of package.json.
const from = process.env.INIT_CWD ?? process.cwd();

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

const [first, second] = process.argv.slice(2);
if (first === '--write-schema') {
	const file = resolve(layoutsDir, 'telegram-layout.schema.json');
	writeFileSync(file, `${JSON.stringify(layoutJsonSchema(), null, '\t')}\n`);
	console.log(`written: ${file}`);
	process.exit(0);
}
if (!first)
	fail('usage: bun run mfs:check <layout name or .telegram.json file> [file with telegrams]');

const named = resolve(layoutsDir, `${first}.telegram.json`);
const layoutFile =
	/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(first) && existsSync(named) ? named : resolve(from, first);
if (!existsSync(layoutFile))
	fail(`no layout "${first}": neither a name in ${layoutsDir} nor a file`);

let json: unknown;
try {
	json = JSON.parse(readFileSync(layoutFile, 'utf8'));
} catch (error) {
	fail(`${layoutFile} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
}
const parsed = TelegramLayoutSchema.safeParse(json);
if (!parsed.success) fail(`${layoutFile} is invalid:\n${z.prettifyError(parsed.error)}`);
const layout = parsed.data;
console.log(`${layoutFile}: the layout is consistent.\n`);
console.log(describeLayout(layout));

if (second) {
	const telegramFile = resolve(from, second);
	if (!existsSync(telegramFile)) fail(`no file ${telegramFile}`);
	// Only the line ends are cut off: spaces at the end of a telegram are part of it.
	const telegrams = readFileSync(telegramFile, 'utf8')
		.split(/\r?\n/)
		.filter((line) => line !== '' && !line.startsWith('#'));
	const checks = telegrams.map((telegram) => checkTelegram(layout, telegram));
	console.log(`\nTelegrams from ${telegramFile}:\n`);
	for (const check of checks) console.log(`${describeCheck(check, layout.fill)}\n`);
	const wrong = checks.filter((check) => check.problems.length > 0).length;
	console.log(
		wrong === 0
			? `All ${checks.length} telegrams fit the layout.`
			: `${wrong} of ${checks.length} telegrams do not fit the layout.`
	);
	if (wrong > 0) process.exit(1);
}
