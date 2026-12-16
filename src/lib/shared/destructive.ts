// The marker of a test that never runs on a protected landscape, as the test project defines it
// (sap-tests/sap-plugin/destructive.ts); read from the files as written (spec-parser.ts).
import { DESTRUCTIVE_TAG } from '../../../sap-tests/sap-plugin/destructive.ts';
import type { SpecTest } from './types.js';

export { DESTRUCTIVE_TAG };

export const isDestructive = (test: Pick<SpecTest, 'tags'>): boolean =>
	test.tags?.includes(DESTRUCTIVE_TAG) === true;
