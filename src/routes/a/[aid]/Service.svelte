<script lang="ts">
	import {
		Button,
		Card,
		Cluster,
		CurrencyInput,
		DatePicker,
		Heading,
		Input,
		NumberInput,
		Select,
		Stack,
		Textarea,
		Callout
	} from '@ruckc/truss-ui';
	import { page } from '$app/state';
	import { DOC_KINDS, day, money } from '#lib/kinds.ts';
	import { act, field } from '#lib/act.ts';
	import { deleteService, logService } from '#lib/assets.remote.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	// A service form can be opened prefilled from a schedule ("log this job") or from a document that was read ("use this receipt").
	const fromSchedule = $derived(data.schedules.find((s) => s.id === page.params.sid));
	const fromDoc = $derived(data.documents.find((d) => d.id === page.params.did));
	const x = $derived(fromDoc?.extracted ?? null);
	const metric = $derived(data.metrics.find((m) => m.id === fromSchedule?.metric_id));
	const docsFor = (id: string) => data.documents.filter((d) => d.service_record_id === id);
	const today = new Date().toISOString().slice(0, 10);
	let scheduleId = $state<string | null>(null);
	let docKind = $state('receipt');
	const partsDefault = $derived(
		x ? (x.parts_cost ?? (x.labor_cost == null ? x.total : null)) : null
	);
</script>

<Stack gap={6}>
	{#if data.canEdit}
		<section>
			<Heading level={2} size="xl">
				{fromSchedule ? `Log: ${fromSchedule.title}` : 'Log a service'}
			</Heading>
			{#if x}
				<Callout intent="primary" role="note">
					Prefilled from {fromDoc?.filename}. Check the values before saving.
				</Callout>
			{/if}
			<form {...logService.enhance(act())} enctype="multipart/form-data">
				<input type="hidden" name={field(logService, 'aid')} value={data.asset.id} />
				<Stack gap={3}>
					{#if fromDoc}<input
							type="hidden"
							name={field(logService, 'document_id')}
							value={fromDoc.id}
						/>{/if}
					<div class="row">
						<Input
							name={field(logService, 'title')}
							label="What was done"
							value={fromSchedule?.title ?? x?.summary ?? ''}
							required
							maxlength={160}
						/>
						<Select
							name={field(logService, 'schedule_id')}
							label="Completes schedule"
							options={[
								{ value: '', label: 'None (one-off work)' },
								...data.schedules
									.filter((s) => s.active)
									.map((s) => ({ value: s.id, label: s.title }))
							]}
							value={scheduleId ?? fromSchedule?.id ?? ''}
							onchange={(v) => (scheduleId = v)}
						/>
					</div>
					<div class="row">
						<DatePicker
							name={field(logService, 'performed_at')}
							label="Date"
							value={x?.date ?? today}
							max={today}
						/>
						<Input
							name={field(logService, 'performed_by')}
							label="Done by"
							value={x?.vendor ?? ''}
							placeholder="Me, or a contractor"
							maxlength={120}
						/>
						{#if metric}
							<NumberInput
								name={field(logService, 'value')}
								label="{metric.name} ({metric.unit})"
								value={fromSchedule?.latest ?? null}
								allowEmpty
								step="any"
							/>
						{/if}
					</div>
					<div class="row">
						<CurrencyInput
							name={field(logService, 'parts_cost')}
							label="Parts and materials"
							currency="USD"
							value={partsDefault}
						/>
						<CurrencyInput
							name={field(logService, 'labor_cost')}
							label="Labour"
							currency="USD"
							value={x?.labor_cost ?? null}
						/>
					</div>
					<Textarea
						name={field(logService, 'notes')}
						label="Notes"
						autosize
						minRows={2}
						maxlength={4000}
						value={x?.line_items?.length
							? x.line_items
									.map((l) => `${l.description}${l.amount != null ? `: ${l.amount}` : ''}`)
									.join('\n')
							: ''}
					/>
					<div class="row">
						<label>
							<span class="muted">Attach receipts, invoices or photos</span><br />
							<input
								type="file"
								name={field(logService, 'files', true)}
								multiple
								accept="image/*,application/pdf"
							/>
						</label>
						<Select
							name={field(logService, 'doc_kind')}
							label="Attachment type"
							options={[...DOC_KINDS]}
							bind:value={docKind}
						/>
					</div>
					<div><Button type="submit">Save service record</Button></div>
				</Stack>
			</form>
		</section>
	{/if}

	<section>
		<Heading level={2} size="xl">History</Heading>
		<Stack gap={2}>
			{#each data.services as s (s.id)}
				<Card padding="sm">
					<Stack gap={2}>
						<Cluster justify="between" align="start" gap={3}>
							<div>
								<strong>{s.title}</strong>
								<div class="muted">
									{day(s.performed_at)}{s.performed_by ? ` · ${s.performed_by}` : ''}
								</div>
							</div>
							<Cluster gap={2} align="center">
								{#if s.parts_cost_cents + s.labor_cost_cents > 0}<strong>
										{money(s.parts_cost_cents + s.labor_cost_cents)}
									</strong>{/if}
								{#if data.canEdit}
									<form {...deleteService.for(s.id).enhance(act())}>
										<input
											type="hidden"
											name={field(deleteService.for(s.id), 'aid')}
											value={data.asset.id}
										/>
										<input type="hidden" name={field(deleteService.for(s.id), 'id')} value={s.id} />
										<Button type="submit" size="sm" variant="minimal" intent="danger">
											Delete
										</Button>
									</form>
								{/if}
							</Cluster>
						</Cluster>
						{#if s.notes}<div style="white-space: pre-wrap">{s.notes}</div>{/if}
						{#if docsFor(s.id).length}
							<Cluster gap={2}>
								{#each docsFor(s.id) as d (d.id)}<Button
										href="/files/{d.id}"
										target="_blank"
										rel="noopener"
										size="sm"
										variant="outlined"
									>
										{d.filename}
									</Button>{/each}
							</Cluster>
						{/if}
					</Stack>
				</Card>
			{:else}
				<p class="muted">
					No services logged yet. Every job you log here, or complete in Ruck Tasks, builds the
					history of this thing.
				</p>
			{/each}
		</Stack>
	</section>
</Stack>
