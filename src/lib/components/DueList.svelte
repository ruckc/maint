<script lang="ts">
	import { Tag, Card, Stack, Cluster } from '@ruckc/truss-ui';
	import { day, num } from '#lib/kinds.ts';
	import type { DueItem } from '#lib/server/queries.ts';

	let { items, showHousehold = false }: { items: DueItem[]; showHousehold?: boolean } = $props();
	const intent = {
		overdue: 'danger',
		'due-soon': 'warning',
		upcoming: 'neutral',
		unscheduled: 'neutral'
	} as const;
	const label = {
		overdue: 'Overdue',
		'due-soon': 'Due soon',
		upcoming: 'Upcoming',
		unscheduled: 'No date'
	} as const;
</script>

<Stack gap={2}>
	{#each items as i (i.id)}
		<Card href="/a/{i.asset_id}?tab=schedules" padding="sm">
			<Cluster justify="between" align="center" gap={3}>
				<div>
					<strong>{i.title}</strong>
					<div class="muted">
						{i.asset_name}{showHousehold ? ` · ${i.household_name}` : ''}{i.assignee_name
							? ` · ${i.assignee_name}`
							: ''}
					</div>
				</div>
				<Cluster gap={2} align="center">
					<span class="muted">
						{#if i.next_due_at}{day(i.next_due_at)}{/if}
						{#if i.next_due_at && i.next_due_value != null}&nbsp;or&nbsp;{/if}
						{#if i.next_due_value != null}{num(i.next_due_value)} {i.unit ?? ''}{/if}
					</span>
					<Tag intent={intent[i.state]}>{label[i.state]}</Tag>
				</Cluster>
			</Cluster>
		</Card>
	{/each}
</Stack>
