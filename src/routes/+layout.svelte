<script lang="ts">
	import '@ruckc/truss-ui/styles.css';
	import '@ruckc/truss-chart/charts.css';
	import '../app.css';
	import { Navbar, Toaster, Button, Avatar, Container } from '@ruckc/truss-ui';
	import { page } from '$app/state';
	import { onMount } from 'svelte';

	let { data, children } = $props();
	// Lets tests (and CSS) know that controls are interactive.
	onMount(() => void (document.documentElement.dataset.hydrated = 'true'));
	const title = $derived(page.data.title ? `${page.data.title} · Maint` : 'Maint');
</script>

<svelte:head>
	<title>{title}</title>
</svelte:head>

<Navbar brandHref="/" sticky contained="lg">
	{#snippet brand()}<strong>Maint</strong>{/snippet}
	{#snippet end()}
		{#if data.user}
			<Button href="/settings" variant="minimal" size="sm">Settings</Button>
			<Avatar name={data.user.name} src={data.user.picture ?? undefined} size="sm" />
			<form method="POST" action="/auth/logout">
				<Button
					type="submit"
					variant="minimal"
					size="sm"
					icon="sign-out"
					tooltip="Sign out"
					aria-label="Sign out"
				/>
			</form>
		{/if}
	{/snippet}
</Navbar>

<Container size="lg">
	<main class="main">{@render children()}</main>
</Container>
<Toaster />
