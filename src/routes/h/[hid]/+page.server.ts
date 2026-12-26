import type { PageServerLoad, Actions } from './$types';
import { env } from 'cloudflare:workers';
import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { household, canEdit } from '#lib/server/access.ts';
import { all, first, insert, newId, now } from '#lib/server/db.ts';
import { invalid, number, oneOf, text } from '#lib/server/form.ts';
import { KIND_VALUES } from '#lib/kinds.ts';
import { dueItems } from '#lib/server/queries.ts';
import { syncAll } from '#lib/server/sync.ts';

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

export const actions = {
	createAsset: async ({ request, params, locals }) => {
		const user = requireUser(locals);
		const h = await household(user.id, params.hid, 'editor');
		const fd = await request.formData();
		const name = text(fd, 'name', 120);
		if (!name) return invalid('Give it a name');
		const parent = text(fd, 'parent_id');
		if (
			parent &&
			!(await first(`select 1 from assets where id = ? and household_id = ?`, parent, h.id))
		)
			return invalid('Unknown parent');
		const id = newId();
		await insert('assets', {
			id,
			household_id: h.id,
			parent_id: parent,
			kind: oneOf(fd, 'kind', KIND_VALUES, 'other'),
			name,
			make: text(fd, 'make', 80),
			model: text(fd, 'model', 80),
			year: number(fd, 'year'),
			created_by: user.id,
			created_at: now()
		});
		// With the research agent available, go straight to looking up the maintenance schedule.
		redirect(303, env.GEMINI_API_KEY ? `/a/${id}?tab=schedules&research=1` : `/a/${id}`);
	},
	sync: async ({ params, locals, url }) => {
		const user = requireUser(locals);
		const h = await household(user.id, params.hid, 'editor');
		const result = await syncAll(url.origin, h.id);
		return { synced: result };
	}
} satisfies Actions;
