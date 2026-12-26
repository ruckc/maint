<script lang="ts">
	import { Button, Callout, Cluster, Heading, Stack, Tabs, Tag } from '@ruckc/truss-ui';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { kindLabel } from '#lib/kinds.ts';
	import Overview from './Overview.svelte';
	import Schedules from './Schedules.svelte';
	import Service from './Service.svelte';
	import Metrics from './Metrics.svelte';
	import Documents from './Documents.svelte';

	let { data, form } = $props();
	const tab = $derived(page.url.searchParams.get('tab') ?? 'overview');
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
		<Button href="/h/{data.household.id}" variant="minimal" icon="arrow-left" size="sm">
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

	{#if form?.error}<Callout intent="danger" role="alert">{form.error}</Callout>{/if}
	{#if form?.warning}<Callout intent="warning" role="status">{form.warning}</Callout>{/if}
	{#if form?.alert}<Callout intent="warning" role="alert">{form.alert}</Callout>{/if}
	{#if form?.saved}<Callout intent="success" role="status">Saved.</Callout>{/if}

	<Tabs
		{tabs}
		value={tab}
		panel={false}
		label="Sections"
		onchange={(id) => goto(`?tab=${id}`, { reset: false })}
	/>

	{#if tab === 'schedules'}<Schedules {data} />
	{:else if tab === 'service'}<Service {data} />
	{:else if tab === 'metrics'}<Metrics {data} />
	{:else if tab === 'documents'}<Documents {data} />
	{:else}<Overview {data} />{/if}
</Stack>
