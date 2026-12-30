import type { LayoutServerLoad } from './$types';
import { all } from '#lib/server/db.ts';
import { isConnected } from '#lib/server/tasks.ts';

export const load = (async ({ locals }) => {
	const user = locals.user;
	if (!user) return { user: null, households: [], tasksConnected: false };
	// Spaces the user is a member of, and spaces where only some things are shared with them.
	const households = await all<{ id: string; name: string; role: string | null }>(
		`select h.id, h.name, m.role from households h left join members m on m.household_id = h.id and m.user_id = ?1
		 where m.user_id is not null or exists (select 1 from asset_members am join assets a on a.id = am.asset_id
			where am.user_id = ?1 and a.household_id = h.id) order by h.name`,
		user.id
	);
	return { user, households, tasksConnected: await isConnected(user.id) };
}) satisfies LayoutServerLoad;
