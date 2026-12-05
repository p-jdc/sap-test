import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { testWriter } from './test-writer.js';

const ROOT = '/repo';
const DIR = '/repo/sap-tests/tests';
const call = (args: unknown, name = 'generator_write_test') =>
	JSON.stringify({
		jsonrpc: '2.0',
		id: 7,
		method: 'tools/call',
		params: { name, arguments: args }
	});
const answered = z.object({
	id: z.number(),
	result: z.object({
		content: z.array(z.object({ text: z.string() })),
		isError: z.boolean().optional()
	})
});
const answer = (line: string | null) => answered.parse(JSON.parse(line ?? 'null'));

describe('testWriter', () => {
	it('writes a test of the test project and answers as the server does', () => {
		const write = vi.fn<(file: string, code: string) => void>();
		const got = answer(
			testWriter(ROOT, DIR, write)(call({ fileName: 'sap-tests/tests/fiori/a.spec.ts', code: 'x' }))
		);
		expect(write).toHaveBeenCalledWith('/repo/sap-tests/tests/fiori/a.spec.ts', 'x');
		expect(got.id).toBe(7);
		expect(got.result.isError).toBeUndefined();
		expect(got.result.content[0]?.text).toBe(
			'### Result\nTest written to sap-tests/tests/fiori/a.spec.ts'
		);
	});

	it.each([
		'sap-tests/tests/../playwright.config.ts',
		'sap-tests/sap-plugin/index.ts',
		'../outside/a.spec.ts',
		'/etc/a.spec.ts',
		'sap-tests/tests/fiori/a.ts',
		'sap-tests/tests'
	])('refuses %s', (fileName) => {
		const write = vi.fn<(file: string, code: string) => void>();
		const got = answer(testWriter(ROOT, DIR, write)(call({ fileName, code: 'x' })));
		expect(write).not.toHaveBeenCalled();
		expect(got.result.isError).toBe(true);
	});

	it('answers with the error when the file cannot be written, and when an argument is missing', () => {
		const failing = testWriter(ROOT, DIR, () => {
			throw new Error('disk full');
		});
		const failed = answer(
			failing(call({ fileName: 'sap-tests/tests/fiori/a.spec.ts', code: 'x' }))
		);
		expect(failed.result).toMatchObject({ isError: true, content: [{ text: 'Error: disk full' }] });
		const write = vi.fn<(file: string, code: string) => void>();
		expect(answer(testWriter(ROOT, DIR, write)(call({ code: 'x' }))).result.isError).toBe(true);
		expect(write).not.toHaveBeenCalled();
	});

	it('leaves every other line to the server', () => {
		const writer = testWriter(ROOT, DIR, vi.fn<(file: string, code: string) => void>());
		expect(writer(call({ url: 'http://a' }, 'browser_navigate'))).toBeNull();
		expect(writer('{"jsonrpc":"2.0","id":1,"method":"tools/list"}')).toBeNull();
		expect(writer('not json')).toBeNull();
		// A notification has no id to answer.
		expect(
			writer('{"jsonrpc":"2.0","method":"tools/call","params":{"name":"generator_write_test"}}')
		).toBeNull();
	});
});
