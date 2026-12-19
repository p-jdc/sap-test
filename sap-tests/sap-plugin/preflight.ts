// The environment preflight: whether the test system is ready for the tests, checked through its
// APIs, so that a missing service, a locked test user or master data that changed shows as what
// it is, not as a run full of failed tests. It checks
//
// - every OData service of odata/metadata answers its $metadata (with the API user, so also that
//   this user can sign in: at the first service alone, the others only when it was not refused);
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
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { HttpDestination } from '@sap-cloud-sdk/connectivity';
import { z } from 'zod';
import { findOrderTemplate } from '../helpers/sales-order';
import { apiSalesOrderSrv } from '../odata/clients/API_SALES_ORDER_SRV';
import type { TestDataKey, TestDataValue } from '../test-data/catalog';
import { checks, unrestrictedStock, type Check } from '../test-data/checks';
import {
	API_GROUP,
	PREFLIGHT_PROBLEMS,
	type PreflightCheck,
	type PreflightGroup,
	type PreflightProblem,
	MOCK_VALUES_SETTING,
	RUN_DIR_SETTING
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

/**
 * A check that was not run, and why: an API address that is not allowed, or an API user that was
 * refused (or got no answer) earlier in this run. Nothing was sent.
 */
export class CheckNotRun extends Error {
	readonly problem: PreflightProblem;
	constructor(problem: PreflightProblem) {
		super(PREFLIGHT_PROBLEMS[problem]);
		this.problem = problem;
	}
}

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

/**
 * Whether `error` says that a request got no answer: given up (`withinTime`, a time limit of the
 * HTTP client) or no connection (a system error code such as ECONNREFUSED).
 */
function unanswered(error: unknown): boolean {
	for (let cause = error; cause instanceof Error; cause = cause.cause) {
		if (cause.message.startsWith('no answer within')) return true;
		if (cause.name === 'TimeoutError' || cause.name === 'AbortError') return true;
		const code: unknown = 'code' in cause ? cause.code : undefined;
		if (typeof code === 'string' && /^E[A-Z_]+$/.test(code)) return true;
	}
	return false;
}

/**
 * A check that failed: why it was not run, what the status of its answer says, no answer at all,
 * or something else (an answer it could not read, a fault of the check).
 */
export const failed = (error: unknown): Pick<PreflightCheck, 'problem' | 'status'> => {
	if (error instanceof CheckNotRun) return { problem: error.problem };
	const status = errorStatus(error);
	if (status !== undefined) return statusProblem(status);
	return { problem: unanswered(error) ? 'noAnswer' : 'unexpected' };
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

/** The mark of `parts` with the test app's key, or undefined without one: see `fingerprint`. */
function mark(parts: string[], env: NodeJS.ProcessEnv): string | undefined {
	const key = env[KEY_SETTING];
	if (!key) return undefined;
	return createHmac('sha256', key).update(parts.join('\0')).digest('hex').slice(0, 32);
}

/**
 * A mark of one sign-in's settings, made with the key the test app holds for as long as it runs:
 * the same settings give the same mark, other ones another, and without the key the mark tells
 * nothing about them. A sign-in that was refused is not tried again while its mark is the same
 * (the test app hands a mark back for half an hour), so pressing "Check the systems" again and
 * again cannot lock the user in SAP. Undefined without a key (the program started by hand).
 */
export function fingerprint(
	system: Pick<SignInSystem, 'id' | 'env'>,
	login: { name: string; user: string; password: string },
	env: NodeJS.ProcessEnv = process.env
): string | undefined {
	return mark([system.id, login.name, env[system.env.url] ?? '', login.user, login.password], env);
}

/** The mark of the API user's sign-in (SAP_API_*, SAP_CLIENT), as `fingerprint` for a system's. */
const apiFingerprint = (destination: HttpDestination, env: NodeJS.ProcessEnv = process.env) =>
	mark(
		[
			'api',
			destination.url,
			destination.sapClient ?? '',
			destination.username ?? '',
			destination.password ?? ''
		],
		env
	);

/** The marks of the sign-ins the test app says were refused at the last check. */
const refusedMarks = (env: NodeJS.ProcessEnv) =>
	new Set((env[REFUSED_SETTING] ?? '').split(',').filter(Boolean));

/**
 * Every service's $metadata to the API user. The user signs in at the first service alone: when
 * it is refused there, the others are not asked (each refused request counts towards a lock in
 * SAP, and there are more services than tries before it), and the refusal gets a mark. While
 * the mark stays the same, nothing is sent.
 */
async function checkServices(
	destination: HttpDestination,
	env: NodeJS.ProcessEnv
): Promise<PreflightCheck[]> {
	const own = apiFingerprint(destination, env);
	if (own && refusedMarks(env).has(own))
		return [{ kind: 'service', name: '', problem: 'refusedBefore', fingerprint: own }];
	const [first, ...rest] = services();
	if (!first) return [];
	const signedIn = await checkService(destination, first);
	if (signedIn.problem === 'refused')
		return [
			{ kind: 'service', name: '', problem: 'refused', ...(own ? { fingerprint: own } : {}) }
		];
	return [
		signedIn,
		...(await Promise.all(rest.map((service) => checkService(destination, service))))
	];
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
	const own = fingerprint(system, login, env);
	if (own && refusedMarks(env).has(own))
		return { kind: 'user', name: login.name, problem: 'refusedBefore', fingerprint: own };
	const check = await checkSignIn(system, login, env);
	return check.problem === 'refused' && own ? { ...check, fingerprint: own } : check;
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
			// An item without a plant: stock in any plant, not in plant "".
			unrestrictedStock(sapApi, template.material, template.plant || undefined),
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
				// http://, or an address the targets do not allow: the API tests refuse it too.
				const problem = isInsecureHttp(env.SAP_API_URL ?? '') ? 'insecure' : 'notAllowed';
				return { id: API_GROUP, checks: [{ kind: 'service', name: '', problem }] };
			}
			if (!destination) return undefined;
			const answered = await checkServices(destination, env);
			const ready = DATA_SERVICES.every((name) =>
				answered.some((check) => check.name === name && !check.problem)
			);
			if (!ready) return { id: API_GROUP, checks: answered };
			const [order, values] = await Promise.all([
				checkOrderToCopy(destination),
				// Against the OData mock, the values it knows: those of another file it does not have.
				checkValues(
					destination,
					env[MOCK_VALUES_SETTING] || (testDataSetting(undefined, env.SAP_TEST_DATA) ?? undefined)
				)
			]);
			return { id: API_GROUP, checks: [...answered, order, ...values] };
		})()
	);
	return (await Promise.all(groups)).filter((group) => group !== undefined);
}

/** The answers so far in this worker, per system and key; a check that could not run, too. */
const checked = new Map<string, Promise<PreflightProblem | undefined>>();

/**
 * Per system, the error of a check in this worker whose user was refused or that got no answer:
 * no later check there is tried. Each try would count towards a lock of the API user, or hold up
 * the test that asks for up to CHECK_MS.
 */
const unusable = new Map<string, unknown>();

/** Per system, whether the API user could sign in, as this worker learnt it. */
const signIns = new Map<string, Promise<void>>();

/**
 * Whether the API user can sign in to `system`, asked once per run, not once per worker:
 * Playwright starts a new worker after every failed test, and each refused try counts towards a
 * lock. The first worker that needs it claims the question in the run's directory
 * (RUN_DIR_SETTING) and asks at the first service; the others wait for its answer there. Without
 * the directory (a run without global-setup.ts) each worker asks once. Rejects (`CheckNotRun`)
 * when the user was refused or there was no answer, so that no check is tried.
 */
function apiSignIn(destination: HttpDestination, system: string): Promise<void> {
	let known = signIns.get(system);
	if (!known) {
		known = askSignIn(destination, system);
		signIns.set(system, known);
	}
	return known;
}

async function askSignIn(destination: HttpDestination, system: string): Promise<void> {
	const ask = async () => {
		const [first] = services();
		return first ? (await checkService(destination, first)).problem : undefined;
	};
	const dir = process.env[RUN_DIR_SETTING];
	// The file's name: the system's address and client, not its user or password.
	const problem = dir
		? await signInOfRun(
				join(dir, createHash('sha256').update(system).digest('hex').slice(0, 32)),
				ask
			)
		: await ask();
	if (problem === 'refused' || problem === 'noAnswer') throw new CheckNotRun(problem);
}

/**
 * The run's answer to the API sign-in, in the files at `base`: asked here when this worker claims
 * the question first, else the answer of the worker that did. That one writes its answer also when
 * asking failed (`unexpected`, which stops no check). When a claim has no answer once a request
 * could have had one (its worker ended first), the question is claimed anew, once: a second claim
 * file, which only one of the workers waiting can create.
 */
export async function signInOfRun(
	base: string,
	ask: () => Promise<PreflightProblem | undefined>,
	{ waitMs = REQUEST_MS + 5000, round = 0 }: { waitMs?: number; round?: number } = {}
): Promise<PreflightProblem | undefined> {
	if (claim(`${base}.claim${round}`)) {
		let problem: PreflightProblem | undefined = 'unexpected';
		try {
			problem = await ask();
			return problem;
		} finally {
			// Of this worker alone, so that two answers cannot mix.
			const own = `${base}.${randomUUID()}.tmp`;
			writeFileSync(own, problem ?? '');
			renameSync(own, `${base}.answer`);
		}
	}
	const answer = await answerIn(`${base}.answer`, waitMs);
	if (answer !== late) return answer;
	if (round > 0) return 'noAnswer';
	return signInOfRun(base, ask, { waitMs, round: 1 });
}

/** Whether this worker is the first to create `file`. */
function claim(file: string): boolean {
	try {
		writeFileSync(file, '', { flag: 'wx' });
		return true;
	} catch {
		return false;
	}
}

/** No answer in the file by the time there could have been one. */
const late = Symbol('late');

/** The answer another worker leaves in `file`, or `late`. */
async function answerIn(
	file: string,
	waitMs: number
): Promise<PreflightProblem | undefined | typeof late> {
	const until = Date.now() + waitMs;
	while (!existsSync(file)) {
		if (Date.now() > until) return late;
		await sleep(Math.min(200, waitMs));
	}
	const text = readFileSync(file, 'utf8');
	return isProblem(text) ? text : undefined;
}

const isProblem = (text: string): text is PreflightProblem =>
	Object.hasOwn(PREFLIGHT_PROBLEMS, text);

/**
 * What is wrong with `value` of `key` from the values file in the system the OData clients call,
 * or undefined when it holds, the catalog has no check for it, or no such system is set up. Asked
 * once per worker, system and key, after the API user's sign-in, which is asked once per run
 * (`apiSignIn`). Rejects when the check could not run (a service that is not active or not allowed
 * for the API user, the user refused, no answer, an address the targets do not allow): the
 * fixture then hands the value out unchecked, with a note (`uncheckedNote`).
 */
export async function testDataProblem<K extends TestDataKey>(
	key: K,
	value: TestDataValue<K>,
	source?: string
): Promise<PreflightProblem | undefined> {
	if (!checks[key]) return undefined;
	// The API calls the OData mock, which knows only the values of its own file.
	const mock = process.env[MOCK_VALUES_SETTING];
	if (mock && (!source || resolve(source) !== resolve(mock)))
		throw new CheckNotRun('mockOtherFile');
	let destination: HttpDestination | undefined;
	try {
		({ destination } = sapApiDestination());
	} catch {
		// http://, or an address the targets do not allow: nothing is sent.
		throw new CheckNotRun(
			isInsecureHttp(process.env.SAP_API_URL ?? '') ? 'insecure' : 'notAllowed'
		);
	}
	if (!destination) return undefined;
	const system = `${destination.url}|${destination.sapClient ?? ''}`;
	if (unusable.has(system)) throw unusable.get(system);
	await apiSignIn(destination, system);
	const id = `${system}|${key}`;
	let answer = checked.get(id);
	if (!answer) {
		answer = runCheck(destination, key, value);
		checked.set(id, answer);
		answer.catch((error: unknown) => {
			const { problem } = failed(error);
			if (problem === 'refused' || problem === 'noAnswer') unusable.set(system, error);
		});
	}
	return await answer;
}

/** The note of a test whose value could not be checked, from the check's error: no value in it. */
export function uncheckedNote(key: string, error: unknown): string {
	const { problem = 'noAnswer', status } = failed(error);
	return `${key}: not checked in SAP, ${PREFLIGHT_PROBLEMS[problem]}${status === undefined ? '' : ` (HTTP ${status})`}`;
}
