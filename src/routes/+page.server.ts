import type { PageServerLoad, Actions } from './$types';
import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth.ts';
import { insert, newId, now } from '#lib/server/db.ts';
import { invalid, text } from '#lib/server/form.ts';
import { dueItems } from '#lib/server/queries.ts';

export const load = (async ({ locals }) => {
	if (!locals.user) return { due: [] };
	return {
		due: (await dueItems(locals.user.id)).filter(
			(d) => d.state !== 'upcoming' && d.state !== 'unscheduled'
		)
	};
}) satisfies PageServerLoad;

export const actions = {
	createHousehold: async ({ request, locals }) => {
		const user = requireUser(locals);
		const fd = await request.formData();
		const name = text(fd, 'name', 80);
		if (!name) return invalid('Give the household a name');
		let timezone = text(fd, 'timezone', 64) ?? 'UTC';
		try {
			new Intl.DateTimeFormat('en-US', { timeZone: timezone });
		} catch {
			timezone = 'UTC';
		}
		const id = newId();
		await insert('households', { id, name, timezone, created_at: now() });
		await insert('members', { household_id: id, user_id: user.id, role: 'owner' });
		redirect(303, `/h/${id}`);
	}
} satisfies Actions;
