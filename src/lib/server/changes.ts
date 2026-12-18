// The Changes page's server side (#344): the branches the app made for saved tests, with the state
// of their pull requests, and Propose: push the branch and open a pull request on GitHub.
import { proposalsOf, saveProposal, updateProposalState, type Proposal } from './changes-store.js';
import {
	openPullRequest,
	pullRequestState,
	repositoryOf,
	repositoryUrlProblem,
	type Fetch,
	type GitHubConfig,
	type PullRequest
} from './github.js';
import { requestLang } from './request-lang.js';
import {
	listChanges,
	pushBranch,
	readChange,
	testsGitMode,
	type SavedChange
} from './tests-git.js';
import { TESTS_ROOT } from './paths.js';
import type { ChangesList, ChangesSetup, ChangeState, TestChange } from '#lib/shared/changes.js';
import { texts } from '#lib/shared/i18n/catalogue.js';

/** The repository settings, as the settings give them (readTestEnv). */
export type RepositorySettings = Partial<
	Record<'TESTS_GIT_URL' | 'TESTS_GIT_BASE' | 'TESTS_GIT_USER' | 'TESTS_GIT_TOKEN', string>
>;

type Configured = { github: GitHubConfig; user?: string } | { missing: string[]; problem?: string };

function configured(settings: RepositorySettings): Configured {
	const url = settings.TESTS_GIT_URL?.trim() ?? '';
	const token = settings.TESTS_GIT_TOKEN ?? '';
	const missing = [...(url ? [] : ['TESTS_GIT_URL']), ...(token ? [] : ['TESTS_GIT_TOKEN'])];
	if (missing.length > 0) return { missing };
	const problem = repositoryUrlProblem(url);
	if (problem) return { missing: [], problem };
	const base = settings.TESTS_GIT_BASE?.trim();
	const user = settings.TESTS_GIT_USER?.trim();
	return { github: { url, token, ...(base ? { base } : {}) }, ...(user ? { user } : {}) };
}

/** What the page says about git and the repository; never the token. */
export function changesSetup(
	settings: RepositorySettings,
	env: NodeJS.ProcessEnv = process.env
): ChangesSetup {
	const mode = testsGitMode(env);
	const cfg = configured(settings);
	if ('missing' in cfg)
		return { mode, missing: cfg.missing, ...(cfg.problem ? { problem: cfg.problem } : {}) };
	const url = new URL(cfg.github.url);
	return {
		mode,
		missing: [],
		repository: `${url.host}${url.pathname.replace(/\.git$/, '')}${cfg.github.base ? ` (${cfg.github.base})` : ''}`
	};
}

/** Pull requests whose state was read this recently are not asked about again. */
const FRESH_MS = 60_000;

type Deps = { root?: string; fetchFn?: Fetch; now?: () => Date };

/** At most this many changes are listed, the newest. */
export const LISTED = 200;

/** At most this many pull requests are asked about when the list is read. */
const ASKED = 20;

/**
 * Whether the pull request is in the repository the settings name now: one opened on another (the
 * settings changed since) keeps the state it was last read in.
 */
function inRepository(proposal: Proposal, cfg: GitHubConfig): boolean {
	const repo = repositoryOf(cfg.url);
	if (!repo) return false;
	const prefix = `${new URL(cfg.url).origin}/${repo.owner}/${repo.name}/pull/`;
	return proposal.url.toLowerCase().startsWith(prefix.toLowerCase());
}

/**
 * The saved changes, newest first, each with the state of its pull request. The state of an open or
 * closed one is read from GitHub anew (at most once a minute; a closed one may be reopened); a merged
 * one is final. When GitHub cannot be asked, the states stand as last read and `problem` says why.
 */
export async function changesList(
	settings: RepositorySettings,
	o: Deps = {}
): Promise<ChangesList> {
	const read = await listChanges(o.root ?? TESTS_ROOT, LISTED + 1);
	const saved = read.slice(0, LISTED);
	const proposals = proposalsOf(saved.map((c) => c.branch));
	const cfg = configured(settings);
	const now = (o.now ?? (() => new Date()))();
	let problem: string | undefined;
	if ('github' in cfg) {
		const { github } = cfg;
		const stale = [...proposals.values()]
			.filter(
				(p) =>
					p.state !== 'merged' &&
					now.getTime() - p.checkedAt.getTime() >= FRESH_MS &&
					inRepository(p, github)
			)
			.slice(0, ASKED);
		for (const proposal of stale) {
			try {
				// oxlint-disable-next-line no-await-in-loop -- a few at a time, and one failure says it for all
				const pr = await pullRequestState(github, proposal.number, o.fetchFn);
				updateProposalState(proposal.branch, pr.state, now);
				proposals.set(proposal.branch, { ...proposal, state: pr.state, checkedAt: now });
			} catch (error) {
				problem = error instanceof Error ? error.message : String(error);
				break;
			}
		}
	}
	return {
		changes: saved.map((change) => shown(change, proposals.get(change.branch))),
		...(read.length > LISTED ? { newest: LISTED } : {}),
		...(problem ? { problem } : {})
	};
}

const STATE: Record<Proposal['state'], ChangeState> = {
	open: 'proposed',
	merged: 'published',
	closed: 'closed'
};

function shown(change: SavedChange, proposal: Proposal | undefined): TestChange {
	return {
		branch: change.branch,
		commit: change.commit,
		subject: change.subject,
		author: change.author,
		savedAt: new Date(change.savedAt * 1000).toISOString(),
		files: change.files,
		state: proposal ? STATE[proposal.state] : 'saved',
		...(proposal ? { pullRequest: { number: proposal.number, url: proposal.url } } : {})
	};
}

export class ProposeError extends Error {}

/**
 * Proposes a saved change: pushes its branch to the repository with the token and opens a pull
 * request, or finds the one open for it already. Refused with a ProposeError when the app keeps no
 * tests in git, the branch is none of its changes, or the repository is not set up; git's and
 * GitHub's failures are passed on as they said them.
 */
export async function proposeChange(
	branch: string,
	settings: RepositorySettings,
	by: string | undefined,
	o: Deps & { env?: NodeJS.ProcessEnv; allowLocal?: boolean } = {}
): Promise<PullRequest> {
	const say = texts(requestLang()).server.changes;
	if (testsGitMode(o.env) === 'off') throw new ProposeError(say.off);
	const root = o.root ?? TESTS_ROOT;
	const change = await readChange(branch, root);
	if (!change) throw new ProposeError(say.notAChange(branch));
	const cfg = configured(settings);
	if ('missing' in cfg) throw new ProposeError(cfg.problem ?? say.notSetUp(cfg.missing.join(', ')));
	await pushBranch(
		branch,
		{ url: cfg.github.url, token: cfg.github.token, ...(cfg.user ? { user: cfg.user } : {}) },
		{ root, ...(o.allowLocal ? { allowLocal: true } : {}) }
	);
	const pr = await openPullRequest(
		cfg.github,
		{ branch, title: change.subject || branch, body: description(change, by) },
		o.fetchFn
	);
	const now = (o.now ?? (() => new Date()))();
	saveProposal({
		branch,
		commit: change.commit,
		number: pr.number,
		url: pr.url,
		base: pr.base,
		state: pr.state,
		proposedAt: now,
		proposedBy: by ?? null,
		checkedAt: now
	});
	return pr;
}

function description(change: SavedChange, by: string | undefined): string {
	return [
		`Saved in SAP Test Lab by ${change.author}${by && by !== change.author ? `, proposed by ${by}` : ''}.`,
		'',
		...change.files.map((file) => `- \`${file}\``)
	].join('\n');
}
