/**
 * A stand-in for the API of SAP Signavio Process Manager, as `fetch`: it signs in one technical
 * user, answers the folders, the search, a model's data and its BPMN 2.0 XML, and notes every
 * request. The shapes follow the API's published description; see src/lib/server/signavio.ts.
 */

export interface FakeFolder {
	id: string;
	name: string;
	/** The folder it is in; without one it is directly in the shared documents. */
	parent?: string;
}

export interface FakeModel {
	id: string;
	name: string;
	/** The folder it is in; without one it is directly in the shared documents. */
	folder?: string;
	/** Not a BPMN diagram: a value chain, which has no BPMN export. */
	valueChain?: boolean;
	xml?: string;
	rev?: number;
	deleted?: boolean;
}

export interface FakeSignavio {
	fetch: (input: string, init?: RequestInit) => Promise<Response>;
	requests: {
		method: string;
		url: URL;
		cookie: string | null;
		token: string | null;
		body?: string;
	}[];
	/** Sign-in goes to the company's sign-in page, as with single sign-on enforced. */
	sso: boolean;
	/** Ends the session in use: the next request with it is refused, a new sign-in works. */
	expire: () => void;
}

export const FAKE_USER = {
	tenant: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
	user: 'api-tests@example.com',
	password: 's3cret'
};

/** The folder the shared documents are, and the user's own. */
export const SHARED = 'f0000000000000000000000000000001';
const PRIVATE = 'f0000000000000000000000000000002';
const TRASH = 'f0000000000000000000000000000003';

const BPMN = 'http://b3mn.org/stencilset/bpmn2.0#';
const VALUE_CHAIN = 'http://www.signavio.com/stencilsets/processmap#';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});

const answer = (response: Response) => Promise.resolve(response);

export function fakeSignavio(folders: FakeFolder[], models: FakeModel[]): FakeSignavio {
	let sessions = 0;
	let valid = '';

	const folderName = (id: string) =>
		id === SHARED ? 'Shared Documents' : (folders.find((f) => f.id === id)?.name ?? '');

	const modelEntry = (m: FakeModel) => ({
		rel: 'mod',
		href: `/model/${m.id}`,
		rep: {
			rev: m.rev ?? 1,
			parent: `/directory/${m.folder ?? SHARED}`,
			type: m.valueChain ? 'Value Chain' : 'Business Process Diagram (BPMN 2.0)',
			deleted: m.deleted ?? false,
			namespace: m.valueChain ? VALUE_CHAIN : BPMN,
			author: '/user/d2e2757a6e6f4856a7843e6ceb69a20e',
			revision: `/revision/${m.id.replace(/^./, 'r')}`,
			created: '2026-03-07 10:34:30 +0100',
			updated: '2026-11-20 16:02:59 +0100',
			description: '',
			name: m.name,
			parentName: folderName(m.folder ?? SHARED)
		}
	});

	const fake: FakeSignavio = {
		requests: [],
		sso: false,
		expire: () => {
			valid = '';
		},
		fetch: (input, init = {}) => {
			const url = new URL(input);
			const headers = new Headers(init.headers);
			const method = init.method ?? 'GET';
			const body = typeof init.body === 'string' ? init.body : undefined;
			fake.requests.push({
				method,
				url,
				cookie: headers.get('Cookie'),
				token: headers.get('x-signavio-id'),
				...(body ? { body } : {})
			});

			if (url.pathname === '/p/login' && method === 'POST') {
				if (fake.sso)
					return answer(
						new Response(null, {
							status: 302,
							headers: { Location: 'https://login.example.com/saml2/idp/sso' }
						})
					);
				const form = new URLSearchParams(body ?? '');
				if (
					form.get('name') !== FAKE_USER.user ||
					form.get('password') !== FAKE_USER.password ||
					form.get('tenant') !== FAKE_USER.tenant
				)
					return answer(json({ message: 'wrong credentials' }, 401));
				sessions += 1;
				valid = `session${sessions}`;
				return answer(
					new Response(`token${sessions}`, {
						headers: [
							['Content-Type', 'text/plain'],
							['Set-Cookie', `JSESSIONID=${valid}; Path=/p; Secure; HttpOnly`],
							['Set-Cookie', 'LBROUTEID=node2; Path=/']
						]
					})
				);
			}

			const signedIn =
				valid !== '' &&
				headers.get('Cookie') === `JSESSIONID=${valid}; LBROUTEID=node2` &&
				headers.get('x-signavio-id') === valid.replace('session', 'token');
			if (!signedIn) return answer(json({ message: 'not signed in' }, 401));

			if (url.pathname === '/p/directory')
				return answer(
					json([
						{
							rel: 'dir',
							href: `/directory/${SHARED}`,
							rep: { type: 'public', visible: true, name: 'Shared Documents', deleted: false }
						},
						{ rel: 'dir', href: `/directory/${PRIVATE}`, rep: { type: 'private' } },
						{ rel: 'dir', href: `/directory/${TRASH}`, rep: { type: 'trash' } },
						{
							rel: 'glos',
							href: '/glossarymanager/5999186c164f42dfbd62683459cefb2d',
							rep: { visible: true }
						}
					])
				);

			const directory = /^\/p\/directory\/([A-Za-z0-9]+)$/.exec(url.pathname)?.[1];
			if (directory) {
				const isRoot = directory === SHARED || directory === PRIVATE;
				const found = folders.find((f) => f.id === directory);
				if (!isRoot && !found) return answer(json({ message: 'no such folder' }, 404));
				const inHere = (parent: string | undefined) => (parent ?? SHARED) === directory;
				return answer(
					json([
						{
							rel: 'info',
							href: `/directory/${directory}/info`,
							rep: isRoot
								? { type: directory === SHARED ? 'public' : 'private', name: folderName(directory) }
								: { name: found?.name, deleted: false }
						},
						{ rel: 'parents', href: `/directory/${directory}/parents`, rep: [] },
						...folders
							.filter((f) => inHere(f.parent))
							.map((f) => ({
								rel: 'dir',
								href: `/directory/${f.id}`,
								rep: { name: f.name, deleted: false }
							})),
						...models.filter((m) => inHere(m.folder)).map((m) => modelEntry(m))
					])
				);
			}

			if (url.pathname === '/p/search') {
				const term = (url.searchParams.get('q') ?? '').toLowerCase();
				const offset = Number(url.searchParams.get('offset') ?? 0);
				const limit = Number(url.searchParams.get('limit') ?? 250);
				const match = models.filter((m) => !m.deleted && m.name.toLowerCase().includes(term));
				return answer(
					json([
						{ rel: 'search', href: '/search', rep: { totalNrOfResults: match.length, q: term } },
						...match.slice(offset, offset + limit).map((m) => modelEntry(m))
					])
				);
			}

			const part = /^\/p\/model\/([A-Za-z0-9]+)\/(info|bpmn2_0_xml)$/.exec(url.pathname);
			if (part) {
				const found = models.find((m) => m.id === part[1]);
				if (!found) return answer(json({ message: 'no such model' }, 404));
				if (part[2] === 'info') return answer(json(modelEntry(found).rep));
				if (found.valueChain || !found.xml) return answer(json({ message: 'Invalid SBO' }, 400));
				return answer(new Response(found.xml, { headers: { 'Content-Type': 'application/xml' } }));
			}
			return answer(json({ message: 'not found' }, 404));
		}
	};
	return fake;
}
