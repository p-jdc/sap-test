import { query } from '$app/server';
import { listBlocks } from '#lib/server/blocks.js';

/** The business blocks of sap-tests/blocks with their inputs, outputs and the tests that use them. */
export const getBlocks = query(() => listBlocks());
