// Finds test data in the SAP system for a key the values file has no value for, with the lookups
// of test-data/lookups.ts. The `testData` fixture (index.ts) uses it after the file.
//
// Each key is looked up once per worker and system (SAP_API_URL and SAP_CLIENT): tests that ask
// for the same key share the answer. The lookups and the OData clients are loaded only when a test
// needs one, so a run that asks for no lookup does not load them.
import { catalog, type TestDataKey, type TestDataValue } from '../test-data/catalog';
import type { Found, Lookup } from '../test-data/lookups';
import { sapApiDestination } from './sap-api';
import { parseTestData } from './test-data';

export type { Found } from '../test-data/lookups';

/** Whether the catalog entry of `key` can be found in the system. */
export const canLookUp = (key: TestDataKey): boolean => catalog[key].lookup !== undefined;

/** The answers so far, per system and key. */
const found = new Map<string, Promise<Found<TestDataKey>>>();

/**
 * A lookup's answer for `key`, in the shape the catalog asks for: a lookup that finds data of
 * another shape is a mistake in lookups.ts, and fails the test.
 */
export function checked<K extends TestDataKey>(key: K, answer: Found<TestDataKey>): Found<K> {
	if ('skip' in answer) return answer;
	// The check a values file gets, so a wrong shape reads the same way.
	const value = parseTestData(
		JSON.stringify({ [key]: answer.value }),
		`what test-data/lookups.ts found for "${key}"`
	)[key];
	if (value === undefined) throw new Error(`test-data/lookups.ts found nothing for "${key}"`);
	return { value };
}

/**
 * The data for `key` as found in the system the OData clients call (`sapApi`), or why there is
 * none: no such system configured, or nothing in it that matches. Rejects when the lookup failed
 * (no answer, a refused request): that is a problem of the system or its setup, which a skip would
 * hide.
 */
export async function lookUpTestData<K extends TestDataKey>(key: K): Promise<Found<K>> {
	const { destination, missing } = sapApiDestination();
	if (!destination)
		return {
			skip: `it can be looked up in SAP, but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set`
		};
	const id = `${destination.url}|${destination.sapClient ?? ''}|${key}`;
	let answer = found.get(id);
	if (!answer) {
		answer = import('../test-data/lookups').then(({ lookups }) => {
			const lookup: Lookup<TestDataKey> | undefined = lookups[key];
			if (!lookup) throw new Error(`test-data/lookups.ts has no lookup for "${key}"`);
			return lookup(destination);
		});
		found.set(id, answer);
		// A failure is not kept: the next test asks again.
		answer.catch(() => found.delete(id));
	}
	return checked(key, await answer);
}

/**
 * The lookup of a test whose system names its own values file: none. A lookup searches the system
 * SAP_API_URL names, which may be another one than the test's, and data from there would be typed
 * into the wrong system.
 */
export const noLookUpForOwnFile = (system: string) => (): Promise<Found<never>> =>
	Promise.resolve({
		skip: `not looked up in SAP: the system "${system}" has values of its own (testData in systems.json, its own or its targets'), and the lookup searches the system of SAP_API_URL`
	});

/** Where a test's data came from, or why it is skipped. */
export type Chosen<K extends TestDataKey> =
	| { value: TestDataValue<K>; from: 'file' | 'lookup' }
	| { skip: string };

/**
 * The data a test gets for `key`: the file's value when it has one, else what the lookup finds
 * for a key the catalog marks with `lookup`, else a skip that says why for both.
 */
export async function chooseTestData<K extends TestDataKey>(
	key: K,
	inFile: Found<K>,
	lookUp: (key: K) => Promise<Found<K>> = lookUpTestData
): Promise<Chosen<K>> {
	if ('value' in inFile) return { value: inFile.value, from: 'file' };
	if (!canLookUp(key)) return inFile;
	const inSystem = await lookUp(key);
	if ('value' in inSystem) return { value: inSystem.value, from: 'lookup' };
	return { skip: `${inFile.skip}; ${inSystem.skip}` };
}
