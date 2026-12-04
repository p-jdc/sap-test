<script lang="ts">
	import { settingsHref } from '#lib/client/links.js';
	import { getMe } from '#lib/remote/people.remote.js';

	/**
	 * The way to Settings for a person who can change something there. With sign-in on, only admins
	 * can; everyone else is told who to ask, instead of being sent to a page of locked fields.
	 */
	let {
		label = 'Open Settings',
		ask = 'Ask an admin to set this up.'
	}: { label?: string; ask?: string } = $props();

	const me = getMe();
	const admin = $derived(!me.current?.auth || me.current.user?.role === 'admin');
</script>

{#if me.current}
	{#if admin}
		<a href={settingsHref()}>{label}</a>
	{:else if ask}
		<span class="muted">{ask}</span>
	{/if}
{/if}
