import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/auth.ts';
import { household } from '#lib/server/access.ts';
import { all } from '#lib/server/db.ts';

export const load = (async ({ params, locals, url }) => {
	const user = requireUser(locals, url);
	const h = await household(user.id, params.sid);
	const members = await all<{ user_id: string; name: string; email: string; role: string }>(
		`select m.user_id, u.name, u.email, m.role from members m join users u on u.id = m.user_id where m.household_id = ? order by u.name`,
		h.id
	);
	const invites = await all<{ email: string; role: string }>(
		`select email, role from invites where household_id = ? order by email`,
		h.id
	);
	return { title: `${h.name} settings`, household: h, members, invites, me: user.id };
}) satisfies PageServerLoad;
