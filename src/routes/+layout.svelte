<script lang="ts">
	import '#lib/ui5.js';
	import '../app.css';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { authClient } from '#lib/client/auth.js';
	import { chosenLandscape } from '#lib/client/run-target.svelte.js';
	import {
		loadPersonView,
		setLanguage,
		setShowBrowser,
		setTarget,
		setTechnical,
		t,
		view
	} from '#lib/client/view.svelte.js';
	import RunTargetConfirm from '#lib/components/RunTargetConfirm.svelte';
	import { getTestsGitMode } from '#lib/remote/changes.remote.js';
	import { getMe } from '#lib/remote/people.remote.js';
	import { getLandscapes } from '#lib/remote/runs.remote.js';
	import { isLang, LANGUAGE_NAMES, LANGUAGES } from '#lib/shared/i18n/lang.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	/** `text` names the item's text in the catalogue (`nav`). */
	type Item = { href: string; link: ReturnType<typeof resolve>; text: string; icon: string };
	const label = (key: string) => t().nav[key] ?? key;
	// What everyone does every day stands at the top level.
	const TEST: Item[] = [
		{ href: '/', link: resolve('/'), text: 'home', icon: 'home' },
		{ href: '/tests', link: resolve('/tests'), text: 'tests', icon: 'process' },
		{ href: '/runs', link: resolve('/runs'), text: 'runs', icon: 'history' },
		{ href: '/processes', link: resolve('/processes'), text: 'processes', icon: 'org-chart' },
		{ href: '/recorder', link: resolve('/recorder'), text: 'recorder', icon: 'record' },
		{ href: '/workflows', link: resolve('/workflows'), text: 'workflows', icon: 'workflow-tasks' }
	];
	/** Saved tests waiting to be proposed: only where the app keeps them in git (TEST_APP_TESTS_GIT). */
	const CHANGES: Item = {
		href: '/changes',
		link: resolve('/changes'),
		text: 'changes',
		icon: 'outbox'
	};
	/**
	 * The rest is grouped by job, each group one line until it is opened. `technical` groups are
	 * tools for the people who build tests: they show with "Technical details", and while one of
	 * their pages is open. Every page stays reachable by its address.
	 */
	const GROUPS: { id: string; text: string; icon: string; technical: boolean; items: Item[] }[] = [
		{
			id: 'import',
			text: 'import',
			icon: 'download',
			technical: false,
			items: [
				{ href: '/octane', link: resolve('/octane'), text: 'octane', icon: 'download' },
				{ href: '/uft', link: resolve('/uft'), text: 'uft', icon: 'journey-arrive' },
				{
					href: '/best-practices',
					link: resolve('/best-practices'),
					text: 'bestPractices',
					icon: 'document'
				},
				{
					href: '/signavio',
					link: resolve('/signavio'),
					text: 'signavio',
					icon: 'workflow-tasks'
				}
			]
		},
		{
			id: 'tools',
			text: 'tools',
			icon: 'wrench',
			technical: true,
			items: [
				{ href: '/mfs', link: resolve('/mfs'), text: 'mfs', icon: 'machine' },
				{ href: '/idoc', link: resolve('/idoc'), text: 'idoc', icon: 'inbox' },
				{ href: '/odata', link: resolve('/odata'), text: 'odata', icon: 'database' }
			]
		}
	];
	const SETTINGS: Item = {
		href: '/settings',
		link: resolve('/settings'),
		text: 'settings',
		icon: 'action-settings'
	};
	const NAV = [...TEST, CHANGES, ...GROUPS.flatMap((g) => g.items), SETTINGS];

	// The navigation starts as an icon rail where it would otherwise take most of the window, and
	// follows the window across that width until the user toggles it.
	const narrow = matchMedia('(max-width: 900px)');
	let collapsed = $state(narrow.matches);
	$effect(() => {
		const onChange = () => (collapsed = narrow.matches);
		narrow.addEventListener('change', onChange);
		return () => narrow.removeEventListener('change', onChange);
	});

	const current = $derived(
		NAV.toReversed().find((n) =>
			n.href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(n.href)
		)?.href ?? (page.url.pathname.startsWith('/flow') ? '/tests' : '/')
	);

	// The sign-in page stands alone; elsewhere the signed-in person (sign-in on) is at the foot of
	// the navigation, which signs them out.
	const signInPage = $derived(page.url.pathname === '/signin');
	// With sign-in on, "Technical details" follows the person; signing in loads the app anew.
	void loadPersonView();
	// Created once, like every page's queries. On the sign-in page it answers 401, which is ignored.
	const meQuery = getMe();
	const me = $derived(signInPage ? null : meQuery.current);
	// The landscapes a run can go to: a choice in the top bar once there are two.
	const landscapesQuery = getLandscapes();
	const landscapes = $derived(signInPage ? [] : (landscapesQuery.current ?? []));
	const landscape = $derived(chosenLandscape(landscapes));
	const gitModeQuery = getTestsGitMode();
	const showChanges = $derived(
		(!signInPage && (gitModeQuery.current ?? 'off') !== 'off') || current === CHANGES.href
	);

	// A session that ended (expired, or removed by an admin) answers 401: sign in again and return.
	window.fetch = new Proxy(window.fetch, {
		apply: async (target, thisArg, args: Parameters<typeof fetch>) => {
			// oxlint-disable-next-line anti-slop/no-reflect-apply -- an apply trap passes the call on as it came
			const response = await Reflect.apply(target, thisArg, args);
			if (response.status === 401 && location.pathname !== '/signin')
				location.replace(
					`/signin?redirect=${encodeURIComponent(location.pathname + location.search)}`
				);
			return response;
		}
	});

	async function signOut() {
		await authClient.signOut();
		location.replace('/signin');
	}

	function onSelect(e: CustomEvent<{ item: HTMLElement }>) {
		if (e.detail.item.dataset.action === 'sign-out') return void signOut();
		const item = NAV.find((n) => n.href === e.detail.item.dataset.href);
		if (item && item.link !== page.url.pathname) void goto(item.link);
	}
</script>

<svelte:head>
	<title>{t().shell.pageTitle(label(NAV.find((n) => n.href === current)?.text ?? 'home'))}</title>
</svelte:head>

{#snippet entry(item: Item)}
	<ui5-side-navigation-item
		text={label(item.text)}
		icon={item.icon}
		data-href={item.href}
		selected={current === item.href || undefined}
	></ui5-side-navigation-item>
{/snippet}

{#if signInPage}
	{@render children()}
{:else}
	<div class="shell">
		<ui5-shellbar primary-title="SAP Test Lab" secondary-title={t().shell.subtitle}>
			<ui5-button
				icon="menu2"
				slot="startButton"
				onclick={() => (collapsed = !collapsed)}
				tooltip={t().shell.menu}
			></ui5-button>
			<ui5-shellbar-spacer slot="content"></ui5-shellbar-spacer>
			<!-- The window opens on the machine that runs the app: with sign-in on that is a server,
			     and the server ignores the request (showsBrowser in runner.ts). -->
			{#if me?.auth === false}
				<div slot="content" class="bar-switch" title={t().shell.showBrowserHint}>
					<ui5-label for="show-browser">{t().shell.showBrowser}</ui5-label>
					<ui5-switch
						id="show-browser"
						accessible-name={t().shell.showBrowser}
						checked={view.showBrowser || undefined}
						onchange={(e: Event) => setShowBrowser((e.target as HTMLInputElement).checked)}
					></ui5-switch>
				</div>
			{/if}
			{#if landscapes.length > 1}
				<div slot="content" class="bar-switch" title={t().shell.targetHint}>
					<ui5-label for="run-target">{t().shell.target}</ui5-label>
					<ui5-select
						id="run-target"
						class="target"
						accessible-name={t().shell.target}
						data-target
						onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
							const chosen = e.detail.selectedOption.dataset.id;
							if (chosen) setTarget(chosen);
						}}
					>
						{#each landscapes as l (l.id)}
							<ui5-option
								data-id={l.id}
								icon={l.protected ? 'locked' : undefined}
								selected={landscape?.id === l.id || undefined}
							>
								{l.protected ? `${l.title} (${t().runTarget.protectedTag})` : l.title}
							</ui5-option>
						{/each}
					</ui5-select>
				</div>
			{/if}
			<div slot="content" class="bar-switch" title={t().shell.technicalHint}>
				<ui5-label for="technical">{t().shell.technical}</ui5-label>
				<ui5-switch
					id="technical"
					accessible-name={t().shell.technical}
					checked={view.technical || undefined}
					onchange={(e: Event) => setTechnical((e.target as HTMLInputElement).checked)}
				></ui5-switch>
			</div>
			<!-- Named in both languages, so that a person who chose the other one still finds it. -->
			<div slot="content" class="bar-switch">
				<ui5-select
					class="language"
					accessible-name="Language / Sprache"
					tooltip={t().shell.language}
					data-language
					onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) => {
						const chosen = e.detail.selectedOption.dataset.lang;
						if (isLang(chosen)) setLanguage(chosen);
					}}
				>
					{#each LANGUAGES as language (language)}
						<ui5-option data-lang={language} selected={view.language === language || undefined}>
							{LANGUAGE_NAMES[language]}
						</ui5-option>
					{/each}
				</ui5-select>
			</div>
		</ui5-shellbar>
		<div class="body">
			<ui5-side-navigation {collapsed} onselection-change={onSelect}>
				{#each TEST as item (item.href)}
					{@render entry(item)}
				{/each}
				{#if showChanges}
					{@render entry(CHANGES)}
				{/if}
				{#each GROUPS as group (group.id)}
					{@const here = group.items.some((item) => item.href === current)}
					{#if !group.technical || view.technical || here}
						<ui5-side-navigation-item
							text={label(group.text)}
							icon={group.icon}
							data-group={group.id}
							unselectable
							expanded={here}
						>
							{#each group.items as item (item.href)}
								<ui5-side-navigation-sub-item
									text={label(item.text)}
									icon={item.icon}
									data-href={item.href}
									selected={current === item.href || undefined}
								></ui5-side-navigation-sub-item>
							{/each}
						</ui5-side-navigation-item>
					{/if}
				{/each}
				<!-- At the foot, apart from the daily work. -->
				<ui5-side-navigation-item
					slot="fixedItems"
					text={label(SETTINGS.text)}
					icon={SETTINGS.icon}
					data-href={SETTINGS.href}
					selected={current === SETTINGS.href || undefined}
				></ui5-side-navigation-item>
				{#if me?.user}
					<ui5-side-navigation-item
						slot="fixedItems"
						icon="log"
						data-action="sign-out"
						text={t().shell.signOut(me.user.name, me.user.role === 'admin')}
					></ui5-side-navigation-item>
				{/if}
			</ui5-side-navigation>
			<main>
				{@render children()}
			</main>
		</div>
	</div>
	<RunTargetConfirm />
{/if}

<style>
	.bar-switch {
		margin-left: 1rem;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		white-space: nowrap;
	}
	.bar-switch ui5-label {
		color: var(--sapShell_TextColor);
	}
	.language {
		width: 7.5rem;
	}
	.target {
		width: 12rem;
	}
</style>
