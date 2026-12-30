import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/auth.ts';
import { VISIBLE, canEdit, spaceFor, visibleAssets } from '#lib/server/access.ts';
import { first } from '#lib/server/db.ts';
import { dueItems } from '#lib/server/queries.ts';

export const load = (async ({ params, locals, url }) => {
	const user = requireUser(locals, url);
	// Members see the whole space; others see the things that were shared with them.
	const h = await spaceFor(user.id, params.sid);
	const assets = await visibleAssets(user.id, h.id, h.role);
	const due = await dueItems(user.id, h.id);
	const spend = await first<{ cents: number }>(
		`${VISIBLE} select coalesce(sum(parts_cost_cents + labor_cost_cents), 0) as cents from service_records sr
		 join assets a on a.id = sr.asset_id where a.household_id = ?2 and sr.performed_at >= ?3 and a.id in (select id from vis)`,
		user.id,
		h.id,
		new Date(Date.now() - 365 * 86400_000).toISOString()
	);
	return {
		title: h.name,
		household: h,
		assets,
		due,
		spendCents: spend?.cents ?? 0,
		// Rights on the space itself; single things can still be editable through a share.
		canEdit: canEdit(h.role),
		isMember: !!h.role
	};
}) satisfies PageServerLoad;
