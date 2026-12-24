<script lang="ts">
	import { Button, Callout, Card, Cluster, Heading, Stack, Tag, Text } from '@ruckc/truss-ui';
	let { data } = $props();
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
				<form method="POST" action="?/disconnect">
					<Button type="submit" variant="outlined" intent="danger">Disconnect</Button>
				</form>
			{:else}
				<div><Button href="/auth/tasks">Connect Ruck Tasks</Button></div>
			{/if}
		</Stack>
	</Card>
	<Card>
		<Stack gap={2}>
			<Heading level={2} size="xl">Account</Heading>
			<Text>{data.user?.name} · {data.user?.email}</Text>
		</Stack>
	</Card>
</Stack>
