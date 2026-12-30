<script lang="ts">
	import {
		Button,
		Card,
		Cluster,
		CurrencyInput,
		DatePicker,
		Grid,
		Heading,
		Input,
		NumberInput,
		Select,
		Stack,
		Stat,
		Textarea
	} from '@ruckc/truss-ui';
	import { ASSET_KINDS, day, kindLabel, money } from '#lib/kinds.ts';
	import { act, field } from '#lib/act.ts';
	import { addPart, archiveAsset, deletePart, updateAsset } from '#lib/assets.remote.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const a = $derived(data.asset);
	const total = $derived(
		data.services.reduce((n, s) => n + s.parts_cost_cents + s.labor_cost_cents, 0)
	);
	const warrantyDays = $derived(
		a.warranty_expires
			? Math.ceil((new Date(a.warranty_expires).getTime() - Date.now()) / 86400_000)
			: null
	);
	let kind = $state<string | null>(null);
</script>

<Stack gap={6}>
	<Cluster gap={8}>
		<Stat label="Maintenance cost to date" value={money(total)} />
		{#if a.purchase_price_cents != null}<Stat
				label="Purchase price"
				value={money(a.purchase_price_cents)}
			/>{/if}
		{#if a.warranty_expires}
			<Stat
				label={warrantyDays != null && warrantyDays < 0 ? 'Warranty expired' : 'Warranty until'}
				value={day(a.warranty_expires)}
			/>
		{/if}
		<Stat label="Services logged" value={String(data.services.length)} />
	</Cluster>

	{#if data.children.length}
		<section>
			<Heading level={2} size="xl">Inside {a.name}</Heading>
			<Grid min="200px" gap={3}>
				{#each data.children as c (c.id)}<Card href="/a/{c.id}" padding="sm">
						<strong>{c.name}</strong>
						<div class="muted">{kindLabel(c.kind)}</div>
					</Card>{/each}
			</Grid>
		</section>
	{/if}

	<section>
		<Heading level={2} size="xl">Details</Heading>
		<form {...updateAsset.enhance(act({ keep: true }))}>
			<input type="hidden" name={field(updateAsset, 'aid')} value={data.asset.id} />
			<fieldset disabled={!data.canEdit} style="border: 0; padding: 0; margin: 0; min-width: 0;">
				<Stack gap={3}>
					<div class="row">
						<Input
							name={field(updateAsset, 'name')}
							label="Name"
							value={a.name}
							required
							maxlength={120}
						/>
						<Select
							name={field(updateAsset, 'kind')}
							label="Type"
							options={[...ASSET_KINDS]}
							value={kind ?? a.kind}
							onchange={(v) => (kind = v)}
						/>
						<Input
							name={field(updateAsset, 'location')}
							label="Location"
							value={a.location}
							maxlength={120}
							placeholder="Garage, basement…"
						/>
					</div>
					<div class="row">
						<Input name={field(updateAsset, 'make')} label="Make" value={a.make} maxlength={80} />
						<Input
							name={field(updateAsset, 'model')}
							label="Model"
							value={a.model}
							maxlength={80}
						/>
						<Input
							name={field(updateAsset, 'serial')}
							label="Serial or VIN"
							value={a.serial}
							maxlength={80}
							mono
						/>
						<NumberInput
							name={field(updateAsset, 'year')}
							label="Year"
							value={a.year}
							min={1800}
							max={2100}
							allowEmpty
						/>
					</div>
					<div class="row">
						<DatePicker
							name={field(updateAsset, 'purchase_date')}
							label="Purchased"
							value={a.purchase_date ?? undefined}
						/>
						<CurrencyInput
							name={field(updateAsset, 'purchase_price')}
							label="Purchase price"
							currency="USD"
							value={a.purchase_price_cents != null ? a.purchase_price_cents / 100 : null}
						/>
						<DatePicker
							name={field(updateAsset, 'warranty_expires')}
							label="Warranty expires"
							value={a.warranty_expires ?? undefined}
						/>
					</div>
					<Textarea
						name={field(updateAsset, 'notes')}
						label="Notes"
						value={a.notes}
						autosize
						minRows={2}
						maxlength={4000}
					/>
					{#if data.canEdit}<div><Button type="submit">Save details</Button></div>{/if}
				</Stack>
			</fieldset>
		</form>
	</section>

	<section>
		<Heading level={2} size="xl">Parts and consumables</Heading>
		<Stack gap={2}>
			{#each data.parts as p (p.id)}
				<Card padding="sm">
					<Cluster justify="between" align="center">
						<div>
							<strong>{p.name}</strong>
							<div class="muted">
								{[p.part_number, p.spec, p.notes].filter(Boolean).join(' · ')}
							</div>
						</div>
						{#if data.canEdit}
							<form {...deletePart.for(p.id).enhance(act())}>
								<input
									type="hidden"
									name={field(deletePart.for(p.id), 'aid')}
									value={data.asset.id}
								/>
								<input type="hidden" name={field(deletePart.for(p.id), 'id')} value={p.id} />
								<Button type="submit" size="sm" variant="minimal" intent="danger">Remove</Button>
							</form>
						{/if}
					</Cluster>
				</Card>
			{:else}
				<p class="muted">
					Filter sizes, oil type, bulbs, belts: the things you always have to look up at the store.
				</p>
			{/each}
			{#if data.canEdit}
				<form {...addPart.enhance(act())} class="row">
					<input type="hidden" name={field(addPart, 'aid')} value={data.asset.id} />
					<Input
						name={field(addPart, 'name')}
						label="Part"
						placeholder="Air filter"
						required
						maxlength={120}
					/>
					<Input name={field(addPart, 'part_number')} label="Part number" maxlength={80} mono />
					<Input
						name={field(addPart, 'spec')}
						label="Size or spec"
						placeholder="16x25x1 MERV 11"
						maxlength={200}
					/>
					<div class="fixed"><Button type="submit" variant="outlined">Add part</Button></div>
				</form>
			{/if}
		</Stack>
	</section>

	{#if data.canEdit}
		<form {...archiveAsset.enhance(act())}>
			<input type="hidden" name={field(archiveAsset, 'aid')} value={data.asset.id} />
			<input type="hidden" name={field(archiveAsset, 'archived')} value={a.archived ? '' : '1'} />
			<Button type="submit" variant="outlined" intent={a.archived ? 'neutral' : 'danger'}>
				{a.archived ? 'Restore from archive' : 'Archive (sold, replaced or gone)'}
			</Button>
		</form>
	{/if}
</Stack>
