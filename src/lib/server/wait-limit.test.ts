import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { EVALUATE_LIMIT_MS, WAIT_LIMIT_MS, waitLimit } from './wait-limit.js';

const wait = (id: number, args: object) =>
	JSON.stringify({
		jsonrpc: '2.0',
		id,
		method: 'tools/call',
		params: { name: 'browser_wait_for', arguments: args }
	});
const script = (id: number, fn: string) =>
	JSON.stringify({
		jsonrpc: '2.0',
		id,
		method: 'tools/call',
		params: { name: 'browser_evaluate', arguments: { intent: 'read', function: fn } }
	});
const request = (id: number) => JSON.stringify({ jsonrpc: '2.0', id, method: 'roots/list' });
const result = (id: number) => JSON.stringify({ jsonrpc: '2.0', id, result: { content: [] } });

describe('the time limit for a wait for a text', () => {
	const sent: string[] = [];
	const guard = () =>
		waitLimit((line) => {
			sent.push(line);
		});
	beforeEach(() => {
		vi.useFakeTimers();
		sent.length = 0;
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test('a wait the server does not answer gets an error answer, and the late answer is dropped', () => {
		const limit = guard();
		limit.fromClient(wait(7, { text: 'Poeple', intent: 'wait' }));
		vi.advanceTimersByTime(WAIT_LIMIT_MS - 1);
		expect(sent).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(sent).toHaveLength(1);
		const answer = sent.join('');
		expect(JSON.parse(answer)).toMatchObject({ id: 7, result: { isError: true } });
		expect(answer).toContain('Poeple');
		expect(answer).toContain('did not appear');
		// The text appears after all: the client already has its answer.
		expect(limit.fromServer(result(7))).toBe(false);
		// Only once: the id may be used again.
		expect(limit.fromServer(result(7))).toBe(true);
	});

	test('an answer in time goes on and no second one follows', () => {
		const limit = guard();
		limit.fromClient(wait(1, { textGone: 'Loading' }));
		vi.advanceTimersByTime(2000);
		expect(limit.fromServer(result(1))).toBe(true);
		vi.advanceTimersByTime(WAIT_LIMIT_MS * 2);
		expect(sent).toEqual([]);
	});

	test('the time the server waits first comes on top, up to its own cap', () => {
		const limit = guard();
		limit.fromClient(wait(1, { time: 10, text: 'Saved' }));
		limit.fromClient(wait(2, { time: 500, textGone: 'Busy' }));
		vi.advanceTimersByTime(WAIT_LIMIT_MS + 9999);
		expect(sent).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(sent).toHaveLength(1);
		vi.advanceTimersByTime(20_000);
		expect(sent).toHaveLength(2);
		expect(sent.at(1)).toContain('was still on the page');
	});

	test('other calls, a wait for a time alone and lines that are no JSON are left alone', () => {
		const limit = guard();
		limit.fromClient(wait(1, { time: 5 }));
		limit.fromClient(
			JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'test_run' } })
		);
		limit.fromClient('not json');
		vi.advanceTimersByTime(WAIT_LIMIT_MS * 10);
		expect(sent).toEqual([]);
		expect(limit.fromServer('not json')).toBe(true);
		expect(limit.fromServer(result(2))).toBe(true);
	});

	test('a request of the server with the id of a wait is no answer to it', () => {
		const limit = guard();
		limit.fromClient(wait(3, { text: 'Saved' }));
		expect(limit.fromServer(request(3))).toBe(true);
		// The wait is still limited, and once it ran out the server's request still goes on.
		vi.advanceTimersByTime(WAIT_LIMIT_MS);
		expect(sent).toHaveLength(1);
		expect(limit.fromServer(request(3))).toBe(true);
		expect(limit.fromServer(result(3))).toBe(false);
	});

	test('with both texts the answer names both', () => {
		const limit = guard();
		limit.fromClient(wait(4, { textGone: 'Loading', text: 'Savd' }));
		vi.advanceTimersByTime(WAIT_LIMIT_MS);
		expect(sent.join('')).toContain('Loading');
		expect(sent.join('')).toContain('Savd');
	});
});

describe('the time limit for a script in the page', () => {
	const sent: string[] = [];
	beforeEach(() => {
		vi.useFakeTimers();
		sent.length = 0;
	});
	afterEach(() => {
		vi.useRealTimers();
	});
	const guard = () =>
		waitLimit((line) => {
			sent.push(line);
		});

	test('a script the server does not answer gets an error answer, and the late answer is dropped', () => {
		const limit = guard();
		limit.fromClient(script(5, '() => new Promise(() => {})'));
		vi.advanceTimersByTime(EVALUATE_LIMIT_MS - 1);
		expect(sent).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(sent).toHaveLength(1);
		const answer = sent.join('');
		expect(JSON.parse(answer)).toMatchObject({ id: 5, result: { isError: true } });
		expect(answer).toContain('did not end within 30 seconds');
		// The healer has no browser_wait_for (its agent file): the answer names only what all have.
		expect(answer).toContain('browser_snapshot');
		expect(answer).not.toContain('browser_wait_for');
		expect(limit.fromServer(result(5))).toBe(false);
	});

	test('a script that ends in time is answered by the server alone', () => {
		const limit = guard();
		limit.fromClient(script(6, '() => 1 + 1'));
		expect(limit.fromServer(result(6))).toBe(true);
		vi.advanceTimersByTime(EVALUATE_LIMIT_MS * 10);
		expect(sent).toEqual([]);
	});
});
