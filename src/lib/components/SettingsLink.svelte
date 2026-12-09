<script lang="ts">
	import { settingsHref } from '#lib/client/links.js';
	import { t } from '#lib/client/view.svelte.js';
	import { getMe } from '#lib/remote/people.remote.js';

	/**
	 * The way to Settings for a person who can change something there. With sign-in on, only admins
	 * can; everyone else is told who to ask, instead of being sent to a page of locked fields.
	 */
	let { label, ask }: { label?: string; ask?: string } = $props();

	const me = getMe();
	const admin = $derived(!me.current?.auth || me.current.user?.role === 'admin');
</script>

{#if me.current}
	{#if admin}
		<a href={settingsHref()}>{label ?? t().settingsLink.open}</a>
	{:else if ask !== ''}
		<span class="muted">{ask ?? t().settingsLink.ask}</span>
	{/if}
{/if}
