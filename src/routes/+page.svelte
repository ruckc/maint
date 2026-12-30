<script lang="ts">
	import { Button, Card, EmptyState, Grid, Heading, Input, Stack, Text } from '@ruckc/truss-ui';
	import { act, field } from '#lib/act.ts';
	import { createHousehold } from '#lib/households.remote.ts';
	import DueList from '#lib/components/DueList.svelte';

	let { data } = $props();
	const timezone =
		typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
</script>

{#if !data.user}
	<Stack gap={5} align="center" style="padding-block: 10vh; text-align: center;">
		<Heading level={1} size="3xl">Maint</Heading>
		<Text>
			One place for the upkeep of your home, vehicles, equipment and everything else you own:
			schedules researched for you, tasks sent to Ruck Tasks, and a full paper trail of photos,
			receipts and invoices.
		</Text>
		<Button href="/auth/login" size="lg" icon="sign-in">Sign in</Button>
	</Stack>
{:else}
	<Stack gap={6}>
		<section>
			<Heading level={2} size="xl">Needs attention</Heading>
			{#if data.due.length}
				<DueList items={data.due} showHousehold={data.households.length > 1} />
			{:else}
				<Text class="muted">Nothing is overdue or due in the next two weeks.</Text>
			{/if}
		</section>

		<section>
			<Heading level={2} size="xl">Spaces</Heading>
			{#if data.households.length}
				<Grid min="220px" gap={3}>
					{#each data.households as h (h.id)}
						<Card href="/s/{h.id}">
							<strong>{h.name}</strong>
							<div class="muted">{h.role ?? 'shared with you'}</div>
						</Card>
					{/each}
				</Grid>
			{:else}
				<EmptyState
					title="Create your first space"
					description="A space holds the things you maintain and the people who share them: your home, a rental, a workshop, a fleet. Inside it, things nest to any depth."
				/>
			{/if}
		</section>

		<form {...createHousehold.enhance(act())} class="row">
			<Input
				name={field(createHousehold, 'name')}
				label="New space"
				placeholder="Home"
				required
				maxlength={80}
			/>
			<input type="hidden" name={field(createHousehold, 'timezone')} value={timezone} />
			<div class="fixed"><Button type="submit">Create space</Button></div>
		</form>
	</Stack>
{/if}
