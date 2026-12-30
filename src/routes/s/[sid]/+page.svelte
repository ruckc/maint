<script lang="ts">
	import { untrack } from 'svelte';
	import {
		Button,
		Card,
		Cluster,
		EmptyState,
		Heading,
		Input,
		NumberInput,
		Select,
		Stack,
		Stat,
		Tag,
		Text
	} from '@ruckc/truss-ui';
	import { ASSET_KINDS, kindLabel, money } from '#lib/kinds.ts';
	import DueList from '#lib/components/DueList.svelte';
	import { act, field } from '#lib/act.ts';
	import { createAsset, syncHousehold } from '#lib/households.remote.ts';

	let { data } = $props();
	const synced = $derived(syncHousehold.result?.synced);
	type A = (typeof data.assets)[number];
	const active = $derived(data.assets.filter((a) => !a.archived));
	const ids = $derived(new Set(active.map((a) => a.id)));
	const children = (id: string | null) =>
		active.filter((a) =>
			id === null ? !a.parent_id || !ids.has(a.parent_id) : a.parent_id === id
		);
	const attention = $derived(
		data.due.filter((d) => d.state === 'overdue' || d.state === 'due-soon')
	);
	const dueByAsset = $derived(Map.groupBy(attention, (d) => d.asset_id));
	let kind = $state<string>('appliance');
	// Things can be added inside anything the person may edit, and at the top level by editors of the space.
	const parents = $derived(active.filter((a) => a.role !== 'viewer'));
	let parent = $state<string | null>(
		untrack(() => (data.canEdit ? null : (parents[0]?.id ?? null)))
	);
</script>

{#snippet node(a: A, depth: number)}
	<Card href="/a/{a.id}" padding="sm" style="margin-inline-start: {Math.min(depth, 4) * 20}px">
		<Cluster justify="between" align="center">
			<div>
				<strong>{a.name}</strong>
				<div class="muted">
					{[kindLabel(a.kind), a.year, a.make, a.model].filter(Boolean).join(' · ')}
				</div>
			</div>
			{#if dueByAsset.get(a.id)?.length}<Tag intent="warning">
					{dueByAsset.get(a.id)?.length} due
				</Tag>{/if}
		</Cluster>
	</Card>
	{#each children(a.id) as c (c.id)}{@render node(c, depth + 1)}{/each}
{/snippet}

<Stack gap={6}>
	<Cluster justify="between" align="center">
		<Heading level={1} size="3xl">{data.household.name}</Heading>
		<Cluster gap={2}>
			{#if data.canEdit}
				<form {...syncHousehold.enhance(act())}>
					<input type="hidden" name={field(syncHousehold, 'hid')} value={data.household.id} />
					<Button
						type="submit"
						variant="outlined"
						size="sm"
						icon="refresh"
						loading={!!syncHousehold.pending}
					>
						Sync tasks
					</Button>
				</form>
			{/if}
			{#if data.isMember}
				<Button href="/s/{data.household.id}/settings" variant="outlined" size="sm" icon="users">
					Members and settings
				</Button>
			{/if}
		</Cluster>
	</Cluster>
	{#if synced}
		<Text class="muted">
			Checked {synced.schedules} schedules{synced.failed
				? `, ${synced.failed} could not be synced`
				: ''}.
		</Text>
	{/if}

	<Cluster gap={8}>
		<Stat label="Things tracked" value={String(active.length)} />
		<Stat label="Need attention" value={String(attention.length)} />
		<Stat label="Spent, last 12 months" value={money(data.spendCents)} />
	</Cluster>

	{#if attention.length}
		<section>
			<Heading level={2} size="xl">Needs attention</Heading><DueList items={attention} />
		</section>
	{/if}

	<section>
		<Heading level={2} size="xl">Things</Heading>
		{#if active.length}
			<Stack gap={2}>
				{#each children(null) as a (a.id)}{@render node(a, 0)}{/each}
			</Stack>
		{:else}
			<EmptyState
				title="Nothing here yet"
				description="Add a home, a vehicle, a mower, a water heater: anything that needs upkeep. Things nest to any depth: a building, its floors, their rooms, and the equipment in each."
			/>
		{/if}
	</section>

	{#if data.assets.some((a) => a.archived)}
		<details>
			<summary>Archived ({data.assets.filter((a) => a.archived).length})</summary>
			<Stack gap={2}>
				{#each data.assets.filter((a) => a.archived) as a (a.id)}
					<Card href="/a/{a.id}" padding="sm">
						<strong>{a.name}</strong>
						<div class="muted">{kindLabel(a.kind)}</div>
					</Card>
				{/each}
			</Stack>
		</details>
	{/if}

	{#if data.canEdit || parents.length}
		<section>
			<Heading level={2} size="xl">Add a thing</Heading>
			<form {...createAsset.enhance(act())}>
				<input type="hidden" name={field(createAsset, 'hid')} value={data.household.id} />
				<Stack gap={3}>
					<div class="row">
						<Input
							name={field(createAsset, 'name')}
							label="Name"
							placeholder="Honda CR-V"
							required
							maxlength={120}
						/>
						<Select
							name={field(createAsset, 'kind')}
							label="Type"
							options={[...ASSET_KINDS]}
							bind:value={kind}
						/>
						<Select
							name={field(createAsset, 'parent_id')}
							label="Inside"
							placeholder="Top level"
							options={[
								...(data.canEdit ? [{ value: '', label: 'Top level' }] : []),
								...parents.map((a) => ({ value: a.id, label: a.name }))
							]}
							bind:value={parent}
						/>
					</div>
					<div class="row">
						<Input name={field(createAsset, 'make')} label="Make" maxlength={80} />
						<Input name={field(createAsset, 'model')} label="Model" maxlength={80} />
						<NumberInput
							name={field(createAsset, 'year')}
							label="Year"
							min={1800}
							max={2100}
							allowEmpty
						/>
						<div class="fixed"><Button type="submit">Add</Button></div>
					</div>
				</Stack>
			</form>
		</section>
	{/if}
</Stack>
