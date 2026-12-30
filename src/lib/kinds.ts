export const ASSET_KINDS = [
	{ value: 'home', label: 'Home or building' },
	{ value: 'floor', label: 'Floor or level' },
	{ value: 'area', label: 'Room or area' },
	{ value: 'group', label: 'Group or fleet' },
	{ value: 'system', label: 'Home system (HVAC, plumbing, electrical)' },
	{ value: 'appliance', label: 'Appliance' },
	{ value: 'vehicle', label: 'Vehicle' },
	{ value: 'yard', label: 'Yard or power equipment' },
	{ value: 'tool', label: 'Tool' },
	{ value: 'electronics', label: 'Electronics' },
	{ value: 'other', label: 'Other' }
] as const;
export const KIND_VALUES = ASSET_KINDS.map((k) => k.value);
export const kindLabel = (kind: string) =>
	ASSET_KINDS.find((k) => k.value === kind)?.label ?? 'Other';

export const DOC_KINDS = [
	{ value: 'photo', label: 'Photo' },
	{ value: 'receipt', label: 'Receipt' },
	{ value: 'invoice', label: 'Invoice' },
	{ value: 'manual', label: 'Manual' },
	{ value: 'warranty', label: 'Warranty' },
	{ value: 'other', label: 'Other' }
] as const;
export const DOC_KIND_VALUES = DOC_KINDS.map((k) => k.value);

export const money = (centsValue: number | null | undefined) =>
	new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
		(centsValue ?? 0) / 100
	);
export const num = (n: number | null | undefined) =>
	n == null ? '' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
export const day = (iso: string | null | undefined) =>
	iso
		? new Intl.DateTimeFormat('en-US', {
				dateStyle: 'medium',
				timeZone: iso.length === 10 ? 'UTC' : undefined
			}).format(new Date(iso))
		: '';
