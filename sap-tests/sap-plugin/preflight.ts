// The environment preflight: whether the test system is ready for the tests, checked through its
// APIs, so that a missing service, a locked test user or master data that changed shows as what
// it is, not as a run full of failed tests. It checks
//
// - every OData service of odata/metadata answers its $metadata (with the API user, so also that
//   this user can sign in);
// - each test user of a system that signs in with SAP's own login can sign in (HTTP basic
//   authentication at the launchpad's start-up service, which page.userFormats reads too, after the address passed the target check);
// - there is a sales order the sales order tests can copy their codes from, and its material has
//   stock in its plant (helpers/sales-order.ts);
// - each value of the values file is still what its catalog entry says (test-data/checks.ts).
//
// The test app runs it for the home page (preflight-report.ts). In a run, the `testData` fixture
// checks a value before a test gets it (`testDataProblem`), and skips the test when it no longer
// holds. A check only reads, and says what is wrong as a code (preflight-problems.ts), never with
// a value of the system.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { z } from 'zod';
import { findOrderTemplate } from '../helpers/sales-order';
import { apiSalesOrderSrv } from '../odata/clients/API_SALES_ORDER_SRV';
import type { TestDataKey, TestDataValue } from '../test-data/catalog';
import { checks, unrestrictedStock, type Check } from '../test-data/checks';
import {
	PREFLIGHT_PROBLEMS,
	type PreflightCheck,
	type PreflightGroup,
	type PreflightProblem
} from './preflight-problems';
import { sapApiDestination } from './sap-api';
import { isInsecureHttp } from './secure-url';
import { signInSystems } from './systems';
import type { SignInSystem } from './systems-schema';
import { targetProblem } from './target';
import { currentTestData, testDataSetting } from './test-data';
import { START_UP } from './user-formats';
import { userSetUp } from './users';

/** A request that has not answered by then is given up. */
const REQUEST_MS = 15_000;

/**
 * A check of the data (an order to copy, a value of the file) makes a few requests one after the
 * other; one that has not answered by then is given up as a whole.
 */
const CHECK_MS = 30_000;

/**
 * The key the test app gives the program (preflight-report.ts) to mark a refused sign-in, and the
 * marks of the sign-ins it refused last time: see `fingerprint`.
 */
export const KEY_SETTING = 'SAP_PREFLIGHT_KEY';
export const REFUSED_SETTING = 'SAP_PREFLIGHT_REFUSED';

/** Rejects with no answer when `promise` has not settled within `ms`. */
function withinTime<T>(promise: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			reject(new Error(`no answer within ${ms / 1000} s`));
		}, ms);
	});
	return Promise.race([promise, late]).finally(() => {
		clearTimeout(timer);
	});
}

const SERVICES = resolve(
	import.meta.dirname,
	'..',
	'odata',
	'metadata',
	'options-per-service.json'
);

/** The services the OData clients are generated for, by name, with their path on the system. */
export function services(file = SERVICES): { name: string; basePath: string }[] {
	const options = z
		.record(z.string(), z.object({ directoryName: z.string(), basePath: z.string() }))
		.parse(JSON.parse(readFileSync(file, 'utf8')));
	return Object.values(options).map(({ directoryName, basePath }) => ({
		name: directoryName,
		basePath
	}));
}

/** What an answer's status says about the user or the service. */
export function statusProblem(status: number): Pick<PreflightCheck, 'problem' | 'status'> {
	if (status >= 200 && status < 300) return {};
	if (status === 401) return { problem: 'refused' };
	if (status === 403) return { problem: 'forbidden' };
	if (status === 404) return { problem: 'inactive' };
	if (status >= 300 && status < 400) return { problem: 'redirected', status };
	return { problem: 'answered', status };
}

/**
 * The status of a refused OData request, as the SAP Cloud SDK reports it, if there is one. The SDK
 * wraps the HTTP client's error as the cause of its own.
 */
function errorStatus(error: unknown): number | undefined {
	for (let cause = error; cause instanceof Error; cause = cause.cause) {
		const response: unknown = 'response' in cause ? cause.response : undefined;
		if (typeof response === 'object' && response !== null && 'status' in response) {
			const { status } = response;
			if (typeof status === 'number') return status;
		}
	}
	return undefined;
}

/** A check whose request failed: what its status says, or no answer at all. */
export const failed = (error: unknown): Pick<PreflightCheck, 'problem' | 'status'> => {
	const status = errorStatus(error);
	return status === undefined ? { problem: 'noAnswer' } : statusProblem(status);
};

type Get = (url: string, init: RequestInit) => Promise<{ status: number }>;
const get: Get = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_MS) });

const basic = (user: string, password: string) =>
	`Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

/** Whether the service at `basePath` answers its $metadata to the destination's user. */
export async function checkService(
	destination: HttpDestination,
	service: { name: string; basePath: string },
	fetchFn: Get = get
): Promise<PreflightCheck> {
	// As the OData clients build it: the service's path after the whole address.
	const url = new URL(`${destination.url.replace(/\/+$/, '')}${service.basePath}/$metadata`);
	if (destination.sapClient) url.searchParams.set('sap-client', destination.sapClient);
	try {
		const { status } = await fetchFn(url.href, {
			headers: { authorization: basic(destination.username ?? '', destination.password ?? '') },
			redirect: 'manual'
		});
		return { kind: 'service', name: service.name, ...statusProblem(status) };
	} catch {
		return { kind: 'service', name: service.name, problem: 'noAnswer' };
	}
}

/**
 * Whether a user can sign in to `system` with these settings, by HTTP basic authentication. The
 * address must pass the system's target check first, as before the browser's sign-in: otherwise
 * nothing is sent. `name` is the test user's id, empty for the system's own user.
 */
export async function checkSignIn(
	system: Pick<SignInSystem, 'id' | 'env' | 'target'>,
	login: { name: string; user: string; password: string },
	env: NodeJS.ProcessEnv = process.env,
	fetchFn: Get = get
): Promise<PreflightCheck> {
	const check = { kind: 'user', name: login.name } as const;
	const address = env[system.env.url];
	if (!address || !URL.canParse(address) || targetProblem(system, address))
		return { ...check, problem: 'notAllowed' };
	if (isInsecureHttp(address)) return { ...check, problem: 'insecure' };
	const url = new URL(START_UP, address);
	const client = system.target?.client ?? new URL(address).searchParams.get('sap-client');
	if (client) url.searchParams.set('sap-client', client);
	try {
		const { status } = await fetchFn(url.href, {
			headers: { authorization: basic(login.user, login.password) },
			redirect: 'manual'
		});
		return { ...check, ...statusProblem(status) };
	} catch {
		return { ...check, problem: 'noAnswer' };
	}
}

/**
 * A mark of one sign-in's settings, made with the key the test app holds for as long as it runs:
 * the same settings give the same mark, other ones another, and without the key the mark tells
 * nothing about them. A sign-in that was refused is not tried again while its mark is the same,
 * so pressing "Check the systems" again and again cannot lock the user in SAP. Undefined without
 * a key (the program started by hand).
 */
export function fingerprint(
	system: Pick<SignInSystem, 'id' | 'env'>,
	login: { name: string; user: string; password: string },
	env: NodeJS.ProcessEnv = process.env
): string | undefined {
	const key = env[KEY_SETTING];
	if (!key) return undefined;
	return createHmac('sha256', key)
		.update(
			[system.id, login.name, env[system.env.url] ?? '', login.user, login.password].join('\0')
		)
		.digest('hex')
		.slice(0, 32);
}

/**
 * The sign-in check of `login`, or, when its settings were refused at the last check and have not
 * changed since, that answer again without a request.
 */
async function checkLogin(
	system: SignInSystem,
	login: { name: string; user: string; password: string },
	env: NodeJS.ProcessEnv
): Promise<PreflightCheck> {
	const mark = fingerprint(system, login, env);
	const refused = new Set((env[REFUSED_SETTING] ?? '').split(',').filter(Boolean));
	if (mark && refused.has(mark))
		return { kind: 'user', name: login.name, problem: 'refusedBefore', fingerprint: mark };
	const check = await checkSignIn(system, login, env);
	return check.problem === 'refused' && mark ? { ...check, fingerprint: mark } : check;
}

/** The sign-ins to check of a system: its own user and the test users that are set up. */
function logins(system: SignInSystem, env: NodeJS.ProcessEnv) {
	const own = { name: '', user: env[system.env.user], password: env[system.env.password] };
	const users = (system.users ?? [])
		.filter((user) => userSetUp(system, user, env))
		.map((user) => ({ name: user.id, user: env[user.env.user], password: env[user.env.password] }));
	return [own, ...users].filter(
		(login): login is { name: string; user: string; password: string } =>
			Boolean(env[system.env.url] && login.user && login.password)
	);
}

/** The services the order and test data checks read; without them, those checks are left out. */
const DATA_SERVICES = [
	'API_SALES_ORDER_SRV',
	'API_BUSINESS_PARTNER',
	'API_PRODUCT_SRV',
	'API_MATERIAL_STOCK_SRV'
];

/** Whether the order the sales order tests copy their codes from is there, with stock. */
export async function checkOrderToCopy(sapApi: HttpDestination): Promise<PreflightCheck> {
	const check = { kind: 'order', name: 'sales-order' } as const;
	let template;
	try {
		template = await withinTime(findOrderTemplate(apiSalesOrderSrv(), sapApi), CHECK_MS);
	} catch (error) {
		// A request that failed (the SDK's error has the HTTP client's as its cause) or took too
		// long is said as such; an answer without a usable order (an error of the helper's own) is
		// not.
		const request = error instanceof Error && error.cause !== undefined;
		const late = error instanceof Error && error.message.startsWith('no answer within');
		return {
			...check,
			...(request || late ? failed(error) : { problem: 'noOrderToCopy' })
		};
	}
	try {
		const stock = await withinTime(
			unrestrictedStock(sapApi, template.material, template.plant),
			CHECK_MS
		);
		const any = [...stock.values()].some((quantity) => quantity.isGreaterThan(0));
		return any ? check : { ...check, problem: 'templateNoStock' };
	} catch (error) {
		return { ...check, ...failed(error) };
	}
}

/** Runs the check of `key` on `value`, or answers that it holds when the catalog has no check. */
async function runCheck<K extends TestDataKey>(
	sapApi: HttpDestination,
	key: K,
	value: TestDataValue<K>
): Promise<PreflightProblem | undefined> {
	const check: Check<K> | undefined = checks[key];
	return check ? withinTime(check(sapApi, value), CHECK_MS) : undefined;
}

/** The checks of every value of the values file `setting` names that the catalog can check. */
async function checkValues(
	sapApi: HttpDestination,
	setting: string | undefined
): Promise<PreflightCheck[]> {
	let data;
	try {
		({ data } = currentTestData(setting));
	} catch {
		return [{ kind: 'testData', name: '', problem: 'valuesFile' }];
	}
	const keys = Object.keys(data ?? {}).filter((key): key is TestDataKey => key in checks);
	return Promise.all(
		keys.map(async (key): Promise<PreflightCheck> => {
			const value = data?.[key];
			if (value === undefined) return { kind: 'testData', name: key };
			try {
				const problem = await runCheck(sapApi, key, value);
				return { kind: 'testData', name: key, ...(problem ? { problem } : {}) };
			} catch (error) {
				return { kind: 'testData', name: key, ...failed(error) };
			}
		})
	);
}

/**
 * Every check for the systems as this process's settings have them (the run's target applied
 * first, landscape.ts). A system that is not set up has no group; nor has the API without
 * SAP_API_*. Its values file is SAP_TEST_DATA, the file of the tests that call the API: a system
 * with values of its own is not checked through the API, which may call another system (as for
 * lookups, test-data-lookup.ts).
 */
export async function preflight(env: NodeJS.ProcessEnv = process.env): Promise<PreflightGroup[]> {
	const groups: Promise<PreflightGroup | undefined>[] = signInSystems()
		.filter((system) => system.signIn.method === 'sapLogin')
		.map(async (system) => {
			const all = logins(system, env);
			if (all.length === 0) return undefined;
			return {
				id: system.id,
				checks: await Promise.all(all.map((login) => checkLogin(system, login, env)))
			};
		});
	groups.push(
		(async () => {
			let destination: HttpDestination | undefined;
			try {
				({ destination } = sapApiDestination(env));
			} catch {
				// An address the targets do not allow, or http://: the API tests refuse it too.
				return { id: 'api', checks: [{ kind: 'service', name: '', problem: 'notAllowed' }] };
			}
			if (!destination) return undefined;
			const answered = await Promise.all(
				services().map((service) => checkService(destination, service))
			);
			const ready = DATA_SERVICES.every(
				(name) => !answered.some((check) => check.name === name && check.problem)
			);
			if (!ready) return { id: 'api', checks: answered };
			const [order, values] = await Promise.all([
				checkOrderToCopy(destination),
				checkValues(destination, testDataSetting(undefined, env.SAP_TEST_DATA) ?? undefined)
			]);
			return { id: 'api', checks: [...answered, order, ...values] };
		})()
	);
	return (await Promise.all(groups)).filter((group) => group !== undefined);
}

/** The answers so far in this worker, per system and key. */
const checked = new Map<string, Promise<PreflightProblem | undefined>>();

/**
 * What is wrong with `value` of `key` from the values file in the system the OData clients call,
 * or undefined when it holds, the catalog has no check for it, or no such system is set up. Asked
 * once per worker, system and key. Rejects when the check could not run (a service that is not
 * active or not allowed for the API user, no answer, an address the targets do not allow): the
 * fixture then hands the value out unchecked, with a note (`uncheckedNote`).
 */
export async function testDataProblem<K extends TestDataKey>(
	key: K,
	value: TestDataValue<K>
): Promise<PreflightProblem | undefined> {
	if (!checks[key]) return undefined;
	// Throws for an address the targets do not allow: a rejection, as for any check that cannot run.
	const { destination } = sapApiDestination();
	if (!destination) return undefined;
	const id = `${destination.url}|${destination.sapClient ?? ''}|${key}`;
	let answer = checked.get(id);
	if (!answer) {
		answer = runCheck(destination, key, value);
		checked.set(id, answer);
		// A failure is not kept: the next test asks again.
		answer.catch(() => checked.delete(id));
	}
	return await answer;
}

/** The note of a test whose value could not be checked, from the check's error: no value in it. */
export function uncheckedNote(key: string, error: unknown): string {
	const { problem = 'noAnswer', status } = failed(error);
	return `${key}: not checked in SAP, ${PREFLIGHT_PROBLEMS[problem]}${status === undefined ? '' : ` (HTTP ${status})`}`;
}
