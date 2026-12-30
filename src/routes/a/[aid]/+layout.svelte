<script lang="ts">
	import { Button, Cluster, Heading, Stack, Tabs, Tag } from '@ruckc/truss-ui';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { kindLabel } from '#lib/kinds.ts';

	let { data, children } = $props();
	// The section is the path segment after the thing's id: /a/<id>/schedules.
	const tab = $derived(page.url.pathname.split('/')[3] || 'overview');
	const path = (id: string) => `/a/${data.asset.id}${id === 'overview' ? '' : `/${id}`}`;
	const due = $derived(
		data.schedules.filter((s) => s.active && (s.state === 'overdue' || s.state === 'due-soon'))
			.length
	);
	const tabs = $derived([
		{ id: 'overview', label: 'Overview' },
		{ id: 'schedules', label: due ? `Schedules (${due} due)` : 'Schedules' },
		{ id: 'service', label: 'Service log' },
		{ id: 'metrics', label: 'Metrics' },
		{ id: 'documents', label: 'Photos and documents' }
	]);
</script>

<Stack gap={4}>
	<Cluster gap={2} align="center">
		<Button href="/s/{data.household.id}" variant="minimal" icon="arrow-left" size="sm">
			{data.household.name}
		</Button>
		{#if data.parent}<span class="muted">/</span><Button
				href="/a/{data.parent.id}"
				variant="minimal"
				size="sm"
			>
				{data.parent.name}
			</Button>{/if}
	</Cluster>
	<Cluster justify="between" align="center">
		<div>
			<Heading level={1} size="3xl">{data.asset.name}</Heading>
			<div class="muted">
				{[kindLabel(data.asset.kind), data.asset.year, data.asset.make, data.asset.model]
					.filter(Boolean)
					.join(' · ')}
			</div>
		</div>
		{#if data.asset.archived}<Tag intent="neutral">Archived</Tag>{/if}
	</Cluster>

	<Tabs
		{tabs}
		value={tab}
		panel={false}
		label="Sections"
		onchange={(id) => goto(path(id), { reset: false })}
	/>

	{@render children()}
</Stack>
