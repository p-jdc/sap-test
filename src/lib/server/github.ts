// The part of proposing a change that depends on the git host (#344): opening a pull request on
// GitHub and reading its state, through GitHub's REST API. github.com and GitHub Enterprise Server
// (its API under /api/v3). Pushing is plain git (tests-git.ts).
import { z } from 'zod';
import { requestLang } from './request-lang.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/** The repository the app proposes changes on, and the token it does so with. */
export type GitHubConfig = {
	/** The repository's HTTPS address, e.g. https://github.com/org/sap-tests(.git). */
	url: string;
	/** The branch pull requests go to; empty: the repository's default branch. */
	base?: string;
	token: string;
};

export class GitHubError extends Error {}

type Repository = { api: string; owner: string; name: string };

/** The API address, owner and name of a repository's address, or undefined for one that names no repository. */
export function repositoryOf(url: string): Repository | undefined {
	const parsed = URL.parse(url);
	if (!parsed) return undefined;
	const parts = parsed.pathname
		.replace(/\.git\/?$/, '')
		.split('/')
		.filter(Boolean);
	const [owner, name] = parts;
	if (parts.length !== 2 || !owner || !name) return undefined;
	const api = parsed.host === 'github.com' ? 'https://api.github.com' : `${parsed.origin}/api/v3`;
	return { api, owner, name };
}

/** Why the value cannot be TESTS_GIT_URL, in the reader's language, or undefined when it can. */
export function repositoryUrlProblem(value: string, allowLocal = false): string | undefined {
	const say = texts(requestLang()).server.setup;
	const url = URL.parse(value);
	if (!url) return say.testsGitUrl;
	if (allowLocal && url.protocol === 'file:') return undefined;
	if (url.protocol !== 'https:') return say.testsGitHttps;
	if (url.username || url.password) return say.testsGitCredentials;
	if (!repositoryOf(value)) return say.testsGitUrl;
	return undefined;
}

export type PullRequest = {
	number: number;
	url: string;
	state: 'open' | 'merged' | 'closed';
};

const PullSchema = z.object({
	number: z.number().int().positive(),
	html_url: z.url(),
	state: z.enum(['open', 'closed']),
	merged_at: z.string().nullish()
});

const pullRequest = (p: z.infer<typeof PullSchema>): PullRequest => ({
	number: p.number,
	url: p.html_url,
	state: p.state === 'open' ? 'open' : p.merged_at ? 'merged' : 'closed'
});

/** What the client needs of fetch: tests hand in a stand-in. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** One call of the API: its answer as JSON, or a GitHubError that says what went wrong, in English. */
async function call(
	cfg: GitHubConfig,
	path: string,
	init: { method?: string; body?: unknown; answers?: readonly number[] } = {},
	fetchFn: Fetch = fetch
): Promise<{ status: number; body: unknown }> {
	const repo = repositoryOf(cfg.url);
	if (!repo) throw new GitHubError(`${cfg.url} names no GitHub repository (owner/name).`);
	let response: Response;
	try {
		response = await fetchFn(`${repo.api}/repos/${repo.owner}/${repo.name}${path}`, {
			method: init.method ?? 'GET',
			headers: {
				accept: 'application/vnd.github+json',
				authorization: `Bearer ${cfg.token}`,
				'x-github-api-version': '2022-11-28',
				'user-agent': 'sap-test-lab',
				...(init.body === undefined ? {} : { 'content-type': 'application/json' })
			},
			...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
			// The token goes to the repository's host only, never on to where a redirect points.
			redirect: 'error',
			signal: AbortSignal.timeout(30_000)
		});
	} catch (error) {
		throw new GitHubError(
			`GitHub could not be reached: ${error instanceof Error ? error.message : String(error)}`
		);
	}
	const text = await response.text();
	const body: unknown = text ? safeJson(text) : null;
	if (response.ok || init.answers?.includes(response.status))
		return { status: response.status, body };
	throw new GitHubError(refusal(response.status, body));
}

function safeJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

const MessageSchema = z.object({
	message: z.string(),
	errors: z.array(z.looseObject({ message: z.string().optional() })).optional()
});

function refusal(status: number, body: unknown): string {
	const parsed = MessageSchema.safeParse(body);
	const said = parsed.success
		? [parsed.data.message, ...(parsed.data.errors ?? []).flatMap((e) => e.message ?? [])].join(
				': '
			)
		: '';
	if (status === 401) return `GitHub refused the token (401)${said ? `: ${said}` : ''}.`;
	if (status === 403 || status === 404)
		return `GitHub answered ${status}${said ? ` (${said})` : ''}: the repository does not exist, or the token may not open pull requests on it (it needs Contents and Pull requests, read and write).`;
	return `GitHub answered ${status}${said ? `: ${said}` : ''}.`;
}

/** The branch pull requests go to: the setting, else the repository's default branch. */
async function baseOf(cfg: GitHubConfig, fetchFn: Fetch): Promise<string> {
	if (cfg.base?.trim()) return cfg.base.trim();
	const { body } = await call(cfg, '', {}, fetchFn);
	const parsed = z.object({ default_branch: z.string().min(1) }).safeParse(body);
	if (!parsed.success) throw new GitHubError('GitHub did not say which branch is the default.');
	return parsed.data.default_branch;
}

/**
 * Opens a pull request of the branch, which must be pushed already. When one is open for it already
 * (proposed before, from this app or by hand), that one is the answer.
 */
export async function openPullRequest(
	cfg: GitHubConfig,
	change: { branch: string; title: string; body: string },
	fetchFn: Fetch = fetch
): Promise<PullRequest & { base: string }> {
	const base = await baseOf(cfg, fetchFn);
	const made = await call(
		cfg,
		'/pulls',
		{
			method: 'POST',
			body: { head: change.branch, base, title: change.title, body: change.body },
			// 422 also when a pull request for the branch exists: looked up below.
			answers: [422]
		},
		fetchFn
	);
	if (made.status !== 422) return { ...pullRequest(PullSchema.parse(made.body)), base };
	const existing = await findPullRequest(cfg, change.branch, fetchFn);
	if (existing?.state === 'open') return { ...existing, base };
	throw new GitHubError(refusal(422, made.body));
}

/** The newest pull request of the branch, in any state, or undefined when there is none. */
async function findPullRequest(
	cfg: GitHubConfig,
	branch: string,
	fetchFn: Fetch
): Promise<PullRequest | undefined> {
	const repo = repositoryOf(cfg.url);
	if (!repo) return undefined;
	const head = encodeURIComponent(`${repo.owner}:${branch}`);
	const { body } = await call(cfg, `/pulls?head=${head}&state=all&per_page=1`, {}, fetchFn);
	const [first] = z.array(PullSchema).parse(body);
	return first ? pullRequest(first) : undefined;
}

/** The state of a pull request now. */
export async function pullRequestState(
	cfg: GitHubConfig,
	number: number,
	fetchFn: Fetch = fetch
): Promise<PullRequest> {
	const { body } = await call(cfg, `/pulls/${number}`, {}, fetchFn);
	return pullRequest(PullSchema.parse(body));
}
