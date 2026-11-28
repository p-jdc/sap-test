import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';

// paths.ts reads TEST_APP_DATA_DIR when it is first imported.
type Switches = typeof import('./switches.js');
let switches: Switches;
let data = '';

beforeEach(async () => {
	data = mkdtempSync(join(tmpdir(), 'ai-switches-'));
	vi.stubEnv('TEST_APP_DATA_DIR', data);
	vi.stubEnv('TEST_APP_PLANNER', '');
	vi.stubEnv('TEST_APP_HEALER', '');
	vi.resetModules();
	switches = await import('./switches.js');
});

describe('an AI assistant', () => {
	test('is off until an admin turns it on, each on its own', () => {
		expect(switches.aiSwitch('planner')).toEqual({
			on: false,
			setting: 'TEST_APP_PLANNER',
			fixed: false
		});
		expect(switches.setAiSwitch('planner', true)).toBeUndefined();
		expect(switches.aiSwitch('planner').on).toBe(true);
		expect(switches.aiSwitch('healer').on).toBe(false);
		expect(switches.setAiSwitch('healer', true)).toBeUndefined();
		expect(switches.setAiSwitch('planner', false)).toBeUndefined();
		expect(switches.aiSwitch('planner').on).toBe(false);
		expect(switches.aiSwitch('healer').on).toBe(true);
	});

	test('is fixed by its setting, on or off, whatever an admin chose', () => {
		switches.setAiSwitch('planner', true);
		vi.stubEnv('TEST_APP_PLANNER', 'off');
		expect(switches.aiSwitch('planner')).toMatchObject({ on: false, fixed: true });
		expect(switches.setAiSwitch('planner', true)).toMatch(/fixed by TEST_APP_PLANNER/);
		vi.stubEnv('TEST_APP_PLANNER', ' ON ');
		expect(switches.aiSwitch('planner')).toMatchObject({ on: true, fixed: true });
		// Anything but `on` is off, as before there was a switch.
		vi.stubEnv('TEST_APP_PLANNER', 'true');
		expect(switches.aiSwitch('planner')).toMatchObject({ on: false, fixed: true });
	});

	test('stays off when the saved choice cannot be read', () => {
		writeFileSync(join(data, 'ai-switches.json'), '{"planner":"yes"');
		expect(switches.aiSwitch('planner').on).toBe(false);
		writeFileSync(join(data, 'ai-switches.json'), '{"planner":"yes"}');
		expect(switches.aiSwitch('planner').on).toBe(false);
	});
});
