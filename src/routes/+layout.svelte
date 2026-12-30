<script lang="ts">
	import '@ruckc/truss-ui/styles.css';
	import '@ruckc/truss-chart/charts.css';
	import '../app.css';
	import { Avatar, Button, Callout, Container, MenuButton, Navbar, Toaster } from '@ruckc/truss-ui';
	import { page } from '$app/state';
	import { onMount } from 'svelte';

	let { data, children } = $props();
	// Lets tests (and CSS) know that controls are interactive.
	onMount(() => void (document.documentElement.dataset.hydrated = 'true'));
	let signOut = $state<HTMLFormElement>();
	const title = $derived(page.data.title ? `${page.data.title} · Maint` : 'Maint');
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<Navbar brandHref="/" sticky contained="lg">
	{#snippet brand()}<strong>Maint</strong>{/snippet}
	{#snippet end()}
		{#if data.user}
			<MenuButton
				label="Account"
				align="end"
				items={[
					{
						type: 'header',
						label: data.user.name,
						description: data.user.email,
						avatar: { name: data.user.name, src: data.user.picture ?? undefined }
					},
					{ label: 'Settings', icon: 'settings', href: '/settings' },
					{ divider: true },
					{ label: 'Sign out', icon: 'sign-out', onselect: () => signOut?.requestSubmit() }
				]}
			>
				{#snippet trigger()}
					<Avatar name={data.user?.name ?? ''} src={data.user?.picture ?? undefined} size="sm" />
				{/snippet}
			</MenuButton>
			<form bind:this={signOut} method="POST" action="/auth/logout" hidden></form>
		{/if}
	{/snippet}
</Navbar>

<Container size="lg">
	<main class="main">
		{#if data.user && !data.tasksConnected && !page.url.pathname.startsWith('/settings')}
			<Callout intent="primary" title="Connect Ruck Tasks" style="margin-block-end: 1.5rem">
				Maintenance that is assigned to you becomes a task in Ruck Tasks once you connect your
				account.
				{#snippet actions()}<Button href="/auth/tasks/connect{page.url.pathname}" size="sm">
						Connect
					</Button>{/snippet}
			</Callout>
		{/if}
		{@render children()}
	</main>
</Container>
<Toaster />
