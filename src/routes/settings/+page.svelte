<script lang="ts">
	import { errorMessage } from '#lib/client/run-actions.js';
	import { t, view } from '#lib/client/view.svelte.js';
	import Sentence from '#lib/components/Sentence.svelte';
	import AiAssistants from '#lib/components/AiAssistants.svelte';
	import AiProvider from '#lib/components/AiProvider.svelte';
	import People from '#lib/components/People.svelte';
	import { getMe } from '#lib/remote/people.remote.js';
	import { getEnvStatus } from '#lib/remote/specs.remote.js';
	import { removeSetting, saveSetting } from '#lib/remote/settings.remote.js';
	import type { SettingName, SettingSource, SignInSystemInfo } from '#lib/shared/types.js';

	type Field = { name: SettingName; label: string; hint?: string; secret?: boolean };
	/** `technical` groups only show with "Technical details" switched on. */
	type Group = { title: string; subtitle: string; technical?: boolean; fields: Field[] };

	/**
	 * One group per system of sap-tests/systems.json, and per target of a system with targets (DEV,
	 * QA: systems.json, "targets"), then the settings of no system.
	 */
	function systemGroups(system: SignInSystemInfo): Group[] {
		if (!system.targets) return [systemGroup(system, system.title)];
		return system.targets.map((target) =>
			systemGroup(
				{ ...system, env: target.env, users: target.users },
				t().settings.system.onTarget(system.title, target.title, target.protected === true)
			)
		);
	}

	function systemGroup(system: SignInSystemInfo, title: string): Group {
		const words = t().settings;
		return {
			title,
			subtitle: system.description ?? '',
			fields: [
				{ name: system.env.url, label: words.field.url, hint: words.system.urlHint },
				{ name: system.env.user, label: words.field.user, hint: words.system.userHint },
				{ name: system.env.password, label: words.field.password, secret: true },
				// The test users tests pick by role (systems.json, "users"). Optional: a test that needs
				// one that is not set up is skipped.
				...system.users.flatMap((user): Field[] => [
					{
						name: user.env.user,
						label: words.system.testUser(user.id),
						hint: words.system.testUserHint(user.roles, user.language)
					},
					{ name: user.env.password, label: words.system.testUserPassword(user.id), secret: true }
				])
			]
		};
	}

	function otherGroups(): Group[] {
		const words = t().settings;
		const { field } = words;
		return [
			{
				title: words.api.title,
				subtitle: words.api.subtitle,
				fields: [
					{ name: 'SAP_API_URL', label: field.url, hint: words.api.urlHint },
					{ name: 'SAP_API_USERNAME', label: field.user },
					{ name: 'SAP_API_PASSWORD', label: field.password, secret: true },
					{ name: 'SAP_CLIENT', label: field.client, hint: field.clientHint }
				]
			},
			...(
				[
					['S4', 'S/4HANA'],
					['EWM', 'EWM']
				] as const
			).map(([id, system]): Group => ({
				title: words.idoc.title(system),
				subtitle: words.idoc.subtitle(system),
				fields: [
					{ name: `IDOC_${id}_URL`, label: field.url, hint: words.idoc.urlHint },
					{ name: `IDOC_${id}_CLIENT`, label: field.client, hint: field.clientHint },
					{ name: `IDOC_${id}_USER`, label: field.user, hint: words.idoc.userHint },
					{ name: `IDOC_${id}_PASSWORD`, label: field.password, secret: true }
				]
			})),
			{
				title: words.octane.title,
				subtitle: words.octane.subtitle,
				fields: [
					{ name: 'OCTANE_URL', label: field.url, hint: words.octane.urlHint },
					{
						name: 'OCTANE_SHARED_SPACE',
						label: words.octane.sharedSpace,
						hint: words.octane.sharedSpaceHint
					},
					{
						name: 'OCTANE_WORKSPACE',
						label: words.octane.workspace,
						hint: words.octane.workspaceHint
					},
					{
						name: 'OCTANE_CLIENT_ID',
						label: words.octane.clientId,
						hint: words.octane.clientIdHint
					},
					{ name: 'OCTANE_CLIENT_SECRET', label: words.octane.clientSecret, secret: true }
				]
			},
			{
				title: words.uft.title,
				subtitle: words.uft.subtitle,
				fields: [
					{ name: 'UFT_GIT_URL', label: words.uft.repository, hint: words.uft.repositoryHint },
					{ name: 'UFT_GIT_BRANCH', label: words.uft.branch, hint: words.uft.branchHint },
					{ name: 'UFT_GIT_USER', label: field.user, hint: words.uft.userHint },
					{
						name: 'UFT_GIT_TOKEN',
						label: words.uft.token,
						secret: true,
						hint: words.uft.tokenHint
					}
				]
			},
			{
				title: words.testsRepository.title,
				subtitle: words.testsRepository.subtitle,
				fields: [
					{
						name: 'TESTS_GIT_URL',
						label: words.testsRepository.repository,
						hint: words.testsRepository.repositoryHint
					},
					{
						name: 'TESTS_GIT_BASE',
						label: words.testsRepository.base,
						hint: words.testsRepository.baseHint
					},
					{ name: 'TESTS_GIT_USER', label: field.user, hint: words.testsRepository.userHint },
					{
						name: 'TESTS_GIT_TOKEN',
						label: words.testsRepository.token,
						secret: true,
						hint: words.testsRepository.tokenHint
					}
				]
			},
			{
				title: words.signavio.title,
				subtitle: words.signavio.subtitle,
				fields: [
					{ name: 'SIGNAVIO_URL', label: field.url, hint: words.signavio.urlHint },
					{
						name: 'SIGNAVIO_TENANT',
						label: words.signavio.tenant,
						hint: words.signavio.tenantHint
					},
					{ name: 'SIGNAVIO_USER', label: words.signavio.user, hint: words.signavio.userHint },
					{ name: 'SIGNAVIO_PASSWORD', label: field.password, secret: true }
				]
			},
			{
				title: words.browser.title,
				subtitle: words.browser.subtitle,
				technical: true,
				fields: [
					{
						name: 'CHROMIUM_PATH',
						label: words.browser.chromium,
						hint: words.browser.chromiumHint
					},
					{
						name: 'SAP_SELF_SIGNED_HOST',
						label: words.browser.selfSigned,
						hint: words.browser.selfSignedHint
					}
				]
			}
		];
	}

	/** Without technical details, where a value comes from matters only if it can be removed here. */
	const sourceLabel = (source: SettingSource) =>
		view.technical
			? t().settings.source[source]
			: source === 'keychain'
				? t().settings.saved
				: t().settings.byAdmin;

	const env = getEnvStatus();
	const me = getMe();
	// With sign-in on, only admins change settings (the server checks this too).
	const admin = $derived(!me.current?.auth || me.current.user?.role === 'admin');
	const groups = $derived([
		...(env.current?.systems ?? []).flatMap((s) => systemGroups(s)),
		...otherGroups()
	]);
	const drafts = $state<Partial<Record<SettingName, string>>>({});
	let busy = $state<SettingName | null>(null);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);

	const sourceOf = (name: SettingName) => env.current?.vars.find((v) => v.name === name)?.source;
	const withheldOf = (name: SettingName) =>
		env.current?.vars.find((v) => v.name === name)?.withheld;

	async function change(name: SettingName, action: () => Promise<{ cleared: SettingName[] }>) {
		busy = name;
		error = null;
		notice = null;
		try {
			const { cleared } = await action();
			// oxlint-disable-next-line secure-coding/detect-object-injection -- the value is a string, which cannot replace a prototype
			drafts[name] = '';
			if (cleared.length > 0) {
				notice = view.technical
					? t().settings.hostChangedTechnical(cleared.join(t().settings.and))
					: t().settings.hostChangedPlain;
			}
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = null;
		}
	}

	const save = (name: SettingName) =>
		change(name, () => saveSetting({ name, value: drafts[name] ?? '' }));
	const remove = (name: SettingName) => change(name, () => removeSetting(name));
</script>

<div class="page-head">
	<ui5-title level="H2">{t().nav.settings}</ui5-title>
</div>

<ui5-message-strip design="Information" hide-close-button>
	{#if view.technical}
		<Sentence text={t().settings.technical} />
	{:else}
		{t().settings.plain}
	{/if}
</ui5-message-strip>

{#if env.current?.systemsError}
	<ui5-message-strip design="Negative" hide-close-button>
		{t().settings.systemsError}
		<span class="mono">{env.current.systemsError}</span>
	</ui5-message-strip>
{/if}

{#if env.current && !env.current.keychain}
	<ui5-message-strip design="Critical" hide-close-button>
		{#if view.technical}
			<Sentence text={t().settings.noStoreTechnical} />
		{:else}
			{t().settings.noStorePlain}
		{/if}
	</ui5-message-strip>
{/if}
{#if error}
	<ui5-message-strip design="Negative" onclose={() => (error = null)}>{error}</ui5-message-strip>
{/if}
{#if notice}
	<ui5-message-strip design="Critical" onclose={() => (notice = null)}>{notice}</ui5-message-strip>
{/if}

{#if me.current && !admin}
	<ui5-message-strip design="Information" hide-close-button>
		{t().settings.adminOnly}
	</ui5-message-strip>
{/if}

{#if env.current}
	{@const locked = !env.current.keychain || !admin}
	<div class="groups">
		{#each groups.filter((g) => view.technical || !g.technical) as group (group.title)}
			<ui5-card>
				<ui5-card-header slot="header" title-text={group.title} subtitle-text={group.subtitle}
				></ui5-card-header>
				<div class="card-body">
					{#each group.fields as field (field.name)}
						{@const source = sourceOf(field.name)}
						{@const withheld = withheldOf(field.name)}
						{@const draft = drafts[field.name] ?? ''}
						<div class="field" data-setting={field.name}>
							<div class="what">
								<ui5-label for={field.name}>{field.label}</ui5-label>
								{#if view.technical}<span class="muted mono">{field.name}</span>{/if}
							</div>
							<ui5-input
								id={field.name}
								type={field.secret ? 'Password' : 'Text'}
								value={draft}
								placeholder={source ? t().settings.alreadySet : (field.hint ?? '')}
								disabled={locked || undefined}
								oninput={(e: Event) => (drafts[field.name] = (e.target as HTMLInputElement).value)}
								onkeydown={(e: KeyboardEvent) => {
									if (e.key === 'Enter' && draft && busy === null) void save(field.name);
								}}
							></ui5-input>
							<ui5-tag
								design={source ? 'Positive' : withheld ? 'Critical' : 'Neutral'}
								hide-state-icon
							>
								{source
									? sourceLabel(source)
									: withheld
										? t().settings.notUsed
										: t().settings.notSet}
							</ui5-tag>
							<div class="row">
								<ui5-button
									design="Emphasized"
									disabled={locked || !draft || busy !== null || undefined}
									onclick={() => save(field.name)}
								>
									{t().common.save}
								</ui5-button>
								<ui5-button
									design="Transparent"
									disabled={source !== 'keychain' || busy !== null || undefined}
									onclick={() => remove(field.name)}
								>
									{t().settings.remove}
								</ui5-button>
							</div>
							{#if withheld && !source}
								<p class="withheld">
									{#if withheld === 'keychain'}
										{t().settings.withheldKeychain}
									{:else if view.technical}
										{t().settings.withheldTechnical(field.name, withheld)}
									{:else}
										{t().settings.withheldPlain}
									{/if}
								</p>
							{/if}
						</div>
					{/each}
				</div>
			</ui5-card>
		{/each}
		<AiProvider {admin} />
		<AiAssistants {admin} />
		{#if me.current?.auth && admin}
			<People />
		{/if}
	</div>
{:else}
	<ui5-busy-indicator active size="L" class="page-busy"></ui5-busy-indicator>
{/if}

<style>
	.groups {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		max-width: 60rem;
	}
	.field {
		display: grid;
		grid-template-columns: 11rem minmax(12rem, 1fr) 9rem auto;
		gap: 0.75rem;
		align-items: center;
	}
	.field .withheld {
		grid-column: 1 / -1;
		margin: 0;
		color: var(--sapCriticalTextColor);
	}
	.field ui5-input {
		width: 100%;
	}
	/* A tag that fills its grid cell looks like a button. */
	.field ui5-tag {
		justify-self: start;
	}
	.what {
		display: flex;
		flex-direction: column;
	}
	.what .mono {
		font-size: 0.75rem;
	}
	@media (max-width: 800px) {
		.field {
			grid-template-columns: 1fr;
			gap: 0.25rem;
			padding-bottom: 0.75rem;
		}
	}
</style>
