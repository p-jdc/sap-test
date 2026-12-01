import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { AiSwitch, AiSwitchState } from '#lib/shared/types.js';
import { DATA_DIR } from '../paths.js';

/**
 * The AI assistants of the app that work on their own (the planner, the generator, the healer) are off until
 * someone turns them on: they send what the SAP screens show to the AI provider.
 *
 * Whoever installs the app can fix a switch with its setting (`on`, or anything else for off);
 * a switch that is not fixed is an admin's, on the Settings page, and kept in the app's data.
 */
const SETTINGS = {
	planner: 'TEST_APP_PLANNER',
	generator: 'TEST_APP_GENERATOR',
	healer: 'TEST_APP_HEALER'
} as const;

const FILE = join(DATA_DIR, 'ai-switches.json');
const schema = z.object({
	planner: z.boolean().optional(),
	generator: z.boolean().optional(),
	healer: z.boolean().optional()
});

/** What the admins chose. A file that cannot be read turns nothing on. */
function chosen(): z.infer<typeof schema> {
	try {
		return existsSync(FILE) ? schema.parse(JSON.parse(readFileSync(FILE, 'utf8'))) : {};
	} catch {
		return {};
	}
}

export function aiSwitch(name: AiSwitch): AiSwitchState {
	const setting = SETTINGS[name];
	const fixed = process.env[setting]?.trim().toLowerCase();
	if (fixed) return { on: fixed === 'on', setting, fixed: true };
	return { on: chosen()[name] === true, setting, fixed: false };
}

/** Turns an assistant on or off. Returns why it could not, or undefined. */
export function setAiSwitch(name: AiSwitch, on: boolean): string | undefined {
	const { setting, fixed } = aiSwitch(name);
	if (fixed) return `This is fixed by ${setting}, which was set where the app is started.`;
	try {
		mkdirSync(dirname(FILE), { recursive: true });
		const temp = `${FILE}.${process.pid}.tmp`;
		writeFileSync(temp, JSON.stringify({ ...chosen(), [name]: on }, null, '\t'));
		renameSync(temp, FILE);
		return undefined;
	} catch (e) {
		return `The choice could not be saved: ${e instanceof Error ? e.message : String(e)}`;
	}
}
