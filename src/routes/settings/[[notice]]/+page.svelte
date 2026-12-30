<script lang="ts">
	import {
		Button,
		Callout,
		Card,
		Cluster,
		Heading,
		Input,
		Stack,
		Tag,
		Text
	} from '@ruckc/truss-ui';
	import PushToggle from '#lib/components/PushToggle.svelte';
	import { act, field } from '#lib/act.ts';
	import { createHousehold, disconnectTasks } from '#lib/households.remote.ts';
	let { data } = $props();
	const timezone =
		typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
</script>

<Stack gap={5}>
	<Heading level={1} size="3xl">Settings</Heading>
	{#if data.denied}<Callout intent="warning">Ruck Tasks was not connected.</Callout>{/if}
	<Card>
		<Stack gap={3}>
			<Cluster justify="between" align="center">
				<Heading level={2} size="xl">Ruck Tasks</Heading>
				<Tag intent={data.tasksConnected ? 'success' : 'neutral'}>
					{data.tasksConnected ? 'Connected' : 'Not connected'}
				</Tag>
			</Cluster>
			<Text>
				Maintenance assigned to you is created as a task in <a href={data.tasksUrl}>Ruck Tasks</a> under
				the “Maintenance” project. Completing the task there records the service here and schedules the
				next one.
			</Text>
			{#if data.tasksConnected}
				<form {...disconnectTasks.enhance(act())}>
					<Button type="submit" variant="outlined" intent="danger">Disconnect</Button>
				</form>
			{:else}
				<div><Button href="/auth/tasks/connect/settings">Connect Ruck Tasks</Button></div>
			{/if}
		</Stack>
	</Card>
	<Card>
		<Stack gap={3}>
			<Heading level={2} size="xl">Notifications</Heading>
			<Text>
				Get a notification on this device when a job assigned to you becomes due or overdue, a
				reading leaves its expected range, a warranty is about to end, or schedule research has
				finished.
			</Text>
			{#if data.pushKey}
				<PushToggle publicKey={data.pushKey} />
			{:else}
				<Text class="muted">Push notifications are not configured on this server.</Text>
			{/if}
		</Stack>
	</Card>
	<Card>
		<Stack gap={3}>
			<Heading level={2} size="xl">Spaces</Heading>
			{#each data.households as h (h.id)}
				<div>
					<a href="/s/{h.id}">{h.name}</a>
					<span class="muted">· {h.role ?? 'shared with you'}</span>
				</div>
			{/each}
			<form {...createHousehold.enhance(act())} class="row">
				<Input
					name={field(createHousehold, 'name')}
					label="New space"
					placeholder="Rental"
					required
					maxlength={80}
				/>
				<input type="hidden" name={field(createHousehold, 'timezone')} value={timezone} />
				<div class="fixed">
					<Button type="submit" variant="outlined" icon="plus">Create space</Button>
				</div>
			</form>
		</Stack>
	</Card>
	<Card>
		<Stack gap={2}>
			<Heading level={2} size="xl">Account</Heading>
			<Text>{data.user?.name} · {data.user?.email}</Text>
		</Stack>
	</Card>
</Stack>
