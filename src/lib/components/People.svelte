<script lang="ts">
	import { errorMessage } from '#lib/client/run-actions.js';
	import { lang, t } from '#lib/client/view.svelte.js';
	import { when as format } from '#lib/shared/format.js';
	import { signInLink } from '#lib/shared/redirect.js';
	import {
		blockPerson,
		createInvite,
		getActivity,
		getInvites,
		getMe,
		getPeople,
		removePerson,
		revokeInvite,
		setPersonRole
	} from '#lib/remote/people.remote.js';

	// Shown with sign-in on, to admins: who has access, invite links and what happened.
	const people = getPeople();
	const invites = getInvites();
	const activity = getActivity();
	const me = getMe();

	let name = $state('');
	let role = $state<'admin' | 'member'>('member');
	let link = $state<{ id: string; url: string; name: string; expiresAt: string } | null>(null);
	let error = $state<string | null>(null);
	let busy = $state(false);

	const when = (iso: string | null) => (iso ? format(iso, lang()) : t().people.never);

	async function invite() {
		busy = true;
		error = null;
		try {
			const who = name.trim();
			const { id, token, expiresAt } = await createInvite({ name: who, role });
			link = { id, url: signInLink(location.origin, 'invite', token), name: who, expiresAt };
			name = '';
		} catch (e) {
			error = errorMessage(e);
		} finally {
			busy = false;
		}
	}

	async function act(action: () => Promise<unknown>) {
		error = null;
		try {
			await action();
		} catch (e) {
			error = errorMessage(e);
		}
	}

	const remove = (id: string, who: string) =>
		confirm(t().people.removeConfirm(who)) && act(() => removePerson({ id }));

	// Revoking the invite whose link is still shown takes the link away too.
	const revoke = (id: string) =>
		act(async () => {
			await revokeInvite({ id });
			if (link?.id === id) link = null;
		});
</script>

<ui5-card>
	<ui5-card-header slot="header" title-text={t().people.title} subtitle-text={t().people.subtitle}
	></ui5-card-header>
	<div class="card-body">
		{#if error}
			<ui5-message-strip design="Negative" onclose={() => (error = null)}>
				{error}
			</ui5-message-strip>
		{/if}
		<table class="list">
			<thead>
				<tr>
					<th>{t().people.name}</th>
					<th>{t().people.role}</th>
					<th>{t().people.passkeys}</th>
					<th>{t().people.lastSignIn}</th>
					<th></th>
				</tr>
			</thead>
			<tbody>
				{#each people.current ?? [] as person (person.id)}
					<tr data-person={person.name}>
						<td>{person.blocked ? t().people.blocked(person.name) : person.name}</td>
						<td>{t().people.roles[person.role]}</td>
						<td>{person.passkeys}</td>
						<td>{when(person.lastSignIn)}</td>
						<td class="actions">
							{#if person.id !== me.current?.user?.id}
								<ui5-button
									design="Transparent"
									onclick={() =>
										act(() =>
											setPersonRole({
												id: person.id,
												role: person.role === 'admin' ? 'member' : 'admin'
											})
										)}
								>
									{person.role === 'admin' ? t().people.makeMember : t().people.makeAdmin}
								</ui5-button>
								<ui5-button
									design="Transparent"
									onclick={() =>
										act(() => blockPerson({ id: person.id, blocked: !person.blocked }))}
								>
									{person.blocked ? t().people.unblock : t().people.block}
								</ui5-button>
								<ui5-button design="Transparent" onclick={() => remove(person.id, person.name)}>
									{t().people.remove}
								</ui5-button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<div class="invite">
			<ui5-label for="invite-name" show-colon>{t().people.invite}</ui5-label>
			<ui5-input
				id="invite-name"
				placeholder={t().people.theirName}
				value={name}
				oninput={(e: Event) => (name = (e.target as HTMLInputElement).value)}
			></ui5-input>
			<ui5-select
				accessible-name={t().people.role}
				onchange={(e: CustomEvent<{ selectedOption: HTMLElement }>) =>
					(role = e.detail.selectedOption.dataset.value === 'admin' ? 'admin' : 'member')}
			>
				<ui5-option data-value="member" selected={role === 'member' || undefined}>
					{t().people.member}
				</ui5-option>
				<ui5-option data-value="admin" selected={role === 'admin' || undefined}>
					{t().people.admin}
				</ui5-option>
			</ui5-select>
			<ui5-button design="Emphasized" disabled={busy || !name.trim() || undefined} onclick={invite}>
				{t().people.createInvite}
			</ui5-button>
		</div>
		{#if link}
			<ui5-message-strip design="Information" onclose={() => (link = null)}>
				{t().people.sendLink(link.name, when(link.expiresAt))}
				<span class="mono link" data-invite-link>{link.url}</span>
			</ui5-message-strip>
		{/if}
		{#if invites.current?.length}
			<table class="list" data-invites>
				<thead>
					<tr>
						<th>{t().people.openInvite}</th>
						<th>{t().people.role}</th>
						<th>{t().people.from}</th>
						<th>{t().people.worksUntil}</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					{#each invites.current as open (open.id)}
						<tr data-invite={open.name}>
							<td>{open.name}</td>
							<td>{t().people.roles[open.role]}</td>
							<td>{open.createdBy ?? '–'}</td>
							<td>{when(open.expiresAt)}</td>
							<td class="actions">
								<ui5-button design="Transparent" onclick={() => revoke(open.id)}>
									{t().people.revoke}
								</ui5-button>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</div>
</ui5-card>

<ui5-card>
	<ui5-card-header
		slot="header"
		title-text={t().people.activity}
		subtitle-text={t().people.activitySub}
	></ui5-card-header>
	<div class="card-body">
		<table class="list">
			<thead>
				<tr><th>{t().people.when}</th><th>{t().people.who}</th><th>{t().people.what}</th></tr>
			</thead>
			<tbody>
				{#each activity.current ?? [] as entry, i (i)}
					<tr>
						<td>{when(entry.at)}</td>
						<td>{entry.who ?? '–'}</td>
						<td>{entry.action}{entry.detail ? `: ${entry.detail}` : ''}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</ui5-card>

<style>
	.list {
		width: 100%;
		border-collapse: collapse;
	}
	.list th,
	.list td {
		text-align: left;
		padding: 0.25rem 0.5rem;
		border-bottom: 1px solid var(--sapList_BorderColor);
	}
	.actions {
		white-space: nowrap;
	}
	.invite {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.link {
		display: block;
		word-break: break-all;
		margin-top: 0.25rem;
	}
</style>
