<script lang="ts">
	import { Button, Card, Checkbox, Cluster, Heading, Select, Stack, Tag } from '@ruckc/truss-ui';
	import { DOC_KINDS, day, num } from '#lib/kinds.ts';
	import { act, field } from '#lib/act.ts';
	import { applyExtraction, deleteDocument, uploadDocuments } from '#lib/assets.remote.ts';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	// Bumped after a successful add, to remount inputs that keep their own state.
	let n = $state(0);
	let kind = $state('photo');
	let extract = $state(true);
	const isImage = (t: string) => /^image\/(jpeg|png|webp|gif|avif)$/.test(t);
	const kindName = (k: string) => DOC_KINDS.find((d) => d.value === k)?.label ?? k;
	const size = (n: number) =>
		n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
	const money = (n: number | null) =>
		n == null
			? null
			: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
</script>

<Stack gap={6}>
	{#if data.canEdit}
		<section>
			<Heading level={2} size="xl">Add photos and documents</Heading>
			{#key n}<form
					{...uploadDocuments.enhance(act({ done: () => n++ }))}
					enctype="multipart/form-data"
				>
					<input type="hidden" name={field(uploadDocuments, 'aid')} value={data.asset.id} />
					<Stack gap={3}>
						<div class="row">
							<label>
								<span class="muted">Take a photo or choose files (up to 25 MB each)</span><br />
								<input
									type="file"
									name={field(uploadDocuments, 'files', true)}
									multiple
									required
									accept="image/*,application/pdf"
								/>
							</label>
							<Select
								name={field(uploadDocuments, 'kind')}
								label="Type"
								options={[...DOC_KINDS]}
								bind:value={kind}
							/>
						</div>
						{#if data.aiConfigured}
							<Checkbox
								name={field(uploadDocuments, 'extract')}
								value="1"
								bind:checked={extract}
								label="Read it for me"
								description="Pulls vendor, date and totals from receipts and invoices, make, model and serial from data plates, and readings from gauges. You confirm before anything is saved."
							/>
						{/if}
						<div><Button type="submit" loading={!!uploadDocuments.pending}>Upload</Button></div>
					</Stack>
				</form>{/key}
		</section>
	{/if}

	<section>
		<Heading level={2} size="xl">Paper trail</Heading>
		{#if data.documents.length}
			<div class="thumbs">
				{#each data.documents.map((d) => ({ d, x: d.extracted })) as { d, x } (d.id)}
					<Card padding="sm">
						<Stack gap={2}>
							<a href="/files/{d.id}" target="_blank" rel="noopener">
								{#if isImage(d.content_type)}<img
										src="/files/{d.id}"
										alt={d.filename}
										loading="lazy"
									/>{:else}<strong>{d.filename}</strong>{/if}
							</a>
							<Cluster gap={2} align="center">
								<Tag>{kindName(d.kind)}</Tag><span class="muted">
									{day(d.created_at)} · {size(d.size)}
								</span>
							</Cluster>
							{#if x}
								<div class="muted">
									{[
										x.vendor,
										x.date ? day(x.date) : null,
										money(x.total),
										x.make,
										x.model,
										x.serial ? `S/N ${x.serial}` : null,
										x.reading != null ? `${num(x.reading)} ${x.reading_unit ?? ''}` : null
									]
										.filter(Boolean)
										.join(' · ') ||
										x.summary ||
										'Nothing readable found'}
								</div>
								{#if data.canEdit}
									<Cluster gap={2}>
										{#if !d.service_record_id && (x.total != null || x.vendor || x.doc_type === 'receipt' || x.doc_type === 'invoice')}
											<Button
												href="/a/{data.asset.id}/service/from/{d.id}"
												size="sm"
												variant="outlined"
											>
												Create service record
											</Button>
										{/if}
										{#if x.make || x.model || x.serial}
											<form {...applyExtraction.for(d.id).enhance(act({ keep: true }))}>
												<input
													type="hidden"
													name={field(applyExtraction.for(d.id), 'aid')}
													value={data.asset.id}
												/>
												<input
													type="hidden"
													name={field(applyExtraction.for(d.id), 'id')}
													value={d.id}
												/>
												<Button type="submit" size="sm" variant="outlined">Fill in details</Button>
											</form>
										{/if}
									</Cluster>
								{/if}
							{/if}
							{#if d.service_record_id}<span class="muted">Attached to a service record</span>{/if}
							{#if data.canEdit}
								<form {...deleteDocument.for(d.id).enhance(act())}>
									<input
										type="hidden"
										name={field(deleteDocument.for(d.id), 'aid')}
										value={data.asset.id}
									/>
									<input type="hidden" name={field(deleteDocument.for(d.id), 'id')} value={d.id} />
									<Button type="submit" size="sm" variant="minimal" intent="danger">Delete</Button>
								</form>
							{/if}
						</Stack>
					</Card>
				{/each}
			</div>
		{:else}
			<p class="muted">
				Photos of the thing's condition, receipts, contractor invoices, manuals and warranty cards
				all live here.
			</p>
		{/if}
	</section>
</Stack>
