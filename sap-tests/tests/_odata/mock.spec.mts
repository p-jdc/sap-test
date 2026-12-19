// KI-generiert, geprüft von: <Name>
// The OData mock (odata/mock/mock.mts) on its own: each test starts a mock in this process, calls its OData
// endpoint the way a client would and checks what the control API reports. No browser, no SAP system. These test
// the mock itself, so they build their requests by hand; API tests of SAP services use the typed clients.
import { test, expect } from '../../sap-plugin';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
	loggedHeaders,
	LoggedRequestSchema,
	namesThisComputer,
	RequestSummarySchema,
	startOdataMock,
	type OdataMockOptions,
	type RunningOdataMock
} from '../../odata/mock/mock.mts';
import { CoreAccess, joinBatch, splitBatch } from '../../odata/mock/changesets.mts';

const SERVICE = 'GWSAMPLE_BASIC';
const BASE = '/sap/opu/odata/IWBEP/GWSAMPLE_BASIC';
const SALES_ORDER_BASE = '/sap/opu/odata/sap/API_SALES_ORDER_SRV';
const DELIVERY_BASE = '/sap/opu/odata/sap/API_OUTBOUND_DELIVERY_SRV;v=0002';

let running: RunningOdataMock[] = [];
async function mock(options: OdataMockOptions = {}) {
	const started = await startOdataMock({ port: 0, ...options });
	running.push(started);
	return started;
}
test.afterEach(async () => {
	await Promise.all(running.map((m) => m.close()));
	running = [];
});

const odata = (m: RunningOdataMock, path: string, init?: RequestInit) =>
	fetch(`${m.odataUrl}${BASE}${path}`, init);

async function control(
	m: RunningOdataMock,
	method: string,
	path: string,
	body?: unknown,
	headers: Record<string, string> = {}
) {
	const response = await fetch(`${m.controlUrl}${path}`, {
		method,
		headers: { 'content-type': 'application/json', ...headers },
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	return { status: response.status, body: JSON.parse(await response.text()) as unknown };
}

const ListSchema = z.object({
	instance: z.string(),
	cursor: z.number(),
	oldest: z.number().nullable(),
	requests: z.array(RequestSummarySchema.strict())
});

async function logged(m: RunningOdataMock, query = '') {
	const { status, body } = await control(m, 'GET', `/requests${query}`);
	expect(status).toBe(200);
	return ListSchema.parse(body);
}

const newProduct = (id: string) => ({
	ProductID: id,
	TypeCode: 'PR',
	Category: 'Notebooks',
	Name: 'Mock test product',
	SupplierID: '0100000000',
	TaxTarifCode: 1,
	MeasureUnit: 'EA',
	CurrencyCode: 'EUR',
	Price: '9.99'
});

test('serves the configured services and says where', async () => {
	const m = await mock();
	const { status, body } = await control(m, 'GET', '/info');
	expect(status).toBe(200);
	expect(body).toMatchObject({
		odataUrl: m.odataUrl,
		services: [
			{ name: SERVICE, basePath: BASE },
			{ name: 'API_SALES_ORDER_SRV', basePath: SALES_ORDER_BASE },
			{ name: 'API_OUTBOUND_DELIVERY_SRV', basePath: DELIVERY_BASE },
			{ name: 'API_BUSINESS_PARTNER', basePath: '/sap/opu/odata/sap/API_BUSINESS_PARTNER' },
			{ name: 'API_PRODUCT_SRV', basePath: '/sap/opu/odata/sap/API_PRODUCT_SRV' },
			{
				name: 'API_MATERIAL_STOCK_SRV',
				basePath: '/sap/opu/odata/sap/API_MATERIAL_STOCK_SRV'
			}
		]
	});
	const response = await odata(m, '/ProductSet?$format=json');
	expect(response.status).toBe(200);
});

test('logs each request with its service, status and bodies; the list leaves the bodies out', async () => {
	const m = await mock();
	const read = await odata(m, "/ProductSet('MK-1000')?$format=json");
	expect(read.status).toBe(200);
	const created = await odata(m, '/ProductSet', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify(newProduct('MKLOG'))
	});
	expect(created.status).toBe(201);
	await fetch(`${m.odataUrl}/nothing/here`);

	const { requests, cursor } = await logged(m);
	expect(requests.map((r) => [r.method, r.service, r.status, r.answer])).toEqual([
		['GET', SERVICE, 200, 'normal'],
		['POST', SERVICE, 201, 'normal'],
		['GET', null, 404, 'normal']
	]);
	expect(requests[0]?.url).toBe(`${BASE}/ProductSet('MK-1000')?$format=json`);
	expect(cursor).toBe(requests.at(-1)?.seq);

	const post = requests[1];
	const { body } = await control(m, 'GET', `/requests/${post?.seq}`);
	const full = LoggedRequestSchema.parse(body);
	expect(JSON.parse(full.requestBody ?? '{}')).toMatchObject({ ProductID: 'MKLOG' });
	expect(full.requestType).toBe('application/json');
	expect(full.responseBody).toContain('MKLOG');

	// Only newer ones with `after`; with `limit`, the newest of them. `oldest` is the oldest still held.
	expect((await logged(m, `?after=${post?.seq}`)).requests).toHaveLength(1);
	const newest = await logged(m, '?limit=1');
	expect(newest.requests.map((r) => r.seq)).toEqual([3]);
	expect(newest.oldest).toBe(1);
	// Cleared, the numbering goes on.
	expect((await control(m, 'DELETE', '/requests')).status).toBe(200);
	expect(await logged(m)).toMatchObject({ requests: [], oldest: null, cursor: 3 });
	await odata(m, '/ProductSet/$count');
	expect((await logged(m)).requests[0]?.seq).toBe(4);
});

test('a $batch request is logged with what it carried', async () => {
	const m = await mock();
	const boundary = 'batch_mock';
	const body = [
		`--${boundary}`,
		'Content-Type: application/http',
		'Content-Transfer-Encoding: binary',
		'',
		'GET ProductSet?$top=1 HTTP/1.1',
		'Accept: application/json',
		'',
		'',
		`--${boundary}--`,
		''
	].join('\r\n');
	const response = await odata(m, '/$batch', {
		method: 'POST',
		headers: { 'content-type': `multipart/mixed; boundary=${boundary}` },
		body
	});
	expect(response.status).toBe(200);
	const [entry] = (await logged(m)).requests;
	const { body: full } = await control(m, 'GET', `/requests/${entry?.seq}`);
	const logEntry = LoggedRequestSchema.parse(full);
	expect(logEntry.requestBody).toContain('GET ProductSet?$top=1');
	expect(logEntry.responseBody).toContain('MK-1000');
});

test('fails a service as set, in SAP Gateway form, until set back', async () => {
	const m = await mock();
	const set = await control(m, 'PUT', `/answers/${SERVICE}`, {
		mode: 'fail',
		status: 503,
		message: 'Backend down'
	});
	expect(set.status).toBe(200);
	expect((await control(m, 'GET', '/answers')).body).toEqual({
		[SERVICE]: { mode: 'fail', status: 503, message: 'Backend down' }
	});

	const response = await odata(m, '/ProductSet?$format=json');
	expect(response.status).toBe(503);
	expect(await response.json()).toMatchObject({
		error: { message: { lang: 'en', value: 'Backend down' } }
	});
	expect((await logged(m)).requests[0]).toMatchObject({ status: 503, answer: 'fail' });

	expect((await control(m, 'DELETE', `/answers/${SERVICE}`)).status).toBe(200);
	expect((await odata(m, '/ProductSet?$format=json')).status).toBe(200);
	expect((await control(m, 'GET', '/answers')).body).toEqual({});
});

test('answers late as set', async () => {
	const m = await mock();
	await control(m, 'PUT', `/answers/${SERVICE}`, { mode: 'slow', delayMs: 400 });
	const started = Date.now();
	const response = await odata(m, '/ProductSet/$count');
	expect(response.status).toBe(200);
	expect(Date.now() - started).toBeGreaterThanOrEqual(400);
	const [entry] = (await logged(m)).requests;
	expect(entry).toMatchObject({ status: 200, answer: 'slow' });
	expect(entry?.durationMs).toBeGreaterThanOrEqual(400);
});

test('fails only the share of requests set, and says when to try again', async () => {
	// The mock draws one number per request: below 0.5 fails at a rate of 50 %, from 0.5 on it doesn't.
	let draws = 0;
	const m = await mock({ random: () => (draws++ % 2 === 0 ? 0.1 : 0.7) });
	await control(m, 'PUT', `/answers/${SERVICE}`, {
		mode: 'fail',
		status: 429,
		message: 'Too many requests',
		rate: 50,
		retryAfterSeconds: 30
	});

	const first = await odata(m, '/ProductSet/$count');
	expect(first.status).toBe(429);
	expect(first.headers.get('retry-after')).toBe('30');
	const second = await odata(m, '/ProductSet/$count');
	expect(second.status).toBe(200);
	expect(second.headers.get('retry-after')).toBeNull();

	const { requests } = await logged(m);
	expect(requests.map((r) => [r.status, r.answer])).toEqual([
		[429, 'fail'],
		[200, 'normal']
	]);
	const { body } = await control(m, 'GET', `/requests/${requests[0]?.seq}`);
	expect(LoggedRequestSchema.parse(body).responseHeaders).toMatchObject({ 'retry-after': '30' });
});

test('answers late at random, within the range set', async () => {
	// The highest draw gives the longest delay: 100 ms plus all of the 400 ms range.
	const m = await mock({ random: () => 0.999 });
	await control(m, 'PUT', `/answers/${SERVICE}`, { mode: 'slow', delayMs: 100, maxDelayMs: 500 });
	expect((await control(m, 'GET', '/answers')).body).toEqual({
		[SERVICE]: { mode: 'slow', delayMs: 100, maxDelayMs: 500 }
	});
	const started = Date.now();
	expect((await odata(m, '/ProductSet/$count')).status).toBe(200);
	expect(Date.now() - started).toBeGreaterThanOrEqual(500);
});

test('keeps the headers sent and answered, without logins, cookies or tokens', async () => {
	const m = await mock();
	const secrets = ['c2VjcmV0OnBhc3M=', 's3cr3t-session', 'tok-123', 'sso-ticket'];
	await odata(m, '/ProductSet/$count', {
		headers: {
			authorization: `Basic ${secrets[0]}`,
			cookie: `SAP_SESSIONID_X=${secrets[1]}`,
			'x-csrf-token': secrets[2] ?? '',
			MYSAPSSO2: secrets[3] ?? '',
			'sap-client': '100'
		}
	});
	// A CSRF token request asks with "Fetch", and the mock answers with a token.
	await odata(m, '/', { method: 'HEAD', headers: { 'x-csrf-token': 'Fetch' } });

	const { requests } = await logged(m);
	const [read, fetchToken] = await Promise.all(
		requests.map(async (r) =>
			LoggedRequestSchema.parse((await control(m, 'GET', `/requests/${r.seq}`)).body)
		)
	);
	expect(read?.requestHeaders).toMatchObject({
		authorization: 'Basic (removed)',
		cookie: '(removed)',
		'x-csrf-token': '(removed)',
		mysapsso2: '(removed)',
		'sap-client': '100'
	});
	expect(read?.responseHeaders['content-type']).toBeTruthy();
	expect(fetchToken?.requestHeaders['x-csrf-token']).toBe('Fetch');
	expect(fetchToken?.responseHeaders['x-csrf-token']).toBe('(removed)');
	// Nowhere in what the log holds, nor in the list.
	const held = JSON.stringify([read, fetchToken, await logged(m)]);
	for (const secret of [...secrets, 'mock-token']) expect(held).not.toContain(secret);
});

// A made-up login for the header tests: "Bearer" and a word, never a real token.
const bearer = (word: string) => `Bearer ${word}-login`;

test('loggedHeaders keeps the values only of known harmless headers', () => {
	expect(
		loggedHeaders({
			'set-cookie': ['SAP_SESSIONID=abc; HttpOnly', 'sap-usercontext=sap-client=100'],
			Authorization: bearer('test'),
			'proxy-authorization': 'Negotiate YIIG',
			// Logins under other names: a list of secret headers would have to foresee each one.
			'x-approuter-authorization': bearer('approuter'),
			'sap-connectivity-authentication': bearer('connectivity'),
			'x-forwarded-authorization': bearer('proxy'),
			'ocp-apim-subscription-key': 'apim-key-1',
			'x-jwt-assertion': 'assertion-login',
			'x-api-key': 'k-1',
			'x-sap-security-session': 'create',
			'x-some-gateway-header': 'unknown-value',
			// What HTTP and OData need keeps its value.
			'content-length': 12,
			accept: 'application/json',
			'sap-client': '100',
			dataserviceversion: '2.0',
			'if-match': 'W/"etag-1"',
			'user-agent': 'test'
		})
	).toEqual({
		'set-cookie': '(removed)',
		authorization: 'Bearer (removed)',
		'proxy-authorization': 'Negotiate (removed)',
		'x-approuter-authorization': 'Bearer (removed)',
		'sap-connectivity-authentication': 'Bearer (removed)',
		'x-forwarded-authorization': 'Bearer (removed)',
		'ocp-apim-subscription-key': '(removed)',
		'x-jwt-assertion': '(removed)',
		'x-api-key': '(removed)',
		'x-sap-security-session': '(removed)',
		'x-some-gateway-header': '(removed)',
		'content-length': '12',
		accept: 'application/json',
		'sap-client': '100',
		dataserviceversion: '2.0',
		'if-match': 'W/"etag-1"',
		'user-agent': 'test'
	});
	// SAP's CSRF header keeps "Fetch" and "Required", which are no tokens.
	expect(loggedHeaders({ 'x-csrf-token': 'Required' })).toEqual({ 'x-csrf-token': 'Required' });
	// A login without a scheme keeps nothing.
	expect(loggedHeaders({ authorization: 'opaque-secret' })).toEqual({ authorization: '(removed)' });
});

test('refuses answers it cannot give, and services it does not serve', async () => {
	const m = await mock();
	for (const answer of [
		{ mode: 'fail', status: 200, message: 'x' },
		{ mode: 'fail', status: 503, message: 'x', rate: 0 },
		{ mode: 'fail', status: 503, message: 'x', rate: 101 },
		{ mode: 'fail', status: 429, message: 'x', retryAfterSeconds: -1 },
		{ mode: 'slow', delayMs: 500, maxDelayMs: 100 }
	])
		expect((await control(m, 'PUT', `/answers/${SERVICE}`, answer)).status).toBe(400);
	expect((await control(m, 'GET', '/answers')).body).toEqual({});
	expect(
		(await control(m, 'PUT', '/answers/NO_SUCH_SRV', { mode: 'slow', delayMs: 10 })).status
	).toBe(404);
	expect((await control(m, 'GET', '/services/NO_SUCH_SRV/sets')).status).toBe(404);
});

test('shows the entity sets and their data, and its own reads stay out of the log', async () => {
	const m = await mock();
	const sets = z
		.array(z.object({ name: z.string(), count: z.number() }))
		.parse((await control(m, 'GET', `/services/${SERVICE}/sets`)).body);
	expect(sets).toContainEqual({ name: 'ProductSet', count: 3 });

	const { body } = await control(m, 'GET', `/services/${SERVICE}/sets/ProductSet?top=2`);
	const page = z
		.object({ count: z.number(), rows: z.array(z.record(z.string(), z.unknown())) })
		.parse(body);
	expect(page.count).toBe(3);
	expect(page.rows).toHaveLength(2);
	expect(page.rows[0]).toMatchObject({ ProductID: 'MK-1000' });
	// Without OData's own fields and the navigation properties it didn't expand.
	expect(page.rows[0]).not.toHaveProperty('__metadata');
	expect(page.rows[0]).not.toHaveProperty('ToSupplier');

	// Even with a failing answer set: the page still sees the data.
	await control(m, 'PUT', `/answers/${SERVICE}`, { mode: 'fail', status: 500, message: 'down' });
	expect((await control(m, 'GET', `/services/${SERVICE}/sets/ProductSet`)).status).toBe(200);
	expect((await logged(m)).requests).toEqual([]);
});

test('a reset brings back the data of the files, and keeps log and answers', async () => {
	const m = await mock();
	const count = async () => Number(await (await odata(m, '/ProductSet/$count')).text());
	await odata(m, '/ProductSet', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(newProduct('MKRESET'))
	});
	expect(await count()).toBe(4);
	await control(m, 'PUT', `/answers/${SERVICE}`, { mode: 'slow', delayMs: 1 });

	expect((await control(m, 'POST', '/reset')).status).toBe(200);
	expect(await count()).toBe(3);
	expect((await logged(m)).requests).toHaveLength(3);
	expect((await control(m, 'GET', '/answers')).body).toEqual({
		[SERVICE]: { mode: 'slow', delayMs: 1 }
	});
});

test('the control API needs its token, and JSON for changes', async () => {
	const m = await mock({ controlToken: 'secret-token' });
	expect((await control(m, 'GET', '/health')).status).toBe(200);
	expect((await control(m, 'GET', '/requests')).status).toBe(401);
	expect(
		(await control(m, 'GET', '/requests', undefined, { authorization: 'Bearer secret-token' }))
			.status
	).toBe(200);
	const form = await fetch(`${m.controlUrl}/reset`, {
		method: 'POST',
		headers: { authorization: 'Bearer secret-token', 'content-type': 'text/plain' },
		body: 'x'
	});
	expect(form.status).toBe(415);
});

test('listens only on this computer: it has no login', async () => {
	await expect(startOdataMock({ port: 0, host: '0.0.0.0' })).rejects.toThrow(
		/only listens on this computer/
	);
	await expect(startOdataMock({ port: 0, controlHost: '192.168.1.5' })).rejects.toThrow(
		/only listens on this computer/
	);
});

/** A GET with the Host header a browser would send for a page's own name pointed at this computer. */
function getAs(m: RunningOdataMock, host: string, path: string): Promise<number> {
	const { hostname, port } = new URL(m.odataUrl);
	return new Promise((done, failed) => {
		httpRequest({ hostname, port, path, headers: { host } }, (response) => {
			response.resume();
			done(response.statusCode ?? 0);
		})
			.on('error', failed)
			.end();
	});
}

test('answers only to a name of this computer, so a web page cannot reach it under a name of its own', async () => {
	const m = await mock();
	const { port } = new URL(m.odataUrl);
	const path = `${BASE}/ProductSet?$top=1&$format=json`;
	for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, 'app.localhost'])
		expect(await getAs(m, host, path), host).toBe(200);
	const before = (await logged(m)).requests.length;
	for (const host of [
		`evil.example:${port}`,
		`127.0.0.1.evil.example:${port}`,
		`localhost.evil.example:${port}`,
		'192.168.1.5'
	])
		expect(await getAs(m, host, path), host).toBe(403);
	// What it refused is no request of a test or an app.
	expect((await logged(m)).requests.length).toBe(before);

	expect(namesThisComputer(undefined)).toBe(false);
	expect(namesThisComputer('')).toBe(false);
	expect(namesThisComputer('a b')).toBe(false);
	expect(namesThisComputer('LOCALHOST.')).toBe(true);
});

const FETCH_METADATA = fileURLToPath(new URL('../../odata/fetch-metadata.mjs', import.meta.url));

const fetchMetadata = (url: string) =>
	spawnSync(process.execPath, [FETCH_METADATA], {
		cwd: dirname(dirname(FETCH_METADATA)),
		encoding: 'utf8',
		// Given here, so nothing is read from the settings file. Port 9 answers nobody.
		env: {
			...process.env,
			SAP_API_URL: url,
			SAP_API_USERNAME: 'someone',
			SAP_API_PASSWORD: 'not-sent',
			SAP_CLIENT: ''
		}
	});

test('the metadata download sends the API password only over https, or to this computer', () => {
	const refused = fetchMetadata('http://sap.example.com:9');
	expect(refused.status).toBe(1);
	expect(refused.stderr).toContain('SAP_API_URL must start with https://');
	expect(refused.stderr + refused.stdout).not.toContain('not-sent');
	// Not refused for http to this computer: it goes on to the request, which nothing answers.
	const local = fetchMetadata('http://127.0.0.1:9');
	expect(local.stderr).not.toContain('must start with https://');
});

test('sales orders: a new one gets a number, its deep-inserted parts land in their own sets and go with it', async () => {
	const m = await mock();
	const salesOrder = (path: string, init?: RequestInit) =>
		fetch(`${m.odataUrl}${SALES_ORDER_BASE}${path}`, init);
	const count = async (set: string) => Number(await (await salesOrder(`/${set}/$count`)).text());
	const create = () =>
		salesOrder('/A_SalesOrder', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({
				SalesOrderType: 'OR',
				SoldToParty: '10100001',
				to_Partner: { results: [{ PartnerFunction: 'WE', Customer: '10100001' }] },
				to_Item: {
					results: [
						{
							// No item number: numbered 10, as S/4HANA does.
							Material: 'TG11',
							RequestedQuantity: '3',
							to_ScheduleLine: { results: [{ ScheduleLineOrderQuantity: '3' }] }
						}
					]
				}
			})
		});
	const NumberSchema = z.object({ d: z.object({ SalesOrder: z.string() }) });

	const created = await create();
	expect(created.status).toBe(201);
	const { SalesOrder: number } = NumberSchema.parse(await created.json()).d;
	// One above the highest number in A_SalesOrder.json, as a number range would give it.
	expect(number).toBe('1000003');

	const read = await salesOrder(
		`/A_SalesOrder('${number}')?$expand=to_Item/to_ScheduleLine,to_Partner&$format=json`
	);
	const order = z
		.object({
			d: z.object({
				to_Item: z.object({
					results: z.array(
						z.object({
							SalesOrder: z.string(),
							SalesOrderItem: z.string(),
							to_ScheduleLine: z.object({
								results: z.array(z.object({ SalesOrder: z.string(), ScheduleLine: z.string() }))
							})
						})
					)
				}),
				to_Partner: z.object({
					results: z.array(z.object({ SalesOrder: z.string(), PartnerFunction: z.string() }))
				})
			})
		})
		.parse(await read.json()).d;
	expect(order.to_Item.results).toMatchObject([{ SalesOrder: number, SalesOrderItem: '10' }]);
	expect(order.to_Item.results[0].to_ScheduleLine.results).toEqual([
		expect.objectContaining({ SalesOrder: number, ScheduleLine: '1' })
	]);
	expect(order.to_Partner.results).toEqual([
		expect.objectContaining({ SalesOrder: number, PartnerFunction: 'WE' })
	]);
	expect(await count('A_SalesOrderItem')).toBe(4);

	// As on S/4HANA, which keeps an ETag on the order: no delete without If-Match.
	expect((await salesOrder(`/A_SalesOrder('${number}')`, { method: 'DELETE' })).status).toBe(428);
	expect(
		(
			await salesOrder(`/A_SalesOrder('${number}')`, {
				method: 'DELETE',
				headers: { 'if-match': '*' }
			})
		).status
	).toBe(204);
	expect(await count('A_SalesOrder')).toBe(2);
	expect(await count('A_SalesOrderItem')).toBe(3);
	expect(await count('A_SalesOrderScheduleLine')).toBe(3);
	expect(await count('A_SalesOrderHeaderPartner')).toBe(4);

	// A reset brings back the data of the files, and with it the numbers.
	expect(NumberSchema.parse(await (await create()).json()).d.SalesOrder).toBe('1000003');
	expect(NumberSchema.parse(await (await create()).json()).d.SalesOrder).toBe('1000004');
	expect((await control(m, 'POST', '/reset')).status).toBe(200);
	expect(NumberSchema.parse(await (await create()).json()).d.SalesOrder).toBe('1000003');
});

test('deliveries: refused as S/4HANA refuses them, and the order follows the delivery', async () => {
	const m = await mock();
	const call = (
		base: string,
		path: string,
		init: RequestInit & { json?: boolean; ifMatch?: boolean } = {}
	) =>
		fetch(`${m.odataUrl}${base}${path}`, {
			...init,
			headers: {
				accept: 'application/json',
				...(init.json ? { 'content-type': 'application/json' } : {}),
				...(init.ifMatch ? { 'if-match': '*' } : {})
			}
		});
	const status = async (path: string) =>
		z
			.object({ d: z.record(z.string(), z.unknown()) })
			.parse(await (await call(SALES_ORDER_BASE, `${path}?$format=json`)).json()).d;
	const deliver = (order: string, item: string) =>
		call(DELIVERY_BASE, '/A_OutbDeliveryHeader', {
			method: 'POST',
			json: true,
			body: JSON.stringify({
				to_DeliveryDocumentItem: {
					results: [{ ReferenceSDDocument: order, ReferenceSDDocumentItem: item }]
				}
			})
		});
	const deliveries = async () =>
		Number(await (await call(DELIVERY_BASE, '/A_OutbDeliveryHeader/$count')).text());

	// A reference to an order item that does not exist, or is delivered already: nothing is stored.
	expect((await deliver('9999999', '10')).status).toBe(400);
	expect((await deliver('1000002', '10')).status).toBe(400);
	expect(await deliveries()).toBe(1);

	const created = await deliver('1000001', '10');
	expect(created.status).toBe(201);
	const { DeliveryDocument: delivery } = z
		.object({ d: z.object({ DeliveryDocument: z.string() }) })
		.parse(await created.json()).d;
	// The refused ones took no number.
	expect(delivery).toBe('80000002');
	// One of two items delivered: partly.
	expect((await status("/A_SalesOrder('1000001')")).OverallDeliveryStatus).toBe('B');
	expect(
		(await status("/A_SalesOrderItem(SalesOrder='1000001',SalesOrderItem='10')")).DeliveryStatus
	).toBe('C');

	const action = (name: string, ifMatch = true) =>
		call(DELIVERY_BASE, `/${name}?DeliveryDocument='${delivery}'`, { method: 'POST', ifMatch });
	// As on S/4HANA, which keeps an ETag on the delivery: no action and no delete without If-Match.
	expect((await action('PickAllItems', false)).status).toBe(428);
	expect(
		(await call(DELIVERY_BASE, `/A_OutbDeliveryHeader('${delivery}')`, { method: 'DELETE' })).status
	).toBe(428);
	expect((await action('PostGoodsIssue')).status).toBe(400);
	expect((await action('PickAllItems')).status).toBe(200);
	expect((await action('PostGoodsIssue')).status).toBe(200);
	expect((await action('PostGoodsIssue')).status).toBe(400);
	expect((await action('PickOneItem')).status).toBe(501);
	// Not simulated wins over everything: also bound to an item, also for a delivery that does not exist.
	const notSimulated = (path: string) =>
		call(DELIVERY_BASE, path, { method: 'POST', ifMatch: true });
	expect(
		(
			await notSimulated(
				`/CreateBatchSplitItem?DeliveryDocument='${delivery}'&DeliveryDocumentItem='10'&Batch='B1'`
			)
		).status
	).toBe(501);
	expect((await notSimulated(`/PickOneItem?DeliveryDocument='99999999'`)).status).toBe(501);

	// An order with a delivery stays; a delivery with goods issue stays.
	const remove = (base: string, path: string) =>
		call(base, path, { method: 'DELETE', ifMatch: true });
	expect((await remove(SALES_ORDER_BASE, "/A_SalesOrder('1000001')")).status).toBe(400);
	expect((await remove(DELIVERY_BASE, `/A_OutbDeliveryHeader('${delivery}')`)).status).toBe(400);

	expect((await action('ReverseGoodsIssue')).status).toBe(200);
	expect((await remove(DELIVERY_BASE, `/A_OutbDeliveryHeader('${delivery}')`)).status).toBe(204);
	expect(Number(await (await call(DELIVERY_BASE, '/A_OutbDeliveryItem/$count')).text())).toBe(1);
	expect((await status("/A_SalesOrder('1000001')")).OverallDeliveryStatus).toBe('A');
});

const GatewayErrorSchema = z.object({
	error: z.object({ code: z.string(), message: z.object({ value: z.string() }) })
});

test('an entity it does not have is answered with 404 in SAP Gateway form', async () => {
	const m = await mock();
	const missing = await odata(m, "/ProductSet('NOPE')?$format=json");
	expect(missing.status).toBe(404);
	expect(missing.headers.get('content-type')).toContain('application/json');
	const { error } = GatewayErrorSchema.parse(await missing.json());
	expect(error.code).toBe('MOCK/404');
	expect(error.message.value).toContain("ProductSet('NOPE')");
	// Outside the services, the empty 404 stays.
	const elsewhere = await fetch(`${m.odataUrl}/nothing/here`);
	expect(elsewhere.status).toBe(404);
	expect(await elsewhere.text()).toBe('');
});

test('products have an ETag: a change needs it in If-Match, and an outdated one is refused', async () => {
	const m = await mock();
	// OData V2 JSON holds an entity's ETag in `__metadata.etag`.
	const METADATA = '__metadata';
	const ProductSchema = z.object({
		d: z.object({
			[METADATA]: z.object({ etag: z.string() }),
			// Edm.Decimal: a string as SAP sends it, a number after a change in the mock.
			Price: z.coerce.number(),
			ChangedAt: z.string().nullish()
		})
	});
	const read = async (query = '') =>
		ProductSchema.parse(
			await (await odata(m, `/ProductSet('MK-1000')?$format=json${query}`)).json()
		).d;
	const change = (price: string, ifMatch?: string, more: Record<string, unknown> = {}) =>
		odata(m, "/ProductSet('MK-1000')", {
			method: 'PATCH',
			headers: {
				'content-type': 'application/json',
				accept: 'application/json',
				...(ifMatch ? { 'if-match': ifMatch } : {})
			},
			body: JSON.stringify({ Price: price, ...more })
		});

	const before = await read();
	const etag = before[METADATA].etag;
	expect(etag).toMatch(/^W\/"datetime'/);

	const without = await change('1.00');
	expect(without.status).toBe(428);
	expect(GatewayErrorSchema.parse(await without.json()).error.code).toBe('MOCK/428');

	// The mock answers a change with the changed entity (200), SAP Gateway with none (204). Both
	// name the new ETag, so the client can change it again.
	const changed = await change('2.00', etag);
	expect(changed.ok).toBe(true);
	const after = await read();
	expect(after.Price).toBe(2);
	expect(after[METADATA].etag).not.toBe(etag);
	expect(changed.headers.get('etag')).toBe(after[METADATA].etag);

	// The ETag comes from the product as stored, also when the read leaves ChangedAt out.
	expect((await read('&$select=ProductID,Price'))[METADATA].etag).toBe(after[METADATA].etag);

	// An outdated ETag is refused also when the body carries the ChangedAt read with it.
	const resent = await change('3.00', etag, { ChangedAt: before.ChangedAt ?? null });
	expect(resent.status).toBe(412);

	const outdated = await change('3.00', etag);
	expect(outdated.status).toBe(412);
	expect(GatewayErrorSchema.parse(await outdated.json()).error.code).toBe('MOCK/412');
	expect((await read()).Price).toBe(2);

	// "*" changes it whatever its ETag.
	expect((await change('4.00', '*')).ok).toBe(true);
	expect((await read()).Price).toBe(4);
});

/** A new product like MK-1000, with the ID given, as a create in a $batch or alone would send it. */
async function productLike(m: RunningOdataMock, productId: string) {
	const NAVIGATION = /^To/;
	const { d } = z
		.object({ d: z.record(z.string(), z.unknown()) })
		.parse(await (await odata(m, "/ProductSet('MK-1000')?$format=json")).json());
	const fields = Object.entries(d).filter(
		([name]) => !name.startsWith('__') && !NAVIGATION.test(name)
	);
	return JSON.stringify({ ...Object.fromEntries(fields), ProductID: productId });
}

const createPart = (body: string, id: number) =>
	[
		'Content-Type: application/http',
		'Content-Transfer-Encoding: binary',
		`Content-ID: ${id}`,
		'',
		'POST ProductSet HTTP/1.1',
		'Content-Type: application/json',
		'Accept: application/json',
		'',
		body,
		''
	].join('\r\n');

function batchBody(boundary: string, parts: (string | string[])[]) {
	const lines: string[] = [];
	for (const [index, part] of parts.entries()) {
		lines.push(`--${boundary}`);
		if (typeof part === 'string') {
			lines.push(
				'Content-Type: application/http',
				'Content-Transfer-Encoding: binary',
				'',
				part,
				'',
				''
			);
			continue;
		}
		const changeset = `changeset_${index}`;
		lines.push(`Content-Type: multipart/mixed; boundary=${changeset}`, '');
		for (const write of part) lines.push(`--${changeset}`, write);
		lines.push(`--${changeset}--`, '');
	}
	lines.push(`--${boundary}--`, '');
	return lines.join('\r\n');
}

test('a product ID that exists is refused with 400 in SAP Gateway form', async () => {
	const m = await mock();
	const duplicate = await odata(m, '/ProductSet', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: await productLike(m, 'MK-1000')
	});
	expect(duplicate.status).toBe(400);
	expect(GatewayErrorSchema.parse(await duplicate.json()).error.code).toBe('MOCK/400');
});

test('a changeset in $batch is saved whole or not at all, and the other parts are answered', async () => {
	const m = await mock();
	const boundary = 'batch_atomic';
	const body = batchBody(boundary, [
		[createPart(await productLike(m, 'PW-KEPT'), 1)],
		[
			createPart(await productLike(m, 'PW-UNDONE'), 2),
			createPart(await productLike(m, 'MK-1000'), 3)
		],
		"GET ProductSet('PW-KEPT')?$format=json HTTP/1.1"
	]);
	const response = await odata(m, '/$batch', {
		method: 'POST',
		headers: { 'content-type': `multipart/mixed; boundary=${boundary}` },
		body
	});
	expect(response.status).toBe(200);
	const answerType = response.headers.get('content-type') ?? '';
	const answerBoundary = /boundary=([^;]+)/.exec(answerType)?.[1];
	expect(answerBoundary, answerType).toBeDefined();
	const parts = (await response.text()).split(`--${answerBoundary}`).slice(1, -1);
	expect(parts).toHaveLength(3);
	const [kept, refused, read] = parts;
	expect(kept).toContain('multipart/mixed');
	expect(kept).toContain('HTTP/1.1 201');
	// A failed changeset is answered with one error, not one answer per write.
	expect(refused).not.toContain('multipart/mixed');
	expect(refused).toContain('HTTP/1.1 400');
	expect(refused).toContain('MOCK/400');
	expect(read).toContain('HTTP/1.1 200');
	expect(read).toContain('PW-KEPT');

	expect((await odata(m, "/ProductSet('PW-KEPT')?$format=json")).status).toBe(200);
	expect(
		(await odata(m, "/ProductSet('PW-UNDONE')?$format=json")).status,
		'the write before the failed one was kept'
	).toBe(404);
	expect((await odata(m, "/ProductSet('MK-1000')?$format=json")).status).toBe(200);
	// One $batch in the log, with its status: the mock sends each part on to itself, unlogged.
	const batches = (await logged(m)).requests.filter((entry) => entry.url.includes('$batch'));
	expect(batches).toMatchObject([{ method: 'POST', status: 200 }]);
});

test('a $batch sent with Expect: 100-continue and Keep-Alive is answered', async () => {
	// curl sends Expect for large bodies, .NET by default; fetch refuses to send either header.
	const m = await mock();
	const { hostname, port } = new URL(m.odataUrl);
	const boundary = 'batch_expect';
	const body = batchBody(boundary, ['GET ProductSet?$top=1&$format=json HTTP/1.1']);
	const answer = await new Promise<{ status: number; text: string }>((done, failed) => {
		const sent = httpRequest(
			{
				hostname,
				port,
				method: 'POST',
				path: `${BASE}/$batch`,
				headers: {
					'content-type': `multipart/mixed; boundary=${boundary}`,
					'content-length': Buffer.byteLength(body),
					expect: '100-continue',
					'keep-alive': 'timeout=5'
				}
			},
			(response) => {
				let text = '';
				response.setEncoding('utf8');
				response.on('data', (chunk: string) => (text += chunk));
				response.on('end', () => done({ status: response.statusCode ?? 0, text }));
			}
		);
		sent.on('error', failed);
		sent.on('continue', () => sent.end(body));
	});
	expect(answer.status, answer.text).toBe(200);
	expect(answer.text).toContain('MK-1000');
});

/** A read in a $batch, from after its delimiter, with `data` in its body. */
const readPart = (data: string) =>
	['', 'Content-Type: application/http', '', 'GET ProductSet HTTP/1.1', '', data, ''].join('\r\n');

test('a $batch splits only at its delimiter lines, and joins back to what was sent', () => {
	const boundary = 'batch_x';
	// The boundary's text in a part's data, inside a line and at the start of one.
	const parts = [readPart('{"Name":"--batch_x"}'), readPart('--batch_x is in a name')];
	const body = joinBatch(boundary, parts);
	const split = splitBatch(body, boundary);
	expect(split?.map((part) => part.raw)).toEqual(parts);
	expect(joinBatch(boundary, parts)).toBe(body);
	expect(splitBatch('no batch at all', boundary)).toBeUndefined();
});

test('a changeset waits for the requests running, and later requests wait for it', async () => {
	// What a rollback restores must not undo writes of tests running next to it.
	const access = new CoreAccess();
	const order: string[] = [];
	let finishFirst: (() => void) | undefined;
	const first = access.shared(async () => {
		order.push('read starts');
		await new Promise<void>((done) => {
			finishFirst = done;
		});
		order.push('read ends');
	});
	const changeset = access.alone(() => {
		order.push('changeset');
		return Promise.resolve();
	});
	const later = access.shared(() => {
		order.push('later read');
		return Promise.resolve();
	});
	await Promise.resolve();
	expect(order, 'the changeset or the later read ran during the first read').toEqual([
		'read starts'
	]);
	finishFirst?.();
	await Promise.all([first, changeset, later]);
	expect(order).toEqual(['read starts', 'read ends', 'changeset', 'later read']);
});

test('a write without a body is answered, not crashed, and logged as it was sent', async () => {
	const m = await mock();
	const response = await odata(m, '/ProductSet', { method: 'POST' });
	expect(response.status).toBeLessThan(500);
	const [entry] = (await logged(m)).requests;
	expect(entry).toMatchObject({ method: 'POST', status: response.status });
	expect(entry).not.toHaveProperty('requestType');
});

// The mock server's body parser is pinned higher than the mock asks for (overrides in package.json).
// It leaves a request without a body undefined where the older one gave {}: these are the shapes
// that reach it that way.
test('an action posted without a body and a JSON create are answered as before', async () => {
	const m = await mock();
	const json = { accept: 'application/json', 'content-type': 'application/json' };
	const shapes: Record<string, string>[] = [{}, json, { 'content-length': '0' }];
	for (const headers of shapes) {
		const action = await odata(m, '/RegenerateAllData?NoOfSalesOrders=1', {
			method: 'POST',
			headers
		});
		expect(action.status).toBe(501);
		expect(await action.text()).toContain('not mocked');
	}
	const created = await odata(m, '/SalesOrderSet', {
		method: 'POST',
		headers: json,
		body: JSON.stringify({ SalesOrderID: 'X1', Note: 'from a test' })
	});
	expect(created.status).toBe(201);
	expect(
		z
			.object({ d: z.object({ SalesOrderID: z.string(), Note: z.string() }) })
			.parse(await created.json()).d
	).toEqual({ SalesOrderID: 'X1', Note: 'from a test' });
});

const BUN = process.env.BUN_BINARY || 'bun';

/** Starts odata/mock/server.mts with an input kept open, as the app does, and waits for its ready line. */
async function startedServer(
	settings: Record<string, string>
): Promise<ChildProcessWithoutNullStreams> {
	// Nothing of a developer's own OData mock settings (playwright.config.ts loads .env into this process).
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([setting]) => !setting.startsWith('ODATA_'))
	);
	const server = fileURLToPath(new URL('../../odata/mock/server.mts', import.meta.url));
	// Under Bun, as the app runs it: what a closed input does to process.stdin differs from Node's.
	const proc = spawn(BUN, ['--no-env-file', server], {
		env: { ...env, ODATA_MOCK_PORT: '0', ODATA_CONTROL_PORT: '0', ...settings },
		stdio: ['pipe', 'pipe', 'pipe']
	});
	let output = '';
	await new Promise<void>((started, failed) => {
		const onData = (chunk: string) => {
			output += chunk;
			if (output.includes('ODATA_READY ')) started();
		};
		proc.stdout.setEncoding('utf8').on('data', onData);
		proc.stderr.setEncoding('utf8').on('data', onData);
		proc.once('exit', (code) => {
			failed(new Error(`the OData mock stopped while starting (exit code ${code}):\n${output}`));
		});
	});
	return proc;
}

test('with ODATA_STOP_WITH_PARENT=1 the server stops when its input closes, as when the app that started it is gone', async () => {
	test.skip(
		Boolean(spawnSync(BUN, ['--version']).error),
		'needs Bun, which the app runs the server with'
	);
	const proc = await startedServer({ ODATA_STOP_WITH_PARENT: '1' });
	try {
		const exited = new Promise<number | null>((done) => proc.once('exit', done));
		proc.stdin.end();
		expect(await exited).toBe(0);
	} finally {
		proc.kill('SIGKILL');
	}
});
