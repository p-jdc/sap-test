import { z } from 'zod';
import { allowsCredentials } from './origin.js';
import { SignavioError } from './signavio-error.js';
import {
	SIGNAVIO_PAGE_SIZE,
	SIGNAVIO_SETTINGS,
	type SignavioFolder,
	type SignavioFolderContent,
	type SignavioModel,
	type SignavioSetting
} from '#lib/shared/signavio.js';

/**
 * A client for the API of SAP Signavio Process Manager, as far as the app needs it: sign in as a
 * technical user, list folders, search models, and read a model's BPMN 2.0 XML.
 *
 * All calls go to the workspace's own host under `/p/`, with the session `POST /p/login` opens.
 * SAP's API guide also names a gateway (`api.<region>.signavio.cloud.sap`, `POST /auth/v1/token`),
 * but the public connector that was checked against a live workspace reports that the gateway
 * refuses the folder and model calls, and that these work under `/p/` on the workspace host:
 * https://github.com/ballerina-platform/module-ballerinax-sap.signavio (docs/spec/sanitations.md).
 * Not yet run against our own workspace.
 */

export interface SignavioConfig {
	/** The workspace's address without a trailing slash, e.g. https://editor.signavio.com. */
	url: string;
	/** The workspace ID (Help > Workspace information in Signavio). */
	tenant: string;
	/** The e-mail address of the technical user. */
	user: string;
	password: string;
}

/** What a workspace ID, a folder ID and a model ID look like: they are written into addresses. */
const ID = /^[A-Za-z0-9]{1,64}$/;

/**
 * The connection's settings from the app's settings, or the names of those not set and what is
 * wrong with those set. Values from the environment file do not pass the Settings page's checks.
 */
export function signavioConfig(
	settings: Record<string, string>
):
	| { config: SignavioConfig; missing?: never; problem?: never }
	| { config?: never; missing: SignavioSetting[]; problem?: string } {
	const missing = SIGNAVIO_SETTINGS.filter((name) => !settings[name]?.trim());
	if (missing.length > 0) return { missing };
	const value = (name: SignavioSetting) => settings[name]?.trim() ?? '';
	const url = URL.parse(value('SIGNAVIO_URL'));
	if (url?.protocol !== 'https:' && url?.protocol !== 'http:')
		return {
			missing: [],
			problem: 'SIGNAVIO_URL is not a web address such as https://editor.signavio.com.'
		};
	if (!allowsCredentials(url.href))
		return {
			missing: [],
			problem:
				'SIGNAVIO_URL must start with https://. Over http:// the password would cross the network unencrypted; only an address on this computer may use http://.'
		};
	if (!ID.test(value('SIGNAVIO_TENANT')))
		return {
			missing: [],
			problem:
				'SIGNAVIO_TENANT must be the workspace ID, letters and digits only: in Signavio, Help > Workspace information.'
		};
	return {
		config: {
			url: url.origin,
			tenant: value('SIGNAVIO_TENANT'),
			user: value('SIGNAVIO_USER'),
			password: settings.SIGNAVIO_PASSWORD ?? ''
		}
	};
}

/** The model in SAP Signavio Process Collaboration Hub, where every reader of the workspace can open it. */
export function signavioLink(config: Pick<SignavioConfig, 'url'>, id: string): string {
	return `${config.url}/p/hub/model/${encodeURIComponent(id)}`;
}

/** One entry of an answer: what it is (`dir`, `mod`, `info`, …), where it is, and its data. */
const Entry = z.object({
	rel: z.string(),
	href: z.string().default(''),
	// An object for folders and models, a list for some relations (`parents`, `priv`).
	rep: z.unknown()
});
const Entries = z.array(Entry);
type Entry = z.infer<typeof Entry>;

// The shapes are known from SAP's description, not from our workspace. A field of another type
// than expected (a null description, a revision number as text) costs that field, not the entry:
// a model must not vanish from a folder because of it.
const Text = z
	.unknown()
	.transform((v) => (typeof v === 'string' ? v : undefined))
	.optional();
const Flag = z
	.unknown()
	.transform((v) => (typeof v === 'boolean' ? v : undefined))
	.optional();
const Count = z
	.unknown()
	.transform((v) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined))
	.optional();

const FolderData = z.object({ name: Text, type: Text, deleted: Flag });

const ModelData = z.object({
	name: Text,
	description: Text,
	type: Text,
	namespace: Text,
	rev: Count,
	revision: Text,
	updated: Text,
	parentName: Text,
	deleted: Flag
});

const SearchData = z.object({ totalNrOfResults: z.number().int().nonnegative().optional() });

/** The ID at the end of an address such as `/model/<id>`; undefined when it is not one of `kind`. */
function idOf(href: string, kind: 'model' | 'directory' | 'revision'): string | undefined {
	const match = new RegExp(`^(?:/p)?/${kind}/([A-Za-z0-9]{1,64})$`).exec(href);
	return match?.[1];
}

/** Signavio's date and time (`2016-04-07 16:02:59 +0200`) as an ISO one. */
export function isoDate(value: string | undefined): string | undefined {
	const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}) ?([+-]\d{2}):?(\d{2})$/.exec(
		value?.trim() ?? ''
	);
	if (!match) return undefined;
	const [, day = '', time = '', hours = '', minutes = ''] = match;
	const date = new Date(`${day}T${time}${hours}:${minutes}`);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** A model entry as the app lists it; undefined for one without a usable ID, or a deleted one. */
function model(
	config: SignavioConfig,
	entry: Entry,
	id = idOf(entry.href, 'model')
): SignavioModel | undefined {
	const data = ModelData.safeParse(entry.rep);
	if (!id || !data.success || data.data.deleted) return undefined;
	const { name, description, type, namespace, rev, revision, updated, parentName } = data.data;
	const result: SignavioModel = {
		id,
		name: name?.trim() || id,
		bpmn: namespace?.includes('bpmn2.0') ?? false,
		link: signavioLink(config, id)
	};
	if (description?.trim()) result.description = description.trim();
	if (type) result.type = type;
	if (rev !== undefined) result.revision = rev;
	const revisionId = revision && idOf(revision, 'revision');
	if (revisionId) result.revisionId = revisionId;
	const changed = isoDate(updated);
	if (changed) result.updated = changed;
	if (parentName) result.folder = parentName;
	return result;
}

/** The names of the folders a workspace starts with, where Signavio's answer carries none. */
const ROOT_NAMES: Record<string, string> = {
	public: 'Shared documents',
	private: 'My documents'
};

function folder(entry: Entry): SignavioFolder | undefined {
	const id = idOf(entry.href, 'directory');
	const data = FolderData.safeParse(entry.rep);
	if (!id || !data.success || data.data.deleted) return undefined;
	// The trash is a folder too: nothing in it is a process to test.
	if (data.data.type === 'trash') return undefined;
	const name = data.data.name?.trim() || ROOT_NAMES[data.data.type ?? ''] || id;
	return { id, name };
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The most an answer may hold: a large diagram with its sub-processes is a few megabytes. */
const MAX_ANSWER = 20_000_000;

/**
 * The body of an answer as text, read piece by piece so that it stops at the limit: an answer
 * that is too large is refused before it is all in memory. A body that stops arriving (the
 * request's time limit also ends the download) is reported as that, not as a wrong answer.
 */
async function bodyText(response: Response, what: string): Promise<string> {
	const tooLarge = () => new SignavioError(`${what}: the answer is larger than the app reads.`);
	if (Number(response.headers.get('content-length') ?? 0) > MAX_ANSWER) throw tooLarge();
	if (!response.body) return '';
	const decoder = new TextDecoder();
	const parts: string[] = [];
	let size = 0;
	try {
		for await (const chunk of response.body) {
			size += chunk.byteLength;
			if (size > MAX_ANSWER) throw tooLarge();
			parts.push(decoder.decode(chunk, { stream: true }));
		}
	} catch (e) {
		if (e instanceof SignavioError) throw e;
		const reason = e instanceof Error ? e.message : String(e);
		throw new SignavioError(`${what}: Signavio's answer did not arrive completely (${reason}).`);
	}
	parts.push(decoder.decode());
	return parts.join('');
}

/** The body of an answer as JSON; null when it is not JSON. */
async function bodyJson(response: Response, what: string): Promise<unknown> {
	const body = await bodyText(response, what);
	try {
		const parsed: unknown = JSON.parse(body);
		return parsed;
	} catch {
		return null;
	}
}

/** What Signavio says in an error answer, shortened; nothing for an HTML page. */
async function detail(response: Response, what: string): Promise<string> {
	const said = (await bodyText(response, what).catch(() => '')).trim();
	if (!said || said.startsWith('<')) return '';
	try {
		const parsed = z
			.object({ message: z.string().optional(), error: z.string().optional() })
			.safeParse(JSON.parse(said));
		if (parsed.success) return (parsed.data.message ?? parsed.data.error ?? '').slice(0, 300);
	} catch {
		// Not JSON: plain text. Its first characters are enough.
	}
	return said.slice(0, 300);
}

/** What to tell a person who signs in through their company's sign-in page, not with a password. */
const SSO_HINT =
	'Where the workspace signs people in through single sign-on, the API needs a technical user with the API Edition licence and its own Signavio password.';

async function failure(response: Response, what: string): Promise<SignavioError> {
	if (response.status === 401)
		return new SignavioError(
			`${what}: Signavio did not accept the user and password, or the session expired. ${SSO_HINT}`,
			401
		);
	if (response.status === 403)
		return new SignavioError(`${what}: the user has no access to this in Signavio (403).`, 403);
	if (response.status === 404)
		return new SignavioError(`${what}: Signavio does not know it (404).`, 404);
	const said = await detail(response, what);
	return new SignavioError(
		`${what}: Signavio answered ${response.status}${said ? `: ${said}` : ''}`,
		response.status
	);
}

/** A signed-in Signavio session. */
export class SignavioSession {
	private readonly cookies = new Map<string, string>();
	/** What sign-in answered: sent back with every request as `x-signavio-id`. */
	private token = '';

	constructor(
		readonly config: SignavioConfig,
		readonly fetchFn: Fetch
	) {}

	private keepCookies(response: Response) {
		// All of them: the host is load-balanced, and its routing cookie must come back too.
		for (const cookie of response.headers.getSetCookie()) {
			const [pair = ''] = cookie.split(';');
			const at = pair.indexOf('=');
			if (at > 0) this.cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
		}
	}

	private async send(path: string, what: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers);
		// Some of Signavio's addresses answer with a page for the browser unless JSON is asked for.
		headers.set('Accept', 'application/json');
		if (this.token) headers.set('x-signavio-id', this.token);
		if (this.cookies.size > 0)
			headers.set(
				'Cookie',
				[...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
			);
		let response: Response;
		try {
			response = await this.fetchFn(`${this.config.url}${path}`, {
				...init,
				headers,
				redirect: 'manual',
				signal: AbortSignal.timeout(30_000)
			});
		} catch (e) {
			const reason = e instanceof Error ? e.message : String(e);
			throw new SignavioError(`${what}: could not reach ${this.config.url} (${reason}).`);
		}
		this.keepCookies(response);
		if (response.status >= 300 && response.status < 400) {
			const target = URL.parse(response.headers.get('location') ?? '', this.config.url);
			throw new SignavioError(
				`${what}: Signavio sent the request on to ${target?.host ?? 'another page'}, as it does for a sign-in in the browser. ${SSO_HINT} Check the address in Settings as well: the workspace's host alone.`,
				response.status
			);
		}
		if (!response.ok) throw await failure(response, what);
		return response;
	}

	private async entries(path: string, what: string): Promise<Entry[]> {
		const response = await this.send(path, what);
		const parsed = Entries.safeParse(await bodyJson(response, what));
		if (!parsed.success)
			throw new SignavioError(`${what}: Signavio's answer is not a list of entries.`);
		return parsed.data;
	}

	async signIn(): Promise<void> {
		const what = 'Signing in to Signavio';
		const response = await this.send('/p/login', what, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				name: this.config.user,
				password: this.config.password,
				tenant: this.config.tenant,
				tokenonly: 'true'
			}).toString()
		});
		const token = (await bodyText(response, what)).trim();
		// A page instead of a token is the sign-in page of the browser.
		if (!token || token.length > 4096 || /[\s<>]/.test(token))
			throw new SignavioError(`${what}: the answer is not a session token. ${SSO_HINT}`);
		if (!this.cookies.has('JSESSIONID'))
			throw new SignavioError(`${what}: the answer carried no session cookie.`);
		this.token = token;
	}

	/** The folders the workspace starts with: the shared documents and the user's own. */
	async roots(): Promise<SignavioFolder[]> {
		const entries = await this.entries('/p/directory', 'Reading the folders of the workspace');
		return entries
			.filter((e) => e.rel === 'dir')
			.map((e) => folder(e))
			.filter((found) => found !== undefined);
	}

	/** A folder with the folders and models directly in it, each sorted by name. */
	async folder(id: string): Promise<SignavioFolderContent> {
		if (!ID.test(id)) throw new SignavioError('A Signavio folder ID has letters and digits only.');
		const entries = await this.entries(`/p/directory/${id}`, 'Reading the folder');
		const info = FolderData.safeParse(entries.find((e) => e.rel === 'info')?.rep);
		const type = info.success ? (info.data.type ?? '') : '';
		const name = (info.success && info.data.name?.trim()) || ROOT_NAMES[type] || id;
		return {
			folder: { id, name },
			folders: entries
				.filter((e) => e.rel === 'dir')
				.map((e) => folder(e))
				.filter((found) => found !== undefined)
				.toSorted(byName),
			models: entries
				.filter((e) => e.rel === 'mod')
				.map((e) => model(this.config, e))
				.filter((found) => found !== undefined)
				.toSorted(byName)
		};
	}

	/** One page of the models whose name or content matches `text`. */
	async search(text: string, offset = 0): Promise<{ models: SignavioModel[]; total: number }> {
		const query = new URLSearchParams({
			q: text,
			types: 'MODEL',
			limit: String(SIGNAVIO_PAGE_SIZE),
			offset: String(offset)
		});
		const entries = await this.entries(`/p/search?${query.toString()}`, 'Searching Signavio');
		const models = entries
			.filter((e) => e.rel === 'mod')
			.map((e) => model(this.config, e))
			.filter((found) => found !== undefined);
		const summary = SearchData.safeParse(entries.find((e) => e.rel === 'search')?.rep);
		const total = summary.success ? summary.data.totalNrOfResults : undefined;
		return { models, total: total ?? offset + models.length };
	}

	/** One model: its name, type and newest revision. */
	async model(id: string): Promise<SignavioModel> {
		if (!ID.test(id)) throw new SignavioError('A Signavio model ID has letters and digits only.');
		const what = 'Reading the model';
		const response = await this.send(`/p/model/${id}/info`, what);
		const body = await bodyJson(response, what);
		// The data itself, or wrapped as an entry like those of a folder.
		const wrapped = Entry.safeParse(body);
		const found = model(
			this.config,
			wrapped.success ? wrapped.data : { rel: 'info', href: '', rep: body },
			id
		);
		if (!found) throw new SignavioError(`${what}: Signavio's answer is not a model.`);
		return found;
	}

	/** A model's newest revision as BPMN 2.0 XML. Only a BPMN diagram has one. */
	async bpmnXml(id: string): Promise<string> {
		if (!ID.test(id)) throw new SignavioError('A Signavio model ID has letters and digits only.');
		const what = 'Reading the diagram';
		const response = await this.send(`/p/model/${id}/bpmn2_0_xml`, what).catch((e: unknown) => {
			if (e instanceof SignavioError && e.status === 400)
				throw new SignavioError(
					`${what}: Signavio has no BPMN 2.0 export for this model. Only BPMN diagrams have one.`,
					400
				);
			throw e;
		});
		const xml = await bodyText(response, what);
		if (!xml.includes('definitions'))
			throw new SignavioError(`${what}: Signavio's answer is not BPMN 2.0 XML.`);
		return xml;
	}
}

/** How long a session is used again before the app signs in anew. Signavio's own limit is hours. */
const KEEP_MS = 10 * 60_000;

let kept: { session: SignavioSession; until: number } | undefined;

const sameConfig = (a: SignavioConfig, b: SignavioConfig) =>
	a.url === b.url && a.tenant === b.tenant && a.user === b.user && a.password === b.password;

/**
 * Runs `work` in a signed-in session. The session of the last call is used again for some
 * minutes, so that browsing folders does not sign in on every click; when Signavio has ended it
 * in the meantime, the app signs in once more and runs `work` again.
 */
export async function withSignavio<T>(
	config: SignavioConfig,
	work: (session: SignavioSession) => Promise<T>,
	fetchFn: Fetch = fetch,
	now: () => number = Date.now
): Promise<T> {
	const fresh = async () => {
		const session = new SignavioSession(config, fetchFn);
		await session.signIn();
		kept = { session, until: now() + KEEP_MS };
		return session;
	};
	const reuse =
		kept &&
		now() < kept.until &&
		kept.session.fetchFn === fetchFn &&
		sameConfig(kept.session.config, config)
			? kept.session
			: undefined;
	if (!reuse) return work(await fresh());
	try {
		return await work(reuse);
	} catch (e) {
		if (!(e instanceof SignavioError) || e.status !== 401) throw e;
		return work(await fresh());
	}
}
