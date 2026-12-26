<script lang="ts">
	import {
		Button,
		Callout,
		Card,
		EmptyState,
		Grid,
		Heading,
		Input,
		Stack,
		Text
	} from '@ruckc/truss-ui';
	import { page } from '$app/state';
	import DueList from '#lib/components/DueList.svelte';

	let { data, form } = $props();
	const timezone =
		typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
	const next = $derived(page.url.searchParams.get('next'));
</script>

{#if !data.user}
	<Stack gap={5} align="center" style="padding-block: 10vh; text-align: center;">
		<Heading level={1} size="3xl">Maint</Heading>
		<Text>
			One place for the upkeep of your home, vehicles, equipment and everything else you own:
			schedules researched for you, tasks sent to Ruck Tasks, and a full paper trail of photos,
			receipts and invoices.
		</Text>
		<Button
			href={next ? `/auth/login?next=${encodeURIComponent(next)}` : '/auth/login'}
			size="lg"
			icon="sign-in"
		>
			Sign in
		</Button>
	</Stack>
{:else}
	<Stack gap={6}>
		{#if !data.tasksConnected}
			<Callout intent="primary" title="Connect Ruck Tasks">
				Maintenance that is assigned to you becomes a task in Ruck Tasks once you connect your
				account.
				{#snippet actions()}<Button href="/auth/tasks?next=/" size="sm">Connect</Button>{/snippet}
			</Callout>
		{/if}

		<section>
			<Heading level={2} size="xl">Needs attention</Heading>
			{#if data.due.length}
				<DueList items={data.due} showHousehold={data.households.length > 1} />
			{:else}
				<Text class="muted">Nothing is overdue or due in the next two weeks.</Text>
			{/if}
		</section>

		<section>
			<Heading level={2} size="xl">Households</Heading>
			{#if data.households.length}
				<Grid min="220px" gap={3}>
					{#each data.households as h (h.id)}
						<Card href="/h/{h.id}">
							<strong>{h.name}</strong>
							<div class="muted">{h.role}</div>
						</Card>
					{/each}
				</Grid>
			{:else}
				<EmptyState
					title="Create your first household"
					description="A household groups the things you maintain and the people who share them: your home, a rental, a parent's house."
				/>
			{/if}
		</section>

		<form method="POST" action="?/createHousehold" class="row">
			<Input
				name="name"
				label="New household"
				placeholder="Home"
				required
				maxlength={80}
				error={form?.error}
			/>
			<input type="hidden" name="timezone" value={timezone} />
			<div class="fixed"><Button type="submit">Create household</Button></div>
		</form>
	</Stack>
{/if}
