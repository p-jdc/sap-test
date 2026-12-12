import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// The benchmark scripts load the healer, the planner and the runner with plain Bun, outside
// SvelteKit: nothing they reach may import `$app/...`, which only SvelteKit resolves.
test('the benchmark scripts still load in plain Bun', () => {
	const out = mkdtempSync(join(tmpdir(), 'bench-load-'));
	try {
		const build = () =>
			execFileSync(
				'bun',
				[
					'build',
					'--target',
					'bun',
					'--outdir',
					out,
					'scripts/bench-healer.ts',
					'scripts/bench-generator.ts'
				],
				{ encoding: 'utf8', stdio: 'pipe' }
			);
		expect(build).not.toThrow();
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
}, 60_000);
