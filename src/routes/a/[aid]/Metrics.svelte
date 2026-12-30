<script lang="ts">
	import {
		Button,
		Card,
		Cluster,
		DatePicker,
		Heading,
		Input,
		NumberInput,
		Select,
		Stack,
		Tag
	} from '@ruckc/truss-ui';
	import { LineChart } from '@ruckc/truss-chart';
	import { day, num } from '#lib/kinds.ts';
	import { act, field } from '#lib/act.ts';
	import { addMetric, addReading, deleteMetric, deleteReading } from '#lib/assets.remote.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	// Bumped after a successful add, to remount inputs that keep their own state.
	let n = $state(0);
	const today = new Date().toISOString().slice(0, 10);
	const readingsOf = (id: string) => data.readings.filter((r) => r.metric_id === id);
	const outOfRange = (m: (typeof data.metrics)[number], v: number) =>
		(m.alert_min != null && v < m.alert_min) || (m.alert_max != null && v > m.alert_max);
	let kind = $state('counter');
</script>

<Stack gap={6}>
	{#each data.metrics.map( (m) => ({ m, rs: readingsOf(m.id), asc: readingsOf(m.id).toReversed() }) ) as { m, rs, asc } (m.id)}
		<Card>
			<Stack gap={3}>
				<Cluster justify="between" align="center">
					<div>
						<Heading level={2} size="xl">{m.name}</Heading>
						<div class="muted">
							{m.kind === 'counter' ? 'Counts up' : 'Measured value'} · {m.unit}
							{#if m.alert_min != null || m.alert_max != null}
								· expected {m.alert_min ?? '…'} to {m.alert_max ?? '…'}{/if}
						</div>
					</div>
					{#if rs[0]}
						<Cluster gap={2} align="center">
							<strong>{num(rs[0].value)} {m.unit}</strong>
							{#if outOfRange(m, rs[0].value)}<Tag intent="danger">Out of range</Tag>{/if}
						</Cluster>
					{/if}
				</Cluster>

				{#if asc.length >= 2}
					<LineChart
						title="{m.name} over time"
						x={asc.map((r) => new Date(r.taken_at))}
						series={[{ name: `${m.name} (${m.unit})`, values: asc.map((r) => r.value) }]}
						height={220}
						zeroBaseline={false}
						yLabel={m.unit}
						referenceLines={[
							...(m.alert_min != null ? [{ value: m.alert_min, label: 'Min' }] : []),
							...(m.alert_max != null ? [{ value: m.alert_max, label: 'Max' }] : [])
						]}
					/>
				{/if}

				{#if data.canEdit}
					{#key n}<form {...addReading.for(m.id).enhance(act({ done: () => n++ }))} class="row">
							<input
								type="hidden"
								name={field(addReading.for(m.id), 'aid')}
								value={data.asset.id}
							/>
							<input type="hidden" name={field(addReading.for(m.id), 'metric_id')} value={m.id} />
							<NumberInput
								name={field(addReading.for(m.id), 'value')}
								label="New reading ({m.unit})"
								step="any"
								allowEmpty
							/>
							<DatePicker
								name={field(addReading.for(m.id), 'taken_at')}
								label="Date"
								value={today}
								max={today}
							/>
							<Input name={field(addReading.for(m.id), 'note')} label="Note" maxlength={300} />
							<div class="fixed"><Button type="submit">Log reading</Button></div>
						</form>{/key}
				{/if}

				{#if rs.length}
					<details>
						<summary>{rs.length} reading{rs.length === 1 ? '' : 's'}</summary>
						<Stack gap={1}>
							{#each rs.slice(0, 50) as r (r.id)}
								<Cluster justify="between" align="center">
									<span>
										{day(r.taken_at)} · <strong>{num(r.value)}</strong>
										{m.unit}{r.note ? ` · ${r.note}` : ''}
									</span>
									{#if data.canEdit}
										<form {...deleteReading.for(r.id).enhance(act())}>
											<input
												type="hidden"
												name={field(deleteReading.for(r.id), 'aid')}
												value={data.asset.id}
											/>
											<input
												type="hidden"
												name={field(deleteReading.for(r.id), 'id')}
												value={r.id}
											/>
											<Button type="submit" size="sm" variant="minimal" intent="danger">
												Delete
											</Button>
										</form>
									{/if}
								</Cluster>
							{/each}
						</Stack>
					</details>
				{/if}
				{#if data.canEdit}
					<form {...deleteMetric.for(m.id).enhance(act())}>
						<input
							type="hidden"
							name={field(deleteMetric.for(m.id), 'aid')}
							value={data.asset.id}
						/>
						<input type="hidden" name={field(deleteMetric.for(m.id), 'id')} value={m.id} />
						<Button type="submit" size="sm" variant="minimal" intent="danger">
							Delete metric and its readings
						</Button>
					</form>
				{/if}
			</Stack>
		</Card>
	{:else}
		<p class="muted">
			Track anything measurable: odometer, engine hours, tire tread, pool pH, filter pressure.
			Counters can drive “every 5,000 mi” schedules; any metric can alert when it leaves its
			expected range.
		</p>
	{/each}

	{#if data.canEdit}
		<section>
			<Heading level={2} size="xl">Add a metric</Heading>
			{#key n}<form {...addMetric.enhance(act({ done: () => n++ }))}>
					<input type="hidden" name={field(addMetric, 'aid')} value={data.asset.id} />
					<Stack gap={3}>
						<div class="row">
							<Input
								name={field(addMetric, 'name')}
								label="Name"
								placeholder="Odometer"
								required
								maxlength={60}
							/>
							<Input
								name={field(addMetric, 'unit')}
								label="Unit"
								placeholder="mi"
								required
								maxlength={20}
							/>
							<Select
								name={field(addMetric, 'kind')}
								label="Behaviour"
								bind:value={kind}
								options={[
									{
										value: 'counter',
										label: 'Counts up',
										description: 'Odometer, hour meter, cycles'
									},
									{
										value: 'gauge',
										label: 'Measured value',
										description: 'Pressure, depth, pH, temperature'
									}
								]}
							/>
						</div>
						<div class="row">
							<NumberInput
								name={field(addMetric, 'alert_min')}
								label="Alert below (optional)"
								step="any"
								allowEmpty
							/>
							<NumberInput
								name={field(addMetric, 'alert_max')}
								label="Alert above (optional)"
								step="any"
								allowEmpty
							/>
							<div class="fixed"><Button type="submit" variant="outlined">Add metric</Button></div>
						</div>
					</Stack>
				</form>{/key}
		</section>
	{/if}
</Stack>
