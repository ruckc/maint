<script lang="ts">
	import {
		Button,
		Callout,
		Card,
		Checkbox,
		Cluster,
		Heading,
		Input,
		NumberInput,
		RRuleInput,
		Select,
		Stack,
		Tag,
		Textarea
	} from '@ruckc/truss-ui';
	import { describeRRule } from '@ruckc/truss-ui/rrule';
	import { onMount, untrack } from 'svelte';
	import { day, num } from '#lib/kinds.ts';
	import { monthlyRule } from '#lib/due.ts';
	import { act, field } from '#lib/act.ts';
	import { addSchedule, decideProposal, research, updateSchedule } from '#lib/assets.remote.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	// Bumped after a successful add, to remount inputs that keep their own state.
	let n = $state(0);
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
		unscheduled: 'Waiting for a reading'
	} as const;
	const confidence = { high: 'success', medium: 'warning', low: 'neutral' } as const;
	const members = $derived(data.members.map((m) => ({ value: m.id, label: m.name })));
	const unitOf = (metricId: string | null) =>
		data.metrics.find((m) => m.id === metricId)?.unit ?? '';
	const describe = (rule: string) => {
		try {
			return describeRRule(rule);
		} catch {
			return 'Custom repeat';
		}
	};

	const researching = $derived(!!research.pending);
	let researchForm = $state<HTMLFormElement>();
	// A thing that has never been researched gets its schedule looked up without being asked.
	onMount(() => {
		if (data.canEdit && data.aiConfigured && !data.research) researchForm?.requestSubmit();
	});
	let useRrule = $state(true);
	// Starts as "monthly from today" so the form is valid before the repeat is customised.
	let rrule = $state(untrack(() => monthlyRule(1, data.household.timezone, new Date())));
	let metricId = $state<string | null>(null);
	let assignee = $state<string | null>(null);
	let priority = $state(2);
	let anchor = $state('completion');
	const counters = $derived(data.metrics.filter((m) => m.kind === 'counter'));
</script>

<Stack gap={6}>
	<section>
		<Cluster justify="between" align="center">
			<Heading level={2} size="xl">Research agent</Heading>
			{#if data.canEdit}
				<form bind:this={researchForm} {...research.enhance(act({ keep: true }))}>
					<input type="hidden" name={field(research, 'aid')} value={data.asset.id} />
					<Button
						type="submit"
						loading={researching}
						disabled={!data.aiConfigured}
						disabledReason="The research agent is not configured"
					>
						{data.research ? 'Research again' : 'Research maintenance schedule'}
					</Button>
				</form>
			{/if}
		</Cluster>
		{#if researching}
			<p class="muted" role="status">
				Searching manuals and service guides for {data.asset.name}. This can take up to a minute.
			</p>
		{:else if !data.research}
			<p class="muted">
				The agent searches the web for the manufacturer's maintenance schedule for this exact make,
				model and year, and proposes jobs for you to approve. The more detail on the Overview tab,
				the better the result.
			</p>
		{:else if data.research.status === 'failed'}
			<Callout intent="danger">The last research run failed: {data.research.error}</Callout>
		{:else if data.research.summary}
			<p>{data.research.summary}</p>
		{/if}

		{#if data.proposals.length}
			<Stack gap={3}>
				<p class="muted">
					{data.proposals.length} suggested job{data.proposals.length === 1 ? '' : 's'}. Nothing is
					scheduled until you accept it; adjust the intervals first if you like.
				</p>
				{#each data.proposals as p (p.id)}
					<Card>
						<form {...decideProposal.for(p.id).enhance(act({ keep: true }))}>
							<input
								type="hidden"
								name={field(decideProposal.for(p.id), 'aid')}
								value={data.asset.id}
							/>
							<input type="hidden" name={field(decideProposal.for(p.id), 'id')} value={p.id} />
							<Stack gap={3}>
								<Cluster justify="between" align="center" gap={2}>
									<strong>{p.title}</strong>
									<Tag intent={confidence[p.confidence as keyof typeof confidence] ?? 'neutral'}>
										{p.confidence ?? 'low'} confidence
									</Tag>
								</Cluster>
								{#if p.instructions}<div style="white-space: pre-wrap">{p.instructions}</div>{/if}
								{#if p.sources.length}
									<Cluster gap={2}>
										<span class="muted">Sources:</span>
										{#each p.sources as s, i (i)}<a
												href={s.url}
												target="_blank"
												rel="noopener noreferrer nofollow"
											>
												{s.title}
											</a>{/each}
									</Cluster>
								{/if}
								{#if data.canEdit}
									<input
										type="hidden"
										name={field(decideProposal.for(p.id), 'title')}
										value={p.title}
									/>
									<div class="row">
										<NumberInput
											name={field(decideProposal.for(p.id), 'interval_months')}
											label="Every (months)"
											value={p.interval_months}
											min={1}
											max={600}
											allowEmpty
										/>
										<NumberInput
											name={field(decideProposal.for(p.id), 'usage_interval')}
											label="Or every (usage)"
											value={p.usage_interval}
											min={0}
											step="any"
											allowEmpty
										/>
										<Input
											name={field(decideProposal.for(p.id), 'usage_unit')}
											label="Usage unit"
											value={p.usage_unit ?? ''}
											maxlength={20}
											placeholder="mi, h"
										/>
										<Select
											name={field(decideProposal.for(p.id), 'assignee_id')}
											label="Assign to"
											options={members}
											value={data.me}
										/>
									</div>
									<Cluster gap={2}>
										<Button
											type="submit"
											name={field(decideProposal.for(p.id), 'op')}
											value="accept"
										>
											Accept and schedule
										</Button>
										<Button
											type="submit"
											name={field(decideProposal.for(p.id), 'op')}
											value="reject"
											variant="minimal"
										>
											Dismiss
										</Button>
									</Cluster>
								{/if}
							</Stack>
						</form>
					</Card>
				{/each}
			</Stack>
		{/if}
	</section>

	<section>
		<Heading level={2} size="xl">Schedules</Heading>
		<Stack gap={2}>
			{#each data.schedules as s (s.id)}
				<Card padding="sm">
					<Stack gap={2}>
						<Cluster justify="between" align="start" gap={3}>
							<div>
								<strong>{s.title}</strong>
								<div class="muted">
									{[
										s.rrule ? describe(s.rrule) : null,
										s.every_value != null
											? `every ${num(s.every_value)} ${unitOf(s.metric_id)}`
											: null
									]
										.filter(Boolean)
										.join(', or ')}
								</div>
								<div class="muted">
									Next:
									{#if s.next_due_at}{day(s.next_due_at)}{/if}
									{#if s.next_due_at && s.next_due_value != null}
										or
									{/if}
									{#if s.next_due_value != null}{num(s.next_due_value)}
										{unitOf(s.metric_id)}{#if s.latest != null}&nbsp;(now {num(s.latest)}){/if}{/if}
									{#if !s.next_due_at && s.next_due_value == null}after the first {unitOf(
											s.metric_id
										)} reading{/if}
									{#if s.last_done_at}
										· last done {day(s.last_done_at)}{/if}
								</div>
							</div>
							<Cluster gap={2} align="center">
								{#if !s.active}<Tag>Paused</Tag>{:else}<Tag intent={intent[s.state]}>
										{label[s.state]}
									</Tag>{/if}
								{#if s.task_id}<Tag intent="primary">In Ruck Tasks</Tag>{/if}
							</Cluster>
						</Cluster>
						{#if s.instructions}
							<details>
								<summary>Instructions</summary>
								<div style="white-space: pre-wrap">{s.instructions}</div>
								{#if s.sources.length}
									<Cluster gap={2}>
										<span class="muted">Sources:</span>{#each s.sources as src, i (i)}<a
												href={src.url}
												target="_blank"
												rel="noopener noreferrer nofollow"
											>
												{src.title}
											</a>{/each}
									</Cluster>
								{/if}
							</details>
						{/if}
						{#if data.canEdit}
							<Cluster gap={2} align="end">
								{#if s.active}<Button href="/a/{data.asset.id}/service/schedule/{s.id}" size="sm">
										Log as done
									</Button>{/if}
								<form {...updateSchedule.for(s.id).enhance(act({ keep: true }))}>
									<input
										type="hidden"
										name={field(updateSchedule.for(s.id), 'aid')}
										value={data.asset.id}
									/>
									<input type="hidden" name={field(updateSchedule.for(s.id), 'id')} value={s.id} />
									<Cluster gap={2} align="end">
										<Select
											name={field(updateSchedule.for(s.id), 'assignee_id')}
											ariaLabel="Assignee for {s.title}"
											size="sm"
											placeholder="Unassigned"
											options={members}
											value={s.assignee_id}
										/>
										<Button
											type="submit"
											name={field(updateSchedule.for(s.id), 'op')}
											value="assign"
											size="sm"
											variant="outlined"
										>
											Assign
										</Button>
										<Button
											type="submit"
											name={field(updateSchedule.for(s.id), 'op')}
											value={s.active ? 'pause' : 'resume'}
											size="sm"
											variant="minimal"
										>
											{s.active ? 'Pause' : 'Resume'}
										</Button>
										<Button
											type="submit"
											name={field(updateSchedule.for(s.id), 'op')}
											value="delete"
											size="sm"
											variant="minimal"
											intent="danger"
										>
											Delete
										</Button>
									</Cluster>
								</form>
							</Cluster>
						{/if}
					</Stack>
				</Card>
			{:else}
				<p class="muted">No schedules yet. Let the agent research them, or add your own below.</p>
			{/each}
		</Stack>
	</section>

	{#if data.canEdit}
		<section>
			<Heading level={2} size="xl">Add a schedule</Heading>
			{#key n}<form {...addSchedule.enhance(act({ done: () => n++ }))}>
					<input type="hidden" name={field(addSchedule, 'aid')} value={data.asset.id} />
					<Stack gap={3}>
						<div class="row">
							<Input
								name={field(addSchedule, 'title')}
								label="Job"
								placeholder="Replace furnace filter"
								required
								maxlength={120}
							/>
							<Select
								name={field(addSchedule, 'assignee_id')}
								label="Assign to"
								options={members}
								value={assignee ?? data.me}
								onchange={(v) => (assignee = v)}
							/>
							<Select
								name={field(addSchedule, 'priority')}
								label="Priority"
								bind:value={priority}
								options={[
									{ value: 0, label: 'Urgent' },
									{ value: 1, label: 'High' },
									{ value: 2, label: 'Normal' },
									{ value: 3, label: 'Someday' }
								]}
							/>
						</div>
						<Textarea
							name={field(addSchedule, 'instructions')}
							label="Instructions"
							autosize
							minRows={2}
							maxlength={4000}
						/>
						<Checkbox
							name={field(addSchedule, 'use_rrule')}
							value="1"
							bind:checked={useRrule}
							label="Repeats on a calendar"
						/>
						{#if useRrule}
							<RRuleInput
								name={field(addSchedule, 'rrule')}
								label="Calendar schedule"
								bind:value={rrule}
								timeZone={data.household.timezone}
								presets={['daily', 'weekly', 'monthly', 'yearly']}
								previewCount={3}
							/>
							<Select
								name={field(addSchedule, 'anchor')}
								label="After it is done, the next one is due"
								bind:value={anchor}
								options={[
									{
										value: 'completion',
										label: 'A full interval later',
										description: 'Oil change: 6 months after the last one'
									},
									{
										value: 'calendar',
										label: 'On the next calendar date',
										description: 'Winterize every October, whenever it was last done'
									}
								]}
							/>
						{/if}
						{#if counters.length}
							<div class="row">
								<Select
									name={field(addSchedule, 'metric_id')}
									label="Also by usage of (optional)"
									placeholder="No usage interval"
									options={[
										{ value: '', label: 'No usage interval' },
										...counters.map((m) => ({ value: m.id, label: `${m.name} (${m.unit})` }))
									]}
									value={metricId ?? ''}
									onchange={(v) => (metricId = v || null)}
								/>
								{#if metricId}
									<NumberInput
										name={field(addSchedule, 'every_value')}
										label="Every"
										min={0}
										step="any"
										allowEmpty
									/>
									<NumberInput
										name={field(addSchedule, 'last_done_value')}
										label="Last done at (optional)"
										step="any"
										allowEmpty
									/>
								{/if}
							</div>
						{:else}
							<p class="muted">
								To schedule by usage (every 5,000 mi, every 50 h), first add a counter on the
								Metrics tab.
							</p>
						{/if}
						<div><Button type="submit">Add schedule</Button></div>
					</Stack>
				</form>{/key}
		</section>
	{/if}
</Stack>
