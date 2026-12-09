import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';

// paths.ts reads TEST_APP_DATA_DIR and SAP_TESTS_DIR when it is first imported.
type Review = typeof import('./healer-review.js');
let review: Review;
let data = '';
let tests = '';
const OWNER = { runId: '20260101-000001-abcd', testId: 'abc-def', title: 'creates an order' };

beforeEach(async () => {
	data = mkdtempSync(join(tmpdir(), 'review-data-'));
	tests = mkdtempSync(join(tmpdir(), 'review-tests-'));
	mkdirSync(join(tests, 'tests'), { recursive: true });
	vi.stubEnv('TEST_APP_DATA_DIR', data);
	vi.stubEnv('SAP_TESTS_DIR', tests);
	vi.resetModules();
	review = await import('./healer-review.js');
});

const file = (name: string) => join(tests, 'tests', name);

/** The gate now, where nothing holds up every run. */
function gateNow() {
	const gate = review.reviewGate();
	if (gate.block !== undefined) throw new Error(gate.block);
	return gate;
}
/** Why a run of these files alone is refused, or undefined. */
function unreadError(files: string[]): string | undefined {
	const result = review.withoutUnread(files, gateNow());
	return 'error' in result ? result.error : undefined;
}

/** The first open review, or null. */
const first = () => review.openReviews()[0] ?? null;
/** The test files a run leaves out now, or the reason none runs. */
function skipped(): string[] | string {
	const gate = review.reviewGate();
	return gate.block ?? gate.skip;
}

/** The healer changes a file, as the gate and the hook after the tool record it. */
function healerWrites(abs: string, content: string) {
	review.beforeChange(OWNER, abs);
	writeFileSync(abs, content);
	review.afterChange(OWNER);
}

describe('the record of unread repairs', () => {
	test('leaves the file out of runs from the first change until the repair is settled', () => {
		writeFileSync(file('a.spec.ts'), 'before');
		expect(skipped()).toEqual([]);
		review.beforeChange(OWNER, file('a.spec.ts'));
		// During the change, and if the app stops in it, what the file will hold is unknown.
		writeFileSync(file('a.spec.ts'), 'half');
		expect(first()).toMatchObject({
			...OWNER,
			files: [expect.stringMatching(/a\.spec\.ts$/)]
		});
		review.afterChange(OWNER);
		expect(skipped()).toEqual(['a.spec.ts']);
		expect(review.reviewBlock()).toBeUndefined();
		// A run that names it is refused, and says whose code waits.
		expect(unreadError(['a.spec.ts:12'])).toMatch(/"creates an order".*has not been read/);
		expect(unreadError(['b.spec.ts'])).toBeUndefined();
		// A list with other files runs those.
		expect(review.withoutUnread(['a.spec.ts', 'b.spec.ts'], gateNow())).toEqual({
			files: ['b.spec.ts'],
			left: ['a.spec.ts']
		});
		// Its own run, which a person starts once they have read it.
		expect(review.reviewGate(OWNER)).toEqual({ block: undefined, skip: [], skipped: [] });

		// Another repair's settling does not count.
		review.settleRepair(OWNER.runId, 'another-test');
		expect(first()).not.toBeNull();
		review.settleRepair(OWNER.runId, OWNER.testId);
		expect(skipped()).toEqual([]);
		expect(existsSync(join(data, 'healer-unreviewed.json'))).toBe(false);
	});

	test('counts a change while it is under way, and one that changed nothing no longer once it ends', () => {
		writeFileSync(file('a.spec.ts'), 'before');
		review.beforeChange(OWNER, file('a.spec.ts'));
		// The write may land at any moment, also after a run has started.
		expect(skipped()).toEqual(['a.spec.ts']);
		expect(review.openChanges(OWNER)).toBe(true);
		review.afterChange(OWNER);
		expect(skipped()).toEqual([]);
		expect(review.openChanges(OWNER)).toBe(false);
	});

	test('counts a file the healer created', () => {
		healerWrites(file('new.spec.ts'), 'new');
		expect(first()?.files).toEqual([expect.stringMatching(/new\.spec\.ts$/)]);
	});

	test('a file a person changed since, or that is as before, no longer counts', () => {
		writeFileSync(file('a.spec.ts'), 'before');
		writeFileSync(file('b.spec.ts'), 'before');
		healerWrites(file('a.spec.ts'), 'healer');
		healerWrites(file('b.spec.ts'), 'healer');
		writeFileSync(file('a.spec.ts'), 'a person changed it');
		expect(first()?.files).toEqual([expect.stringMatching(/b\.spec\.ts$/)]);
		writeFileSync(file('b.spec.ts'), 'before');
		expect(first()).toBeNull();
	});

	test('a further change of a counted file still counts', () => {
		writeFileSync(file('a.spec.ts'), 'before');
		healerWrites(file('a.spec.ts'), 'one');
		healerWrites(file('a.spec.ts'), 'two');
		expect(first()?.files).toHaveLength(1);
	});

	test('a record that cannot be read blocks everything and is not removed by settling', () => {
		writeFileSync(join(data, 'healer-unreviewed.json'), '{ broken');
		expect(review.reviewBlock()).toMatch(/cannot be read, so no test code runs/);
		review.settleRepair(OWNER.runId, OWNER.testId);
		expect(existsSync(join(data, 'healer-unreviewed.json'))).toBe(true);
		expect(() => first()).toThrow(SyntaxError);
	});

	test('counts an entry wherever its path points, so that none is left out', () => {
		// The same folder by another path: a symbolic link, or /tmp and /private/tmp on macOS.
		const outside = join(mkdtempSync(join(tmpdir(), 'review-outside-')), 'x.ts');
		writeFileSync(
			join(data, 'healer-unreviewed.json'),
			JSON.stringify({ ...OWNER, files: { [outside]: { before: null } } })
		);
		writeFileSync(outside, 'x');
		expect(first()?.files).toHaveLength(1);
	});

	test('a change through another spelling of the path keeps the first entry', () => {
		writeFileSync(file('a.spec.ts'), 'B0');
		symlinkSync(file('a.spec.ts'), file('alias.spec.ts'));
		// Through both spellings in turn, ending on what the file held after the first change.
		healerWrites(file('a.spec.ts'), 'F');
		healerWrites(file('alias.spec.ts'), 'G');
		healerWrites(file('a.spec.ts'), 'H');
		healerWrites(file('alias.spec.ts'), 'F');
		expect(first()?.files).toEqual([expect.stringMatching(/a\.spec\.ts$/)]);
		expect(skipped()).toEqual(['a.spec.ts']);
	});
});

describe('what an unread file holds up', () => {
	test('a helper or other file tests load: every run', () => {
		mkdirSync(join(tests, 'helpers'), { recursive: true });
		healerWrites(join(tests, 'helpers', 'order.ts'), 'helper');
		expect(review.reviewBlock()).toMatch(/helpers\/order\.ts, which other tests load too/);
		healerWrites(file('page.ts'), 'not a test of its own');
		expect(review.reviewBlock()).toMatch(/has not been read yet/);
	});

	test('a test file another file names: every run, as that file could load it', () => {
		writeFileSync(file('uses.spec.ts'), "import { steps } from './shared.spec';");
		healerWrites(file('shared.spec.ts'), 'export const steps = 1;');
		expect(review.reviewBlock()).toMatch(/uses\.spec\.ts names .*shared\.spec\.ts/);
	});

	test('several reviews at once, each with its own files', () => {
		const OTHER = { runId: '20260101-000002-abcd', testId: 'xyz', title: 'posts an invoice' };
		healerWrites(file('a.spec.ts'), 'A');
		review.beforeChange(OTHER, file('b.spec.ts'));
		writeFileSync(file('b.spec.ts'), 'B');
		review.afterChange(OTHER);
		expect(skipped()).toEqual(['a.spec.ts', 'b.spec.ts']);
		expect(review.heldByOther(file('b.spec.ts'), OWNER)?.title).toBe('posts an invoice');
		expect(review.heldByOther(file('a.spec.ts'), OWNER)).toBeNull();
		expect(review.reviewGate(OTHER)).toMatchObject({ skip: ['a.spec.ts'] });
		review.settleRepair(OWNER.runId, OWNER.testId);
		expect(skipped()).toEqual(['b.spec.ts']);
	});

	test("the end of one review's change leaves the changes of others under way", () => {
		const OTHER = { runId: '20260101-000002-abcd', testId: 'xyz', title: 'posts an invoice' };
		review.beforeChange(OWNER, file('a.spec.ts'));
		review.beforeChange(OTHER, file('b.spec.ts'));
		writeFileSync(file('b.spec.ts'), 'B');
		review.afterChange(OTHER);
		expect(review.openChanges(OWNER)).toBe(true);
		expect(review.openChanges(OTHER)).toBe(false);
		// Its write lands later and is still unread.
		writeFileSync(file('a.spec.ts'), 'A');
		review.afterChange(OWNER);
		expect(skipped()).toEqual(['a.spec.ts', 'b.spec.ts']);
	});

	test('a name in other letter case, or in a folder that starts with a dot, also holds up every run', () => {
		writeFileSync(file('uses.spec.ts'), "import { steps } from './Shared.spec';");
		healerWrites(file('shared.spec.ts'), 'export const steps = 1;');
		expect(review.reviewBlock()).toMatch(/uses\.spec\.ts names .*shared\.spec\.ts/);
		review.settleRepair(OWNER.runId, OWNER.testId);
		mkdirSync(join(tests, 'tests', '.hidden'), { recursive: true });
		writeFileSync(join(tests, 'tests', '.hidden', 'more.spec.ts'), "import './other.spec';");
		healerWrites(file('other.spec.ts'), 'x');
		expect(review.reviewBlock()).toMatch(/\.hidden\/more\.spec\.ts names .*other\.spec\.ts/);
	});

	test('the record of one repair, as it was written before, still counts', () => {
		writeFileSync(file('a.spec.ts'), 'healer');
		writeFileSync(
			join(data, 'healer-unreviewed.json'),
			JSON.stringify({ ...OWNER, files: { [file('a.spec.ts')]: { before: null } } })
		);
		expect(skipped()).toEqual(['a.spec.ts']);
	});

	test('the environment a run gets names the files', () => {
		healerWrites(file('a.spec.ts'), 'A');
		expect(review.unreadEnv(gateNow())).toEqual({ SAP_TESTS_UNREAD: '["a.spec.ts"]' });
	});
});

describe('asking for a review', () => {
	test('keeps who asked and when, while the code is unread', () => {
		expect(review.askForReview(OWNER, 'Ana')).toBe(false);
		healerWrites(file('a.spec.ts'), 'A');
		expect(review.askForReview(OWNER, 'Ana')).toBe(true);
		expect(first()?.asked?.by).toBe('Ana');
		expect(first()?.asked?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
		// Without sign-in nobody is named.
		expect(review.askForReview(OWNER)).toBe(true);
		expect(first()?.asked).not.toHaveProperty('by');
	});
});

describe('writes of the generator that overlap', () => {
	const GENERATOR = { runId: '20260101-000001-aaaa', testId: 'generated', title: 'a plan' };

	test('stay unread, each until its own write has ended', () => {
		review.beforeChange({ ...GENERATOR, by: 'generator' }, file('a.spec.ts'));
		review.beforeChange({ ...GENERATOR, by: 'generator' }, file('b.spec.ts'));
		// The first write ends while the second is still under way.
		writeFileSync(file('a.spec.ts'), 'A');
		review.afterChange(GENERATOR, file('a.spec.ts'));
		writeFileSync(file('b.spec.ts'), 'B');
		expect(first()?.files).toEqual([
			expect.stringMatching(/a\.spec\.ts$/),
			expect.stringMatching(/b\.spec\.ts$/)
		]);
		review.afterChange(GENERATOR, file('b.spec.ts'));
		expect(first()?.files).toHaveLength(2);
		expect(unreadError(['b.spec.ts'])).toMatch(/^The tests the generator wrote/);
	});

	test('stay unread when the session ends before the write does', () => {
		review.beforeChange({ ...GENERATOR, by: 'generator' }, file('late.spec.ts'));
		// Nothing closes the entry; the server writes the file after the session. Until then it is
		// left out of runs already, which may start before it lands.
		expect(skipped()).toEqual(['late.spec.ts']);
		writeFileSync(file('late.spec.ts'), 'late');
		expect(first()?.files).toEqual([expect.stringMatching(/late\.spec\.ts$/)]);
	});
});
