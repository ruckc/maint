import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/auth.ts';
import { household, canEdit } from '#lib/server/access.ts';
import { all, first } from '#lib/server/db.ts';
import { dueItems } from '#lib/server/queries.ts';

export const load = (async ({ params, locals, url }) => {
	const user = requireUser(locals, url);
	const h = await household(user.id, params.hid);
	const assets = await all<{
		id: string;
		parent_id: string | null;
		kind: string;
		name: string;
		make: string | null;
		model: string | null;
		year: number | null;
		archived: number;
	}>(
		`select id, parent_id, kind, name, make, model, year, archived from assets where household_id = ? order by name`,
		h.id
	);
	const due = await dueItems(user.id, h.id);
	const spend = await first<{ cents: number }>(
		`select coalesce(sum(parts_cost_cents + labor_cost_cents), 0) as cents from service_records sr
		 join assets a on a.id = sr.asset_id where a.household_id = ? and sr.performed_at >= ?`,
		h.id,
		new Date(Date.now() - 365 * 86400_000).toISOString()
	);
	return {
		title: h.name,
		household: h,
		assets,
		due,
		spendCents: spend?.cents ?? 0,
		canEdit: canEdit(h.role)
	};
}) satisfies PageServerLoad;
